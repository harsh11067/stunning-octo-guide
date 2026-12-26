//! The rescue vault: large payments wait in public, and a colder key can call
//! them off.

use crate::{
    budget, events, freeze,
    state::{self, By, Config, QueueKind, Queued},
    QuantaError, MAX_QUEUE,
};
use quanta_shared_v2::{Tier, When};
use soroban_sdk::{token::TokenClient, Address, Env, Vec};

/// Days an item may be executed for once it is ready.
pub const OPEN_DAYS: u64 = 7;

/// Named by the owner in advance, after a delay.
fn known(cfg: &Config, to: &Address) -> bool {
    cfg.trusted.contains(to) || cfg.haven.as_ref() == Some(to)
}

/// The delay grows with everything of this token that is already waiting.
/// Judging each payment alone would let a thief split a big one into many
/// small ones.
fn delay(env: &Env, cfg: &Config, token: &Address, to: &Address, waiting: i128) -> u64 {
    let quarter = cfg.day_secs.div_ceil(4);
    if known(cfg, to) {
        return quarter;
    }
    let balance = TokenClient::new(env, token).balance(&env.current_contract_address());
    if waiting > balance / 2 {
        cfg.days(3)
    } else if waiting > budget::per_day(env, token).saturating_mul(10) {
        cfg.days(1)
    } else {
        quarter
    }
}

pub fn add(
    env: &Env,
    cfg: &mut Config,
    by: &By,
    token: Address,
    to: Address,
    amount: i128,
    kind: QueueKind,
) -> Result<u64, QuantaError> {
    let tier = match by {
        By::Classical => Tier::Classical,
        By::Owner => Tier::Owner,
        _ => return Err(QuantaError::NotAllowedForTier),
    };
    env.current_contract_address().require_auth();
    freeze::ensure_open(env, cfg)?;
    if amount <= 0 || to == env.current_contract_address() {
        return Err(QuantaError::InvalidConfig);
    }
    let mut q = state::queue(env);
    if q.len() >= MAX_QUEUE {
        return Err(QuantaError::QueueFull);
    }
    let waiting = q
        .iter()
        .filter(|i| i.token == token)
        .fold(amount, |sum, i| sum.saturating_add(i.amount));
    let secs = delay(env, cfg, &token, &to, waiting);
    let item = Queued {
        id: cfg.take_id(),
        token,
        to,
        amount,
        kind,
        tier,
        confirmed: false,
        ready: When::after(env, secs),
        expires: When::after(env, secs + cfg.days(OPEN_DAYS)),
    };
    events::QueuedUp {
        id: item.id,
        token: item.token.clone(),
        to: item.to.clone(),
        amount: item.amount,
        kind: item.kind.clone(),
        tier,
        ready: item.ready.clone(),
    }
    .publish(env);
    let id = item.id;
    q.push_back(item);
    state::set_queue(env, &q);
    Ok(id)
}

/// Takes one item out and pays it. The token sees this contract as its direct
/// caller, so no signature is involved and `__check_auth` doesn't run.
pub fn execute(env: &Env, cfg: &Config, id: u64, early: bool) -> Result<(), QuantaError> {
    freeze::ensure_open(env, cfg)?;
    let mut q = state::queue(env);
    let at = q
        .iter()
        .position(|i| i.id == id)
        .ok_or(QuantaError::NotFound)? as u32;
    let item = q.get_unchecked(at);
    if !early && !item.ready.reached(env) {
        return Err(QuantaError::QueueNotReady);
    }
    // `early` means that the guardians vouch for it, so they are the second key.
    // The setting counts as it is now, not as it was when the payment started.
    if cfg.two_keys && !early && !item.confirmed && !known(cfg, &item.to) {
        return Err(QuantaError::NotConfirmed);
    }
    q.remove(at);
    state::set_queue(env, &q);
    let me = env.current_contract_address();
    let token = TokenClient::new(env, &item.token);
    match item.kind {
        QueueKind::Transfer => token.transfer(&me, &item.to, &item.amount),
        QueueKind::Approve(until) => token.approve(&me, &item.to, &item.amount, &until),
    }
    events::QueueExecuted { id, early }.publish(env);
    Ok(())
}

/// The same key twice is still one key, and one thief.
pub fn confirm(env: &Env, tier: Tier, id: u64) -> Result<(), QuantaError> {
    let mut q = state::queue(env);
    let at = q
        .iter()
        .position(|i| i.id == id)
        .ok_or(QuantaError::NotFound)? as u32;
    let mut item = q.get_unchecked(at);
    if item.tier == tier {
        return Err(QuantaError::NotAllowedForTier);
    }
    item.confirmed = true;
    q.set(at, item);
    state::set_queue(env, &q);
    events::Confirmed { id, by: tier }.publish(env);
    Ok(())
}

/// Calls off everything started at `tier` or hotter. Returns whether any of it
/// was the owner's.
pub fn cancel_all(env: &Env, tier: Tier) -> bool {
    let mut owners = false;
    let mut gone = |id: u64, t: Tier| {
        owners |= t == Tier::Owner;
        events::Cancelled { id, by: tier }.publish(env);
    };
    let mut q = Vec::new(env);
    for i in state::queue(env).iter() {
        if i.tier <= tier {
            gone(i.id, i.tier);
        } else {
            q.push_back(i);
        }
    }
    state::set_queue(env, &q);
    let mut p = Vec::new(env);
    for i in state::pending(env).iter() {
        if i.tier <= tier {
            gone(i.id, i.tier);
        } else {
            p.push_back(i);
        }
    }
    state::set_pending(env, &p);
    owners
}

/// Calls off one queued payment or pending change. Returns the tier that had
/// started it.
pub fn cancel(env: &Env, tier: Tier, id: u64) -> Result<Tier, QuantaError> {
    let mut q = state::queue(env);
    let mut p = state::pending(env);
    let started = if let Some(at) = q.iter().position(|i| i.id == id) {
        let t = q.get_unchecked(at as u32).tier;
        q.remove(at as u32);
        t
    } else if let Some(at) = p.iter().position(|i| i.id == id) {
        let t = p.get_unchecked(at as u32).tier;
        p.remove(at as u32);
        t
    } else {
        return Err(QuantaError::NotFound);
    };
    if tier < started {
        return Err(QuantaError::TierTooLow);
    }
    state::set_queue(env, &q);
    state::set_pending(env, &p);
    events::Cancelled { id, by: tier }.publish(env);
    Ok(started)
}
