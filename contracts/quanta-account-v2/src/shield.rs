//! The shield: the account decides what a signature is allowed to mean.
//!
//! Versions 1 and 2 ask who signed. That doesn't help when the right person
//! signs the wrong thing, because the screen, the server or the agent lied.
//! So with a shield the account has rules that no signature can lift:
//!
//! * the first payment to an address waits in public, however small;
//! * other contracts are only called through [`crate::execute`], where the
//!   account checks its own balances afterwards;
//! * dangerous requests also need the word of a second, separately built
//!   program that decoded the request itself;
//! * and it freezes itself when too much leaves at once.

use crate::{
    auth::Request,
    events,
    state::{self, flag, Breaker, Budget, Config, Seen, Shield},
    QuantaError, MAX_GUARDIANS,
};
use quanta_shared::PqKeyRef;
use quanta_shared_v2::{GuardianSet, When};
use soroban_sdk::{Address, Bytes, BytesN, Env, Executable, Vec};

/// FIPS 204 context of the verifier. Its signatures are worthless as the
/// owner's, and the other way round.
pub const WITNESS_CONTEXT: &[u8] = b"quantaswitch-witness-v3";
/// Longest an allowance may live: about a week.
pub const MAX_ALLOWANCE_LEDGERS: u32 = 7 * 17_280;
/// Days a recovered account can't be loosened.
const PROBATION_DAYS: u64 = 30;

pub fn known_only(env: &Env) -> bool {
    state::shield(env).is_some_and(|s| s.known_only)
}

/// Named by the owner in advance, after a delay.
pub fn trusted(cfg: &Config, who: &Address) -> bool {
    cfg.trusted.contains(who) || cfg.haven.as_ref() == Some(who)
}

/// Trusted, or paid before on the word of more than the Ed25519 key.
pub fn knows(env: &Env, cfg: &Config, who: &Address) -> bool {
    trusted(cfg, who) || state::paid(env, who)
}

pub fn learn(env: &Env, cfg: &Config, who: &Address) {
    if known_only(env) && !knows(env, cfg, who) {
        state::set_paid(env, who);
        let who = who.clone();
        events::NowKnown { who, number: None }.publish(env);
    }
}

pub fn learn_id(env: &Env, who: &Address, id: u64) {
    if known_only(env) && !state::paid_id(env, who, id) {
        state::set_paid_id(env, who, id);
        let (who, number) = (who.clone(), Some(id));
        events::NowKnown { who, number }.publish(env);
    }
}

// ---- in `__check_auth` ------------------------------------------------------

/// What no key may sign for directly.
pub fn admit(
    env: &Env,
    cfg: &Config,
    s: &Shield,
    r: &Request,
    mandate: bool,
) -> Result<(), QuantaError> {
    if !s.known_only {
        return Ok(());
    }
    if r.approves {
        return Err(QuantaError::ApproveDenied);
    }
    if r.bare {
        return Err(QuantaError::ViaExecute);
    }
    // A mandate names its payees itself, and was given with a delay.
    if !mandate && r.pays_new(env, cfg) {
        return Err(QuantaError::NewDestination);
    }
    Ok(())
}

/// The dangers in this request that the verifier has to have seen.
fn dangers(env: &Env, cfg: &Config, r: &Request) -> u32 {
    let later = r.queued_for.iter().any(|p| !knows(env, cfg, &p));
    if later || r.pays_new(env, cfg) {
        r.flags | flag::NEW_PAYEE
    } else {
        r.flags
    }
}

/// `sha256("QS3W" ‖ digest ‖ be32(flags))`, where `digest` is what the owner's
/// key signs too.
pub fn witness_message(env: &Env, digest: &[u8; 32], flags: u32) -> BytesN<32> {
    let mut b = [0u8; 40];
    b[..4].copy_from_slice(b"QS3W");
    b[4..36].copy_from_slice(digest);
    b[36..].copy_from_slice(&flags.to_be_bytes());
    env.crypto().sha256(&Bytes::from_slice(env, &b)).to_bytes()
}

/// The verifier can only ever be needed in addition: this returns no yes, just
/// the absence of a no.
pub fn witnessed(
    env: &Env,
    cfg: &Config,
    s: &Shield,
    r: &Request,
    digest: &BytesN<32>,
    seen: Option<Seen>,
) -> Result<(), QuantaError> {
    let Some(w) = s.witness.first() else {
        return Ok(());
    };
    let found = dangers(env, cfg, r);
    if found & w.flags == 0 {
        return Ok(());
    }
    let seen = seen.ok_or(QuantaError::WitnessMissing)?;
    if found & !seen.flags != 0 {
        return Err(QuantaError::WitnessFlags);
    }
    // One key in two roles would be one key to steal.
    if w.key.pk_hash == cfg.pq.pk_hash {
        return Err(QuantaError::InvalidConfig);
    }
    crate::auth::check_pq_shape(env, &w.key, &seen.sig)?;
    let msg = witness_message(env, &digest.to_array(), seen.flags);
    w.key
        .alg
        .verify(env, &seen.sig, &msg.into(), WITNESS_CONTEXT);
    Ok(())
}

// ---- the breaker ------------------------------------------------------------

/// Called after money was allowed to leave. The payment that trips it still
/// goes through: a refused one would be rolled back, and the freeze with it.
pub fn watch(env: &Env, cfg: &Config, budgets: &Vec<Budget>, payments: u32) {
    let Some(s) = state::shield(env) else { return };
    if s.trip_percent == 0 && s.trip_count == 0 {
        return;
    }
    let mut b = state::breaker(env);
    if b.resets.reached(env) {
        b.payments = 0;
        b.resets = When::after(env, cfg.hour());
    }
    b.payments = b.payments.saturating_add(payments);
    let low = |x: &Budget| {
        !x.resets.reached(env)
            && x.spent.saturating_mul(100) >= x.per_day.saturating_mul(s.trip_percent as i128)
    };
    let token = (s.trip_percent > 0)
        .then(|| budgets.iter().find(low).map(|x| x.token))
        .flatten();
    if token.is_some() || (s.trip_count > 0 && b.payments >= s.trip_count) {
        b.until = When::after(env, cfg.days(1));
        b.liftable = When::after(env, cfg.hour());
        events::BreakerTripped {
            token,
            until: b.until.clone(),
        }
        .publish(env);
    }
    state::set_breaker(env, &b);
}

pub fn tripped(env: &Env) -> bool {
    !state::breaker(env).until.reached(env)
}

/// Resets the breaker after the owner has looked into it.
pub fn reset(env: &Env) -> Result<(), QuantaError> {
    if !state::breaker(env).liftable.reached(env) {
        return Err(QuantaError::UnfreezeNotReady);
    }
    state::set_breaker(env, &Breaker::NONE);
    Ok(())
}

// ---- settings ---------------------------------------------------------------

pub fn check(cfg: &Config, s: &Shield, guardians: &GuardianSet) -> Result<(), QuantaError> {
    let percent = s.trip_percent == 0 || (10..=100).contains(&s.trip_percent);
    let count = s.trip_count == 0 || s.trip_count >= 3;
    let codes = s.guardian_code.len() <= MAX_GUARDIANS
        && s.guardian_code
            .iter()
            .all(|g| guardians.commitments.contains(&g.commitment));
    if !percent || !count || !codes || (s.landing && cfg.haven.is_none()) {
        return Err(QuantaError::InvalidConfig);
    }
    if s.witness.len() > 1 {
        return Err(QuantaError::InvalidConfig);
    }
    if let Some(w) = s.witness.first() {
        let flags = w.flags != 0 && w.flags & !flag::ALL == 0;
        // Someone must be able to replace a lost verifier.
        let spare = guardians.threshold > 0 || cfg.breakglass_root.is_some();
        if !flags || !spare || w.key.pk_hash == cfg.pq.pk_hash {
            return Err(QuantaError::InvalidConfig);
        }
    }
    Ok(())
}

/// Nobody gains anything by `new`. A verifier and the guardians' code always
/// wait: with them a thief could lock the owner or the guardians out.
pub fn tightens(env: &Env, new: &Shield) -> bool {
    let old = state::shield(env).unwrap_or(Shield {
        known_only: false,
        trip_percent: 0,
        trip_count: 0,
        witness: Vec::new(env),
        landing: false,
        guardian_code: Vec::new(env),
    });
    let sooner = |new: u32, old: u32| old == 0 || (new != 0 && new <= old);
    (new.known_only || !old.known_only)
        && sooner(new.trip_percent, old.trip_percent)
        && sooner(new.trip_count, old.trip_count)
        && (new.landing || !old.landing)
        && new.witness == old.witness
        && new.guardian_code == old.guardian_code
}

/// The verifier's key can't become the owner's.
pub fn owner_key_free(env: &Env, key: &PqKeyRef) -> Result<(), QuantaError> {
    let witness = state::shield(env).and_then(|s| s.witness.first());
    if witness.is_some_and(|w| w.key.pk_hash == key.pk_hash) {
        return Err(QuantaError::InvalidConfig);
    }
    Ok(())
}

// ---- recovery ---------------------------------------------------------------

/// A guardian that is a contract can be given other code, and then its "yes"
/// means something else than what was agreed to.
pub fn same_code(
    env: &Env,
    guardian: &Address,
    commitment: &BytesN<32>,
) -> Result<(), QuantaError> {
    let expected = state::shield(env).and_then(|s| {
        s.guardian_code
            .iter()
            .find(|g| g.commitment == *commitment)
            .map(|g| g.wasm)
    });
    match expected {
        Some(want) if guardian.executable() != Some(Executable::Wasm(want.clone())) => {
            Err(QuantaError::GuardianChanged)
        }
        _ => Ok(()),
    }
}

/// Whoever talked the guardians into a new key gets an empty account: the
/// money goes to the haven first, and the new key can't loosen anything.
pub fn land(env: &Env, cfg: &Config) {
    let Some(haven) = cfg.haven.clone() else {
        return;
    };
    if !state::shield(env).is_some_and(|s| s.landing) {
        return;
    }
    let until = When::after(env, cfg.days(PROBATION_DAYS));
    state::set_probation(env, Some(until.clone()));
    events::OnProbation { until }.publish(env);
    let mut tokens = Vec::new(env);
    state::budgets(env)
        .iter()
        .for_each(|b| tokens.push_back(b.token));
    crate::sweep(env, &haven, &tokens);
}
