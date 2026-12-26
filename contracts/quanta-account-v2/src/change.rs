//! Changing an account: what only tightens takes effect at once, everything
//! else waits, and the hotter the key the longer.

use crate::{
    budget, events, freeze,
    lockdown::{self},
    mandate,
    queue::OPEN_DAYS,
    release, shield,
    state::{self, Change, Config, Pending},
    store_guardians, QuantaError, MAX_HELPERS, MAX_PENDING, MAX_TRUSTED,
};
use quanta_shared::{Phase, PqKeyRef};
use quanta_shared_v2::{can, GuardianSet, Helper, ReleasePolicy, Tier, When};
use soroban_sdk::{BytesN, Env, Vec};

/// The longest delay in the table, for whatever would undo `two_keys`.
pub const SLOW: u64 = 14;

/// Days `change` waits when started at `tier`. `None`: this tier can't.
pub fn delay_days(change: &Change, tier: Tier) -> Option<u64> {
    use Tier::*;
    let [owner, guardians, breakglass] = match change {
        Change::Haven(_)
        | Change::ReleasePolicy(_)
        | Change::Follow(_)
        | Change::UnpinTo(_)
        | Change::Canaries(_)
        | Change::TwoKeys(_)
        | Change::Shield(_)
        | Change::Sunset(_) => [SLOW, 7, 3],
        // Guardians replace keys through a recovery, which the owner can veto.
        // They don't get to choose their successors.
        Change::Guardians(_) => [7, 0, 1],
        Change::OwnerKey(_) | Change::BreakGlass(_) => [7, 0, 0],
        Change::Budget(_)
        | Change::Trust(_)
        | Change::Untrust(_)
        | Change::Helpers(_)
        | Change::Mandate(_) => [3, 2, 1],
    };
    let days = match tier {
        Owner => owner,
        Guardians => guardians,
        BreakGlass => breakglass,
        Session | Classical => 0,
    };
    (days > 0).then_some(days)
}

/// Does `change` leave every attacker with no more than they have now?
fn tightens(env: &Env, cfg: &Config, change: &Change) -> bool {
    match change {
        Change::Budget(c) => c.per_day <= budget::per_day(env, &c.token),
        Change::Untrust(_) => true,
        Change::TwoKeys(on) => *on || !cfg.two_keys,
        Change::Canaries(new) => cfg.canaries.iter().all(|c| new.contains(c)),
        Change::Sunset(l) => cfg.classical_sunset.is_none_or(|now| *l <= now),
        Change::Helpers(new) => new.iter().all(|h| within(&h, &cfg.helpers)),
        Change::ReleasePolicy(new) => stricter(new, &cfg.release_policy),
        Change::Shield(new) => shield::tightens(env, new),
        Change::Mandate(p) => mandate::harmless(env, cfg, p),
        _ => false,
    }
}

fn within(h: &Helper, list: &Vec<Helper>) -> bool {
    list.iter()
        .any(|old| old.who == h.who && h.can & !old.can == 0)
}

/// Every release `new` accepts, `old` accepts too.
fn stricter(new: &ReleasePolicy, old: &ReleasePolicy) -> bool {
    new.min_notice_secs >= old.min_notice_secs
        && new.min_auditors >= old.min_auditors
        && new.auditors.iter().all(|a| old.auditors.contains(a))
        && (new.require_rollback_safe || !old.require_rollback_safe)
        && new.max_deny_to_allow <= old.max_deny_to_allow
}

/// Can `change` be applied at all? Checked when proposed, so a mistake shows
/// at once and not after two weeks. Checked again when applied.
fn validate(env: &Env, cfg: &Config, change: &Change) -> Result<(), QuantaError> {
    let me = env.current_contract_address();
    match change {
        Change::Haven(a) | Change::Trust(a) if *a == me => return Err(QuantaError::InvalidConfig),
        Change::Trust(a) if cfg.trusted.len() >= MAX_TRUSTED && !cfg.trusted.contains(a) => {
            return Err(QuantaError::InvalidConfig)
        }
        Change::Guardians(g) => {
            crate::check_guardians(g)?;
            second_key(cfg, g)?;
            if let Some(mut s) = state::shield(env) {
                s.guardian_code = Vec::new(env); // about the old guardians
                shield::check(cfg, &s, g)?;
            }
        }
        Change::Shield(s) => shield::check(cfg, s, &state::guardians(env))?,
        Change::Mandate(p) => mandate::check(p)?,
        Change::OwnerKey(k) => shield::owner_key_free(env, k)?,
        Change::TwoKeys(true) if !cfg.two_keys => {
            let asks = Config {
                two_keys: true,
                ..cfg.clone()
            };
            second_key(&asks, &state::guardians(env))?;
        }
        Change::Canaries(c) => lockdown::check_canaries(env, c)?,
        // Later would hand time to an attacker, and no delay makes that good.
        Change::Sunset(l) if cfg.classical_sunset.is_some_and(|now| *l > now) => {
            return Err(QuantaError::SunsetNotMonotone)
        }
        Change::BreakGlass(root) => crate::check_root_unused(env, root)?,
        Change::Helpers(h) => check_helpers(h)?,
        Change::ReleasePolicy(p) => release::check_policy(p)?,
        Change::Follow(_) if cfg.registry.is_none() => return Err(QuantaError::InvalidConfig),
        Change::UnpinTo(hash) => release::ensure_approved(env, cfg, hash)?,
        _ => {}
    }
    Ok(())
}

/// Asking for two keys where there is only one would lock the money in.
pub fn second_key(cfg: &Config, guardians: &GuardianSet) -> Result<(), QuantaError> {
    if cfg.two_keys && cfg.classical.is_none() && guardians.threshold == 0 {
        return Err(QuantaError::InvalidConfig);
    }
    Ok(())
}

pub fn check_helpers(h: &Vec<Helper>) -> Result<(), QuantaError> {
    if h.len() > MAX_HELPERS || h.iter().any(|h| h.can == 0 || h.can & !can::ALL != 0) {
        return Err(QuantaError::InvalidConfig);
    }
    Ok(())
}

/// Applies `change` now if it only tightens, else files it. Returns the id to
/// apply or cancel it by.
pub fn propose(
    env: &Env,
    cfg: &mut Config,
    tier: Tier,
    change: Change,
) -> Result<Option<u64>, QuantaError> {
    freeze_free(env, cfg)?;
    validate(env, cfg, &change)?;
    if tightens(env, cfg, &change) {
        apply_now(env, cfg, change.clone())?;
        events::Changed { id: None, change }.publish(env);
        return Ok(None);
    }
    if tier == Tier::Owner && state::probation(env).is_some() {
        return Err(QuantaError::OnProbation);
    }
    let mut days = delay_days(&change, tier).ok_or(QuantaError::NotAllowedForTier)?;
    // With one stolen key a thief could else trust himself, or become the
    // guardians, and need no second key.
    if cfg.two_keys && tier == Tier::Owner {
        days = days.max(SLOW);
    }
    let mut list = state::pending(env);
    if list.len() >= MAX_PENDING {
        return Err(QuantaError::QueueFull);
    }
    let secs = cfg.days(days);
    let p = Pending {
        id: cfg.take_id(),
        change,
        tier,
        ready: When::after(env, secs),
        expires: When::after(env, secs + cfg.days(OPEN_DAYS)),
    };
    events::ChangePending {
        id: p.id,
        change: p.change.clone(),
        tier,
        ready: p.ready.clone(),
    }
    .publish(env);
    let id = p.id;
    list.push_back(p);
    state::set_pending(env, &list);
    Ok(Some(id))
}

/// A frozen account can still tighten its settings. A contested one can't:
/// nobody knows who is asking.
fn freeze_free(env: &Env, cfg: &Config) -> Result<(), QuantaError> {
    if freeze::contested(env, cfg) {
        return Err(QuantaError::Contested);
    }
    Ok(())
}

pub fn apply(env: &Env, cfg: &mut Config, id: u64) -> Result<(), QuantaError> {
    freeze::ensure_open(env, cfg)?;
    let mut list = state::pending(env);
    let at = list
        .iter()
        .position(|p| p.id == id)
        .ok_or(QuantaError::NotFound)? as u32;
    let p = list.get_unchecked(at);
    if !p.ready.reached(env) {
        return Err(QuantaError::PendingNotReady);
    }
    list.remove(at);
    state::set_pending(env, &list);
    validate(env, cfg, &p.change)?;
    apply_now(env, cfg, p.change.clone())?;
    events::Changed {
        id: Some(id),
        change: p.change,
    }
    .publish(env);
    Ok(())
}

fn apply_now(env: &Env, cfg: &mut Config, change: Change) -> Result<(), QuantaError> {
    match change {
        Change::Haven(a) => cfg.haven = Some(a),
        Change::TwoKeys(on) => cfg.two_keys = on,
        Change::Guardians(g) => {
            store_guardians(env, &g)?;
            state::clear_recovery(env);
            if let Some(mut s) = state::shield(env) {
                s.guardian_code = Vec::new(env);
                state::set_shield(env, &s);
            }
        }
        Change::Budget(c) => budget::set(env, cfg, &c)?,
        Change::Trust(a) => {
            if !cfg.trusted.contains(&a) {
                cfg.trusted.push_back(a);
            }
        }
        Change::Untrust(a) => {
            if let Some(i) = cfg.trusted.first_index_of(&a) {
                cfg.trusted.remove(i);
            }
            state::forget_paid(env, &a);
        }
        Change::Canaries(c) => {
            // A trip on a current canary counts first, so it can't be dodged.
            lockdown::latch(env, cfg);
            cfg.canaries = c;
        }
        Change::Sunset(l) => {
            if cfg.phase != Phase::PostQuantum {
                cfg.classical_sunset = Some(l);
            }
            lockdown::latch(env, cfg);
        }
        Change::OwnerKey(k) => install_owner_key(env, cfg, k),
        Change::BreakGlass(root) => install_root(env, cfg, root)?,
        Change::Helpers(h) => cfg.helpers = h,
        Change::ReleasePolicy(p) => cfg.release_policy = p,
        Change::Follow(ring) => release::follow(env, cfg, ring)?,
        Change::UnpinTo(hash) => release::unpin_to(env, cfg, hash),
        Change::Shield(s) => state::set_shield(env, &s),
        Change::Mandate(p) => mandate::give(env, cfg, p)?,
    }
    Ok(())
}

/// The proof of possession was checked when the key was proposed.
pub fn install_owner_key(env: &Env, cfg: &mut Config, key: PqKeyRef) {
    events::OwnerKeyChanged {
        new_pk_hash: key.pk_hash.clone(),
    }
    .publish(env);
    cfg.pq = key;
    cfg.owner_epoch += 1;
    state::clear_sessions(env);
}

/// A break-glass root is one-time: any root ever committed is refused later.
pub fn install_root(env: &Env, cfg: &mut Config, root: BytesN<32>) -> Result<(), QuantaError> {
    crate::check_root_unused(env, &root)?;
    env.storage()
        .persistent()
        .set(&state::Key::UsedRoot(root.clone()), &());
    cfg.breakglass_root = Some(root);
    Ok(())
}
