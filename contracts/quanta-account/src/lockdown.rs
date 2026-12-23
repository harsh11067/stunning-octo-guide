//! Lockdown: the overlay in which Ed25519 is presumed forgeable.
//!
//! `__check_auth` can't persist a lockdown while rejecting a signature, because
//! a failed transaction rolls back. So "locked down" is always computed from
//! the stored latch *and* the live triggers. `sync_canaries` and every admin
//! call write the latch down.

use crate::{events, state::Config, QuantaError, MAX_CANARIES};
use quanta_shared::Phase;
use soroban_sdk::{contractclient, contracttype, Address, Env, Vec};

#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Lockdown {
    None,
    CanaryTripped(Address),
    Sunset,
    OwnerPanic,
    GuardianPanic,
}

#[contractclient(name = "CanaryClient")]
#[allow(dead_code)]
trait Canary {
    fn is_tripped(env: Env) -> bool;
}

/// `None` when the canary can't be read.
fn is_tripped(env: &Env, canary: &Address) -> Option<bool> {
    match CanaryClient::new(env, canary).try_is_tripped() {
        Ok(Ok(t)) => Some(t),
        _ => None,
    }
}

pub fn sunset_passed(env: &Env, cfg: &Config) -> bool {
    cfg.classical_sunset
        .is_some_and(|l| l <= env.ledger().sequence())
}

/// May a classical-only signature be trusted? Fails closed: a canary that can't
/// be read counts as a bad sign. PQ paths never depend on this.
pub fn classical_trusted(env: &Env, cfg: &Config) -> bool {
    cfg.lockdown == Lockdown::None
        && !sunset_passed(env, cfg)
        && cfg
            .canaries
            .iter()
            .all(|c| is_tripped(env, &c) == Some(false))
}

/// A permanent lockdown that should be in force but is not stored yet.
pub fn due(env: &Env, cfg: &Config) -> Option<Lockdown> {
    let open = matches!(cfg.lockdown, Lockdown::None | Lockdown::OwnerPanic);
    if cfg.phase == Phase::Classical || !open {
        return None;
    }
    if sunset_passed(env, cfg) {
        return Some(Lockdown::Sunset);
    }
    cfg.canaries
        .iter()
        .find(|c| is_tripped(env, c) == Some(true))
        .map(Lockdown::CanaryTripped)
}

/// The lockdown in force right now, stored or not.
pub fn effective(env: &Env, cfg: &Config) -> Lockdown {
    due(env, cfg).unwrap_or_else(|| cfg.lockdown.clone())
}

/// Applies a due lockdown to `cfg`. An owner panic is upgraded to a permanent
/// one. Returns whether anything changed; the caller saves.
pub fn latch(env: &Env, cfg: &mut Config) -> bool {
    match due(env, cfg) {
        Some(reason) => {
            set(env, cfg, reason);
            true
        }
        None => false,
    }
}

pub fn set(env: &Env, cfg: &mut Config, reason: Lockdown) {
    events::LockedDown {
        reason: reason.clone(),
    }
    .publish(env);
    cfg.lockdown = reason;
    cfg.lockdown_since = env.ledger().sequence();
}

/// Only canaries that answer "alive" can be subscribed to.
pub fn check_canaries(env: &Env, canaries: &Vec<Address>) -> Result<(), QuantaError> {
    if canaries.len() > MAX_CANARIES {
        return Err(QuantaError::InvalidConfig);
    }
    if canaries.iter().any(|c| is_tripped(env, &c) != Some(false)) {
        return Err(QuantaError::CanaryNotAlive);
    }
    Ok(())
}
