//! The rescue vault: large payments wait in public, and a colder key can call
//! them off.

use crate::{
    budget, events, execute as plans, freeze, muxed,
    shield::{self, trusted},
    state::{self, By, Config, QueueKind, Queued},
    QuantaError, MAX_QUEUE,
};
use quanta_shared_v2::{Tier, When};
use soroban_sdk::{token::TokenClient, Address, Env, Vec};

/// Days an item may be executed for once it is ready.
pub const OPEN_DAYS: u64 = 7;

/// The delay grows with everything of this token that is already waiting.
/// Judging each payment alone would let a thief split a big one into many
/// small ones.
pub fn delay(env: &Env, cfg: &Config, token: &Address, to: &Address, waiting: i128) -> u64 {
    let least = least_delay(env, cfg, to);
    if trusted(cfg, to) {
        return least;
    }
    by_size(env, cfg, token, waiting, least)
}

fn by_size(env: &Env, cfg: &Config, token: &Address, waiting: i128, least: u64) -> u64 {
    let balance = TokenClient::new(env, token).balance(&env.current_contract_address());
    if waiting > balance / 2 {
        cfg.days(3)
    } else if waiting > budget::per_day(env, token).saturating_mul(10) {
        cfg.days(1)
    } else {
        least
    }
}

/// With a shield, a first payment waits for a day even if it is tiny.
pub fn least_delay(env: &Env, cfg: &Config, to: &Address) -> u64 {
    if shield::known_only(env) && !shield::knows(env, cfg, to) {
        cfg.days(1)
    } else {
        cfg.day_secs.div_ceil(4)
    }
}

/// How much of `token` the queue is about to pay.
pub fn waiting(env: &Env, q: &Vec<Queued>, token: &Address) -> i128 {
    q.iter().fold(0i128, |sum, i| match i.kind {
        QueueKind::Execute => state::plan(env, i.id).map_or(sum, |p| {
            p.bounds
                .iter()
                .filter(|b| b.asset == *token && b.min_change < 0)
                .fold(sum, |s, b| s.saturating_add(b.min_change.saturating_neg()))
        }),
        _ if i.token == *token => sum.saturating_add(i.amount),
        _ => sum,
    })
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
    if tier == Tier::Classical && matches!(kind, QueueKind::TransferId(_)) {
        return Err(QuantaError::NotAllowedForTier);
    }
    env.current_contract_address().require_auth();
    freeze::ensure_open(env, cfg)?;
    if amount <= 0 || to == env.current_contract_address() {
        return Err(QuantaError::InvalidConfig);
    }
    // Behind a trusted exchange, every customer has a number.
    let number = match kind {
        QueueKind::TransferId(id) => {
            muxed::join(env, &to, id)?;
            Some(id)
        }
        _ => None,
    };
    let vouched = number.is_none() && trusted(cfg, &to);
    if state::probation(env).is_some() && !vouched {
        return Err(QuantaError::OnProbation);
    }
    if let QueueKind::Approve(until) = kind {
        // An allowance is a payment that happens when nobody looks.
        let last = env.ledger().sequence() + shield::MAX_ALLOWANCE_LEDGERS;
        if shield::known_only(env) && (!vouched || until > last) {
            return Err(QuantaError::ApproveDenied);
        }
    }
    let mut q = state::queue(env);
    if q.len() >= MAX_QUEUE {
        return Err(QuantaError::QueueFull);
    }
    let waiting = waiting(env, &q, &token).saturating_add(amount);
    let secs = match number {
        None => delay(env, cfg, &token, &to, waiting),
        Some(id) => {
            let new = shield::known_only(env) && !state::paid_id(env, &to, id);
            let least = if new {
                cfg.days(1)
            } else {
                cfg.day_secs.div_ceil(4)
            };
            by_size(env, cfg, &token, waiting, least)
        }
    };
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
    announce(env, &item);
    let id = item.id;
    q.push_back(item);
    state::set_queue(env, &q);
    Ok(id)
}

pub fn announce(env: &Env, item: &Queued) {
    events::QueuedUp {
        id: item.id,
        token: item.token.clone(),
        to: item.to.clone(),
        amount: item.amount,
        kind: item.kind.clone(),
        tier: item.tier,
        ready: item.ready.clone(),
    }
    .publish(env);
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
    let plan = match item.kind {
        QueueKind::Execute => Some(state::plan(env, id).ok_or(QuantaError::NotFound)?),
        _ => None,
    };
    // Everyone this deals with. Checked again: the budgets may have changed.
    let mut touched = Vec::new(env);
    match &plan {
        Some(p) => touched = plans::check(env, p)?,
        None => touched.push_back(item.to.clone()),
    }
    let number = match item.kind {
        QueueKind::TransferId(id) => Some(id),
        _ => None,
    };
    let known = match number {
        None => touched.iter().all(|a| shield::knows(env, cfg, &a)),
        Some(id) => state::paid_id(env, &item.to, id),
    };
    // `early` means that the guardians vouch for it, so they are the second key.
    // The setting counts as it is now, not as it was when the payment started.
    let vouched = number.is_none() && touched.iter().all(|a| trusted(cfg, &a));
    let two = cfg.two_keys && !vouched;
    // With a shield, the Ed25519 key alone reaches nobody new, however long
    // everyone stays silent.
    let hot = item.tier == Tier::Classical && shield::known_only(env) && !known;
    if (two || hot) && !early && !item.confirmed {
        return Err(QuantaError::NotConfirmed);
    }
    q.remove(at);
    state::set_queue(env, &q);
    state::drop_plan(env, id);
    let me = env.current_contract_address();
    let token = TokenClient::new(env, &item.token);
    match (item.kind, plan) {
        (QueueKind::Approve(until), _) => {
            token.approve(&me, &item.to, &item.amount, &until);
            touched = Vec::new(env);
        }
        (_, Some(p)) => {
            // The bounds count now, whatever the world looked like when this
            // was signed.
            plans::run(env, &p)?;
        }
        _ => match number {
            None => token.transfer(&me, &item.to, &item.amount),
            Some(id) => {
                let to = muxed::join(env, &item.to, id)?;
                token.transfer(&me, &to, &item.amount);
            }
        },
    }
    // Whoever got this far with a new address had more than the Ed25519 key.
    match number {
        None => touched.iter().for_each(|a| shield::learn(env, cfg, &a)),
        Some(id) => shield::learn_id(env, &item.to, id),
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
            state::drop_plan(env, i.id);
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
    state::drop_plan(env, id);
    state::set_queue(env, &q);
    state::set_pending(env, &p);
    events::Cancelled { id, by: tier }.publish(env);
    Ok(started)
}
