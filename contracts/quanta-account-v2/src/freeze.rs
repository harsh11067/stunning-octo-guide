//! Stopping money from leaving: freezes, and accounts two parties fight over.

use crate::{
    events, shield,
    state::{self, Config, Freeze},
    QuantaError,
};
use quanta_shared_v2::{Tier, When};
use soroban_sdk::{Address, Env};

/// Days a guardian quorum can freeze for; everyone else gets one.
const QUORUM_DAYS: u64 = 7;
/// A hot key, a helper or a single guardian can freeze this often.
const WEAK_EVERY_DAYS: u64 = 7;
/// How long owner and guardians must be at odds for it to count as a fight.
const FIGHT_DAYS: u64 = 3;
const CONTESTED_DAYS: u64 = 30;

pub fn contested(env: &Env, cfg: &Config) -> bool {
    !cfg.contested_until.reached(env)
}

fn frozen(env: &Env, cfg: &Config) -> bool {
    !cfg.freeze.until.reached(env)
}

/// Nothing may leave the account, except to the haven.
pub fn active(env: &Env, cfg: &Config) -> bool {
    frozen(env, cfg) || contested(env, cfg) || shield::tripped(env)
}

pub fn ensure_open(env: &Env, cfg: &Config) -> Result<(), QuantaError> {
    if contested(env, cfg) {
        return Err(QuantaError::Contested);
    }
    if frozen(env, cfg) || shield::tripped(env) {
        return Err(QuantaError::Frozen);
    }
    Ok(())
}

/// Anyone may sweep a contested account, or one its guardians froze. A weak
/// freeze is not enough: a false alarm should cost time, not a trip of all the
/// money into cold storage.
pub fn open_to_all(env: &Env, cfg: &Config) -> bool {
    contested(env, cfg) || (frozen(env, cfg) && cfg.freeze.tier >= Tier::Guardians)
}

/// Freezes for the owner or a quorum. Never shortens a colder freeze.
pub fn strong(env: &Env, cfg: &mut Config, tier: Tier) {
    let days = if tier >= Tier::Guardians {
        QUORUM_DAYS
    } else {
        1
    };
    if frozen(env, cfg) && cfg.freeze.tier > tier {
        return;
    }
    install(env, cfg, tier, days, None);
}

/// Somebody used a key that nobody was meant to use. As good as a quorum's
/// word: anyone may now carry the money to the haven.
pub fn tripwire(env: &Env, cfg: &mut Config) -> When {
    if !(frozen(env, cfg) && cfg.freeze.tier >= Tier::Guardians) {
        install(env, cfg, Tier::Guardians, 1, None);
    }
    cfg.freeze.until.clone()
}

/// Freezes for a day on the word of a hot key, a helper or one guardian. They
/// can't extend a running freeze, and only get one a week.
pub fn weak(env: &Env, cfg: &mut Config, who: &Address) -> Result<(), QuantaError> {
    if frozen(env, cfg) {
        return Err(QuantaError::Frozen);
    }
    if state::next_freeze(env, who).is_some_and(|w| !w.reached(env)) {
        return Err(QuantaError::FreezeRateLimited);
    }
    let next = When::after(env, cfg.days(WEAK_EVERY_DAYS));
    state::set_next_freeze(env, who, &next);
    install(env, cfg, Tier::Classical, 1, Some(who.clone()));
    Ok(())
}

fn install(env: &Env, cfg: &mut Config, tier: Tier, days: u64, who: Option<Address>) {
    let until = When::after(env, cfg.days(days));
    events::Frozen {
        by: tier,
        until: until.clone(),
        who,
    }
    .publish(env);
    cfg.freeze = Freeze {
        tier,
        until,
        liftable: When::after(env, cfg.hour()),
    };
}

pub fn lift(env: &Env, cfg: &mut Config, tier: Tier) -> Result<(), QuantaError> {
    let tripped = shield::tripped(env);
    if !frozen(env, cfg) && !tripped {
        return Err(QuantaError::NotFrozen);
    }
    if frozen(env, cfg) && tier < cfg.freeze.tier {
        return Err(QuantaError::TierTooLow);
    }
    if frozen(env, cfg) && !cfg.freeze.liftable.reached(env) {
        return Err(QuantaError::UnfreezeNotReady);
    }
    if tripped {
        shield::reset(env)?;
    }
    cfg.freeze = Freeze::NONE;
    events::Unfrozen { by: tier }.publish(env);
    Ok(())
}

/// The owner's key vetoed the guardians.
pub fn note_veto(env: &Env, cfg: &mut Config) {
    cfg.veto_window = When::after(env, cfg.days(FIGHT_DAYS));
    judge(env, cfg);
}

/// The guardians called off something the owner's key had started.
pub fn note_override(env: &Env, cfg: &mut Config) {
    cfg.override_window = When::after(env, cfg.days(FIGHT_DAYS));
    judge(env, cfg);
}

fn judge(env: &Env, cfg: &mut Config) {
    let recent = |w: &When| !w.reached(env);
    if recent(&cfg.veto_window) && recent(&cfg.override_window) && !contested(env, cfg) {
        let until = When::after(env, cfg.days(CONTESTED_DAYS));
        events::Contested {
            until: until.clone(),
        }
        .publish(env);
        cfg.contested_until = until;
    }
}

/// A new owner key was installed by the guardians or by break-glass, so
/// whatever happened before is settled.
pub fn settle(cfg: &mut Config) {
    cfg.freeze = Freeze::NONE;
    cfg.contested_until = When::PAST;
    cfg.veto_window = When::PAST;
    cfg.override_window = When::PAST;
}
