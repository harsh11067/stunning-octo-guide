#![no_std]
//! `quanta-account`: a Soroban custom account that migrates from Ed25519 to
//! ML-DSA in guarded steps.
//!
//! * [`auth`] decides whether a signature is sufficient for what it authorizes.
//! * [`lockdown`] turns every classical path off, permanently or on request.
//! * This file holds the public interface and the state transitions.
//!
//! Admin functions all start with [`admin`], which requires this account's own
//! authorization. *Which* signatures that takes is decided only in [`auth`].

mod auth;
mod errors;
mod events;
mod limits;
mod lockdown;
mod state;

pub use errors::QuantaError;
pub use limits::{Allowance, TokenRisk};
pub use lockdown::Lockdown;
pub use quanta_shared as shared;
pub use state::{
    Config, PqCommitment, QuantaSig, RecoveryRequest, Session, SessionKey, SessionParams,
    SessionSig,
};

use quanta_shared::{pop, ArmParams, Genesis, Guardians, InitConfig, Phase, PqKeyRef, PqSig};
use soroban_sdk::{
    address_payload::AddressPayload, contract, contractimpl, Address, BytesN, Env, Vec,
};
use state::Key;

pub const MAX_CANARIES: u32 = 4;
pub const MAX_LIMITS: u32 = 8;
pub const MAX_GUARDIANS: u32 = 10;
pub const MAX_SESSIONS: u32 = 16;
/// Shortest recovery delay the contract accepts (about a minute). Real accounts
/// should use days: the delay is the owner's window to veto.
pub const MIN_RECOVERY_DELAY: u32 = 10;

#[contract]
pub struct QuantaAccount;

#[contractimpl]
impl QuantaAccount {
    /// Starts Classical or directly Armed, as `init.genesis` says.
    pub fn __constructor(
        env: Env,
        init: InitConfig,
        pop: Option<PqSig>,
    ) -> Result<(), QuantaError> {
        let mut cfg = Config::classical(&env, init.classical);
        if let Genesis::Armed(params) = init.genesis {
            let pop = pop.ok_or(QuantaError::MissingPop)?;
            apply_arm(&env, &mut cfg, params, &pop)?;
        }
        state::save(&env, &cfg);
        state::extend_ttl(&env);
        Ok(())
    }

    // ---- ceremony ---------------------------------------------------------

    /// Classical → Armed. Commits to a PQ key, proven by `pop`.
    pub fn arm(env: Env, params: ArmParams, pop: PqSig) -> Result<(), QuantaError> {
        let mut cfg = admin(&env);
        apply_arm(&env, &mut cfg, params, &pop)?;
        state::save(&env, &cfg);
        Ok(())
    }

    /// Armed → Hybrid.
    pub fn begin_migration(env: Env) -> Result<(), QuantaError> {
        let mut cfg = admin(&env);
        if cfg.phase != Phase::Armed {
            return Err(QuantaError::WrongPhase);
        }
        cfg.hybrid_since = Some(env.ledger().sequence());
        set_phase(&env, &mut cfg, Phase::Hybrid);
        state::save(&env, &cfg);
        Ok(())
    }

    /// Hybrid → PostQuantum, deleting the Ed25519 key. Under lockdown the
    /// classical key is already dead, so no dwell time applies and an Armed
    /// account may finalize directly.
    pub fn finalize_migration(env: Env) -> Result<(), QuantaError> {
        let mut cfg = admin(&env);
        if cfg.lockdown == Lockdown::None {
            let since = match (cfg.phase, cfg.hybrid_since) {
                (Phase::Hybrid, Some(since)) => since,
                _ => return Err(QuantaError::WrongPhase),
            };
            if env.ledger().sequence() < since.saturating_add(cfg.min_hybrid_ledgers) {
                return Err(QuantaError::HybridDwellNotMet);
            }
        } else if !matches!(cfg.phase, Phase::Armed | Phase::Hybrid) {
            return Err(QuantaError::WrongPhase);
        }
        go_post_quantum(&env, &mut cfg);
        state::save(&env, &cfg);
        Ok(())
    }

    /// Replaces the PQ key. Ends all sessions.
    pub fn rotate_pq(env: Env, new: PqKeyRef, pop: PqSig) -> Result<(), QuantaError> {
        let mut cfg = armed_admin(&env)?;
        install_pq(&env, &mut cfg, new, &pop)?;
        state::save(&env, &cfg);
        Ok(())
    }

    // ---- settings ---------------------------------------------------------

    /// Replaces the guardians. Cancels any pending recovery.
    pub fn set_guardians(env: Env, guardians: Guardians) -> Result<(), QuantaError> {
        let cfg = armed_admin(&env)?;
        store_guardians(&env, &guardians)?;
        state::clear_recovery(&env);
        state::save(&env, &cfg);
        Ok(())
    }

    /// Replaces the canary list. A trip on a current canary latches first, so
    /// it can't be dodged by unsubscribing.
    pub fn set_canaries(env: Env, canaries: Vec<Address>) -> Result<(), QuantaError> {
        let mut cfg = armed_admin(&env)?;
        lockdown::check_canaries(&env, &canaries)?;
        cfg.canaries = canaries;
        state::save(&env, &cfg);
        Ok(())
    }

    /// Sets the last-resort ledger for classical signatures. Only ever earlier.
    pub fn set_sunset(env: Env, ledger: u32) -> Result<(), QuantaError> {
        let mut cfg = armed_admin(&env)?;
        if cfg.classical_sunset.is_some_and(|current| ledger > current) {
            return Err(QuantaError::SunsetNotMonotone);
        }
        cfg.classical_sunset = Some(ledger);
        lockdown::latch(&env, &mut cfg);
        state::save(&env, &cfg);
        Ok(())
    }

    /// Replaces the break-glass commitment (a new printed sheet).
    pub fn set_breakglass(env: Env, root: BytesN<32>) -> Result<(), QuantaError> {
        let mut cfg = armed_admin(&env)?;
        install_breakglass(&env, &mut cfg, root)?;
        state::save(&env, &cfg);
        Ok(())
    }

    // ---- sessions ---------------------------------------------------------

    pub fn add_session(env: Env, params: SessionParams) -> Result<u32, QuantaError> {
        let cfg = armed_admin(&env)?;
        let now = env.ledger().sequence();
        if params.expires_at <= now || params.limits.is_empty() {
            return Err(QuantaError::InvalidConfig);
        }
        let limits = limits::open(&params.limits, now)?;
        let mut live = state::live_sessions(&env);
        if live.len() >= MAX_SESSIONS {
            return Err(QuantaError::TooManySessions);
        }
        let id = state::next_session_id(&env);
        live.push_back(id);
        state::set_live_sessions(&env, &live);
        state::set_session(
            &env,
            id,
            &Session {
                key: params.key,
                limits,
                expires_at: params.expires_at,
            },
        );
        state::save(&env, &cfg);
        events::SessionAdded {
            id,
            expires_at: params.expires_at,
        }
        .publish(&env);
        Ok(id)
    }

    pub fn revoke_session(env: Env, id: u32) -> Result<(), QuantaError> {
        let cfg = armed_admin(&env)?;
        let mut live = state::live_sessions(&env);
        let at = live
            .first_index_of(id)
            .ok_or(QuantaError::SessionNotFound)?;
        live.remove(at);
        state::set_live_sessions(&env, &live);
        env.storage().persistent().remove(&Key::Session(id));
        state::save(&env, &cfg);
        events::SessionRevoked { id }.publish(&env);
        Ok(())
    }

    // ---- lockdown ---------------------------------------------------------

    /// Owner-triggered lockdown, liftable after the guardian delay.
    pub fn panic_lockdown(env: Env) -> Result<(), QuantaError> {
        let mut cfg = armed_admin(&env)?;
        if cfg.lockdown != Lockdown::None {
            return Err(QuantaError::AlreadyLockedDown);
        }
        lockdown::set(&env, &mut cfg, Lockdown::OwnerPanic);
        state::save(&env, &cfg);
        Ok(())
    }

    /// Lifts an owner panic. Every other lockdown is permanent.
    pub fn lift_owner_panic(env: Env) -> Result<(), QuantaError> {
        let mut cfg = armed_admin(&env)?;
        match cfg.lockdown {
            Lockdown::None => return Err(QuantaError::NotLockedDown),
            Lockdown::OwnerPanic => {}
            _ => return Err(QuantaError::PermanentLockdown),
        }
        let delay = state::guardians(&env).map_or(MIN_RECOVERY_DELAY, |g| g.delay_ledgers);
        if env.ledger().sequence() < cfg.lockdown_since.saturating_add(delay) {
            return Err(QuantaError::LiftNotReady);
        }
        cfg.lockdown = Lockdown::None;
        state::save(&env, &cfg);
        events::LockdownLifted {}.publish(&env);
        Ok(())
    }

    /// Permissionless. Persists a lockdown that is due because a canary tripped
    /// or the sunset passed. Returns whether the account is locked down.
    pub fn sync_canaries(env: Env) -> bool {
        let mut cfg = state::load(&env);
        if lockdown::latch(&env, &mut cfg) {
            state::save(&env, &cfg);
        }
        state::extend_ttl(&env);
        cfg.lockdown != Lockdown::None
    }

    // ---- guardians --------------------------------------------------------

    /// Starts a recovery to `new_pq`. A threshold of guardians must authorize.
    /// Replaces any pending request and restarts the delay.
    pub fn recovery_initiate(
        env: Env,
        new_pq: PqKeyRef,
        new_breakglass_root: Option<BytesN<32>>,
        pop: PqSig,
        approvers: Vec<Address>,
    ) -> Result<(), QuantaError> {
        let mut cfg = state::load(&env);
        lockdown::latch(&env, &mut cfg);
        let g = require_guardians(&env, &approvers)?;
        reject_classical_guardians(&cfg, &approvers)?;
        check_pop(&env, &new_pq, &pop)?;
        let execute_after = env.ledger().sequence().saturating_add(g.delay_ledgers);
        events::RecoveryInitiated {
            new_pk_hash: new_pq.pk_hash.clone(),
            execute_after,
        }
        .publish(&env);
        state::set_recovery(
            &env,
            &RecoveryRequest {
                new_pq,
                new_breakglass_root,
                approvals: approvers,
                execute_after,
            },
        );
        state::save(&env, &cfg);
        Ok(())
    }

    /// The owner cancels a pending recovery. A break-glass rotation also does.
    pub fn recovery_veto(env: Env) -> Result<(), QuantaError> {
        let cfg = armed_admin(&env)?;
        state::recovery(&env).ok_or(QuantaError::RecoveryNone)?;
        state::clear_recovery(&env);
        state::save(&env, &cfg);
        events::RecoveryVetoed {}.publish(&env);
        Ok(())
    }

    /// Permissionless once the delay has passed. The account goes straight to
    /// PostQuantum: after a recovery the old Ed25519 key is lost or suspect.
    pub fn recovery_execute(env: Env) -> Result<(), QuantaError> {
        let mut cfg = state::load(&env);
        lockdown::latch(&env, &mut cfg);
        let r = state::recovery(&env).ok_or(QuantaError::RecoveryNone)?;
        if env.ledger().sequence() < r.execute_after {
            return Err(QuantaError::RecoveryNotReady);
        }
        // Approvals given before Q-Day by Ed25519 guardians stop counting too.
        reject_classical_guardians(&cfg, &r.approvals)?;
        let pk_hash = r.new_pq.pk_hash.clone();
        cfg.pq = PqCommitment::Key(r.new_pq);
        if let Some(root) = r.new_breakglass_root {
            install_breakglass(&env, &mut cfg, root)?;
        }
        state::clear_recovery(&env);
        state::clear_sessions(&env);
        if cfg.phase != Phase::PostQuantum {
            go_post_quantum(&env, &mut cfg);
        }
        state::save(&env, &cfg);
        events::RecoveryExecuted {
            new_pk_hash: pk_hash,
        }
        .publish(&env);
        Ok(())
    }

    /// Guardian-triggered lockdown. Permanent.
    pub fn guardian_panic(env: Env, approvers: Vec<Address>) -> Result<(), QuantaError> {
        let mut cfg = state::load(&env);
        lockdown::latch(&env, &mut cfg);
        require_guardians(&env, &approvers)?;
        if !matches!(cfg.lockdown, Lockdown::None | Lockdown::OwnerPanic) {
            return Err(QuantaError::AlreadyLockedDown);
        }
        lockdown::set(&env, &mut cfg, Lockdown::GuardianPanic);
        state::save(&env, &cfg);
        Ok(())
    }

    // ---- break-glass ------------------------------------------------------

    /// The only call a break-glass signature can authorize. Installs a new PQ
    /// key and a new sheet, and cancels any pending recovery.
    pub fn breakglass_rotate(
        env: Env,
        new_pq: PqKeyRef,
        new_root: BytesN<32>,
        pop: PqSig,
    ) -> Result<(), QuantaError> {
        let mut cfg = armed_admin(&env)?;
        install_breakglass(&env, &mut cfg, new_root.clone())?;
        install_pq(&env, &mut cfg, new_pq, &pop)?;
        state::clear_recovery(&env);
        state::save(&env, &cfg);
        events::BreakglassUsed { new_root }.publish(&env);
        Ok(())
    }

    // ---- views ------------------------------------------------------------

    pub fn config(env: Env) -> Config {
        state::load(&env)
    }

    pub fn phase(env: Env) -> Phase {
        state::load(&env).phase
    }

    /// The lockdown in force right now, including one that is due but has not
    /// been written yet.
    pub fn lockdown(env: Env) -> Lockdown {
        lockdown::effective(&env, &state::load(&env))
    }

    pub fn guardians(env: Env) -> Option<Guardians> {
        state::guardians(&env)
    }

    pub fn recovery(env: Env) -> Option<RecoveryRequest> {
        state::recovery(&env)
    }

    pub fn sessions(env: Env) -> Vec<u32> {
        state::live_sessions(&env)
    }

    pub fn session(env: Env, id: u32) -> Option<Session> {
        state::session(&env, id)
    }

    /// What someone who can forge Ed25519 could still take, per token.
    pub fn quantum_at_risk(env: Env) -> Result<Vec<TokenRisk>, QuantaError> {
        let cfg = state::load(&env);
        if cfg.phase == Phase::Classical {
            return Err(QuantaError::NotArmed); // everything is at risk
        }
        Ok(limits::at_risk(&env, &cfg))
    }
}

/// Requires this account's authorization, then latches any lockdown that is due.
fn admin(env: &Env) -> Config {
    env.current_contract_address().require_auth();
    let mut cfg = state::load(env);
    lockdown::latch(env, &mut cfg);
    cfg
}

fn armed_admin(env: &Env) -> Result<Config, QuantaError> {
    let cfg = admin(env);
    if cfg.phase == Phase::Classical {
        return Err(QuantaError::NotArmed);
    }
    Ok(cfg)
}

fn apply_arm(env: &Env, cfg: &mut Config, p: ArmParams, proof: &PqSig) -> Result<(), QuantaError> {
    if cfg.phase != Phase::Classical {
        return Err(QuantaError::WrongPhase);
    }
    let now = env.ledger().sequence();
    if p.classical_sunset.is_some_and(|l| l <= now) {
        return Err(QuantaError::InvalidConfig);
    }
    check_pop(env, &p.pq, proof)?;
    lockdown::check_canaries(env, &p.canaries)?;
    store_guardians(env, &p.guardians)?;
    if let Some(root) = p.breakglass_root {
        install_breakglass(env, cfg, root)?;
    }
    events::Armed {
        pk_hash: p.pq.pk_hash.clone(),
        alg: p.pq.alg,
        sunset: p.classical_sunset,
    }
    .publish(env);
    cfg.allowances = limits::open(&p.allowances, now)?;
    cfg.pq = PqCommitment::Key(p.pq);
    cfg.canaries = p.canaries;
    cfg.classical_sunset = p.classical_sunset;
    cfg.min_hybrid_ledgers = p.min_hybrid_ledgers;
    set_phase(env, cfg, Phase::Armed);
    Ok(())
}

fn set_phase(env: &Env, cfg: &mut Config, to: Phase) {
    events::PhaseChanged {
        from: cfg.phase,
        to,
    }
    .publish(env);
    cfg.phase = to;
}

fn go_post_quantum(env: &Env, cfg: &mut Config) {
    cfg.classical = None;
    cfg.allowances = Vec::<Allowance>::new(env);
    set_phase(env, cfg, Phase::PostQuantum);
}

fn check_pop(env: &Env, key: &PqKeyRef, proof: &PqSig) -> Result<(), QuantaError> {
    auth::check_pq_shape(env, key, proof)?;
    pop::verify(
        env,
        &env.current_contract_address(),
        key.alg,
        &key.pk_hash,
        proof,
    );
    Ok(())
}

fn install_pq(
    env: &Env,
    cfg: &mut Config,
    key: PqKeyRef,
    proof: &PqSig,
) -> Result<(), QuantaError> {
    check_pop(env, &key, proof)?;
    events::PqRotated {
        new_pk_hash: key.pk_hash.clone(),
    }
    .publish(env);
    cfg.pq = PqCommitment::Key(key);
    state::clear_sessions(env);
    Ok(())
}

/// A break-glass root is one-time: any root ever committed is refused later.
fn install_breakglass(env: &Env, cfg: &mut Config, root: BytesN<32>) -> Result<(), QuantaError> {
    let used = Key::UsedRoot(root.clone());
    if env.storage().persistent().has(&used) {
        return Err(QuantaError::BreakGlassReused);
    }
    env.storage().persistent().set(&used, &());
    cfg.breakglass_root = Some(root);
    Ok(())
}

fn store_guardians(env: &Env, g: &Guardians) -> Result<(), QuantaError> {
    let me = env.current_contract_address();
    let n = g.members.len();
    if n > MAX_GUARDIANS
        || g.threshold > n
        || (g.threshold == 0) != (n == 0)
        || g.delay_ledgers < MIN_RECOVERY_DELAY
        || g.members.contains(&me)
    {
        return Err(QuantaError::InvalidConfig);
    }
    reject_duplicates(&g.members)?;
    env.storage().instance().set(&Key::Guardians, g);
    Ok(())
}

fn reject_duplicates(list: &Vec<Address>) -> Result<(), QuantaError> {
    for (i, a) in list.iter().enumerate() {
        if list.first_index_of(&a) != Some(i as u32) {
            return Err(QuantaError::DuplicateGuardian);
        }
    }
    Ok(())
}

fn require_guardians(env: &Env, approvers: &Vec<Address>) -> Result<Guardians, QuantaError> {
    let g = state::guardians(env).ok_or(QuantaError::NotEnoughGuardians)?;
    reject_duplicates(approvers)?;
    if g.threshold == 0 || approvers.len() < g.threshold {
        return Err(QuantaError::NotEnoughGuardians);
    }
    for a in approvers.iter() {
        if !g.members.contains(&a) {
            return Err(QuantaError::NotGuardian);
        }
        a.require_auth();
    }
    Ok(g)
}

/// A `G...` guardian signs with Ed25519, so once Ed25519 is considered broken
/// it no longer counts. Contract guardians decide for themselves.
fn reject_classical_guardians(cfg: &Config, approvers: &Vec<Address>) -> Result<(), QuantaError> {
    let quantum = matches!(cfg.lockdown, Lockdown::CanaryTripped(_) | Lockdown::Sunset);
    if quantum
        && approvers
            .iter()
            .any(|a| !matches!(a.to_payload(), Some(AddressPayload::ContractIdHash(_))))
    {
        return Err(QuantaError::ClassicalGuardian);
    }
    Ok(())
}
