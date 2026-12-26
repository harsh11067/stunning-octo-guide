//! Mandates: a key for an agent, with a purpose. And traps that look the same.
//!
//! An agent reads text from strangers all day, so one day it will be talked
//! into something. What it can then do is fixed here: whom it may pay, what it
//! may call, how much at once and per day.
//!
//! A tripwire is a mandate nobody is meant to use. It is planted where keys get
//! stolen. On chain it can't be told from a real one: the account stores one
//! random-looking tag for each, and only the owner knows which tags have a
//! secret behind them. The first use of any mandate is followed by a short
//! rest, so a thief who tries a stolen key has given the watchtower the time to
//! open the tag, which freezes the account and names the place that leaked.

use crate::{
    auth::Request,
    budget::{self, Charge},
    events, freeze, lockdown, queue, shield,
    state::{self, Config, Mandate, MandateParams, SessionKey},
    QuantaError, MAX_SESSIONS,
};
use quanta_shared::Phase;
use quanta_shared_v2::{Cap, Tier, When, DAY};
use soroban_sdk::{xdr::ToXdr, Bytes, BytesN, Env, Vec};

const MAX_LIST: u32 = 8;

/// `sha256("QSMK" ‖ xdr(account) ‖ xdr(key))`
fn key_hash(env: &Env, key: &SessionKey) -> BytesN<32> {
    let mut b = Bytes::from_slice(env, b"QSMK");
    b.append(&env.current_contract_address().to_xdr(env));
    b.append(&key.clone().to_xdr(env));
    env.crypto().sha256(&b).to_bytes()
}

/// `sha256("QSHK" ‖ xdr(account) ‖ key_hash ‖ secret)`
fn tripwire_tag(env: &Env, key_hash: &BytesN<32>, secret: &BytesN<32>) -> BytesN<32> {
    let mut b = Bytes::from_slice(env, b"QSHK");
    b.append(&env.current_contract_address().to_xdr(env));
    b.append(&key_hash.clone().into());
    b.append(&secret.clone().into());
    env.crypto().sha256(&b).to_bytes()
}

pub fn check(p: &MandateParams) -> Result<(), QuantaError> {
    let n = p.limits.len();
    let sizes = n > 0 && n <= MAX_LIST && p.payees.len() <= MAX_LIST && p.calls.len() <= MAX_LIST;
    let each = p.limits.iter().all(|l| l.each > 0 && l.each <= l.per_day);
    if !sizes || !each || p.ttl_secs == 0 || p.ttl_secs > 365 * DAY {
        return Err(QuantaError::InvalidConfig);
    }
    Ok(())
}

/// A mandate for addresses that can be paid anyway gives nobody anything new.
pub fn harmless(env: &Env, cfg: &Config, p: &MandateParams) -> bool {
    !shield::known_only(env)
        || (!p.payees.is_empty()
            && p.payees.iter().all(|a| shield::knows(env, cfg, &a))
            && p.calls.iter().all(|c| shield::knows(env, cfg, &c.contract)))
}

pub fn give(env: &Env, cfg: &Config, p: MandateParams) -> Result<(), QuantaError> {
    let mut live = state::live_mandates(env);
    if live.len() >= MAX_SESSIONS {
        return Err(QuantaError::TooManySessions);
    }
    let (mut caps, mut each) = (Vec::new(env), Vec::new(env));
    for l in p.limits.iter() {
        caps.push_back(Cap {
            token: l.token,
            per_day: l.per_day,
        });
        each.push_back(l.each);
    }
    // What it may call has to be known, or `execute` would refuse it.
    p.calls
        .iter()
        .for_each(|c| shield::learn(env, cfg, &c.contract));
    let id = state::next_session_id(env);
    let expires_at = env.ledger().timestamp() + p.ttl_secs;
    events::MandateGiven {
        id,
        purpose: p.purpose.clone(),
        expires_at,
    }
    .publish(env);
    let m = Mandate {
        key_hash: p.key_hash,
        tag: p.tag,
        purpose: p.purpose,
        payees: p.payees,
        calls: p.calls,
        limits: budget::open(env, cfg, &caps)?,
        each,
        expires_at,
        used: false,
        rested: When::PAST,
    };
    live.push_back(id);
    state::set_live_mandates(env, &live);
    state::set_mandate(env, id, &m);
    Ok(())
}

/// Everything but the signature itself. A refusal says the same for a real
/// mandate and for a trap.
pub fn admit(
    env: &Env,
    cfg: &Config,
    r: &Request,
    id: u32,
    key: &SessionKey,
) -> Result<(), QuantaError> {
    let mut m = state::mandate(env, id).ok_or(QuantaError::SessionNotFound)?;
    if m.key_hash != key_hash(env, key) {
        return Err(QuantaError::SessionNotFound);
    }
    if env.ledger().timestamp() >= m.expires_at {
        return Err(QuantaError::SessionExpired);
    }
    if matches!(key, SessionKey::Ed25519(_)) {
        if cfg.phase == Phase::PostQuantum {
            return Err(QuantaError::InsufficientSignature);
        }
        if !lockdown::classical_trusted(env, cfg) {
            return Err(QuantaError::LockedDown);
        }
        if cfg.two_keys {
            return Err(QuantaError::UseQueue);
        }
    }
    if !m.rested.reached(env) {
        return Err(QuantaError::Paused);
    }
    if !m.used {
        m.used = true;
        m.rested = When::after(env, cfg.hour().div_ceil(4));
    }
    if r.own_other || r.external || r.bare || r.approves {
        return Err(QuantaError::MandateExceeded);
    }
    let anyone = m.payees.is_empty();
    // `M…` addresses can't be named in a mandate, so they are never in it.
    if !r.payee_ids.is_empty() {
        return Err(QuantaError::MandateExceeded);
    }
    if r.payees.iter().any(|p| !anyone && !m.payees.contains(&p)) {
        return Err(QuantaError::MandateExceeded);
    }
    let mut out = r.spends.clone();
    if let Some(p) = &r.plan {
        let allowed = |c: &state::Call| {
            m.calls
                .iter()
                .any(|a| a.contract == c.contract && a.func == c.func)
        };
        if p.calls.iter().any(|c| !allowed(&c)) {
            return Err(QuantaError::MandateExceeded);
        }
        for b in p.bounds.iter().filter(|b| b.min_change < 0) {
            out.push_back((b.asset, b.min_change.saturating_neg()));
        }
    }
    for (token, amount) in out.iter() {
        let at = m.limits.iter().position(|l| l.token == token);
        let each = at.and_then(|i| m.each.get(i as u32)).unwrap_or(0);
        if amount > each {
            return Err(QuantaError::MandateExceeded);
        }
        match budget::charge(env, cfg, &mut m.limits, &token, amount) {
            Charge::Ok { .. } => {}
            _ => return Err(QuantaError::MandateExceeded),
        }
    }
    state::set_mandate(env, id, &m);
    events::MandateUsed { id }.publish(env);
    Ok(())
}

/// Opens the tag of a planted key that somebody has used. Whoever knows the
/// secret may: it proves what it claims, and only works after the theft.
pub fn trip(env: &Env, cfg: &mut Config, id: u32, secret: &BytesN<32>) -> Result<(), QuantaError> {
    let m = state::mandate(env, id).ok_or(QuantaError::SessionNotFound)?;
    if !m.used || m.tag != tripwire_tag(env, &m.key_hash, secret) {
        return Err(QuantaError::NotATripwire);
    }
    queue::cancel_all(env, Tier::Classical);
    state::clear_sessions(env);
    cfg.classical_epoch += 1;
    let until = freeze::tripwire(env, cfg);
    events::TripwireHit { mandate: id, until }.publish(env);
    Ok(())
}
