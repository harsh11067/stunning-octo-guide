#![no_std]
//! `quanta-account` v2: assume the keys are already stolen.
//!
//! v1 moves an account from Ed25519 to ML-DSA. v2 keeps that and answers every
//! attacker who ends up *holding* a key:
//!
//! * [`budget`]: little can leave at once, whoever signs.
//! * [`queue`]: the rest waits in public, and a colder key can call it off.
//! * [`change`]: loosening a setting waits too, tightening doesn't.
//! * [`freeze`]: stopping everything, and accounts two parties fight over.
//! * [`release`]: whose code this account runs, and what it refuses to run.
//! * [`auth`]: which signatures suffice for what.
//!
//! Version 3 adds an answer to the attacker who holds *no* key, but gets the
//! right people to sign the wrong thing:
//!
//! * [`shield`]: rules no signature can lift, and a breaker that trips itself.
//! * [`execute`]: signing what may change instead of what is called.
//! * [`mandate`]: keys for agents, and traps that look like them.
//!
//! Lockdown (the canary, the sunset) is v1's own source file.

mod auth;
mod budget;
mod change;
mod errors;
mod events;
mod execute;
mod freeze;
#[path = "../../quanta-account/src/lockdown.rs"]
mod lockdown;
mod mandate;
mod muxed;
mod queue;
mod release;
mod shield;
mod state;

pub use auth::{MAX_VALIDITY_BREAKGLASS, MAX_VALIDITY_OTHER, MAX_VALIDITY_SPEND};
pub use change::delay_days;
pub use errors::QuantaError;
pub use lockdown::Lockdown;
pub use muxed::join as muxed_address;
pub use quanta_shared as shared;
pub use quanta_shared_v2 as shared_v2;
pub use shield::{witness_message, MAX_ALLOWANCE_LEDGERS, WITNESS_CONTEXT};
pub use state::{
    flag, Allowance, Allowed, Approver, Bound, Breaker, Budget, By, Call, Change, Config, Freeze,
    Grant, GuardianCode, Mandate, MandateParams, Pending, Plan, QuantaSig, QuantaSigV2, QueueKind,
    Queued, Recovery, Seen, Session, SessionKey, SessionParams, SessionSig, Shield, Witness,
};

use quanta_shared::{pop, Phase, PqKeyRef, PqSig};
use quanta_shared_v2::{can, Cap, CodeMode, GuardianSet, InitV2, Tier, When, DAY, MIN_DAY};
use soroban_sdk::{
    address_payload::AddressPayload, contract, contractimpl, contracttype, token::TokenClient,
    xdr::ToXdr, Address, Bytes, BytesN, Env, String, Vec,
};
use state::Key;

pub const MAX_CANARIES: u32 = 4;
pub const MAX_BUDGETS: u32 = 8;
pub const MAX_GUARDIANS: u32 = 10;
pub const MAX_SESSIONS: u32 = 16;
pub const MAX_QUEUE: u32 = 16;
pub const MAX_PENDING: u32 = 8;
pub const MAX_HELPERS: u32 = 4;
pub const MAX_TRUSTED: u32 = 8;
pub const MAX_SWEEP: u32 = 8;

const VERSION: &str = if cfg!(feature = "drill-evil") {
    "3.1.0-drill"
} else {
    "3.0.0"
};

/// What the account runs, and by whose say.
#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct CodeInfo {
    pub mode: CodeMode,
    pub wasm: Option<BytesN<32>>,
    pub version: String,
}

/// 0 Exposed, 1 Protected, 2 Sovereign, and what is missing for the next one.
#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Stage {
    pub stage: u32,
    pub missing: Vec<Gap>,
}

#[contracttype]
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
#[repr(u32)]
pub enum Gap {
    BreakGlass = 1,
    TwoGuardians = 2,
    Canary = 3,
    Sunset = 4,
    PostQuantum = 5,
    Haven = 6,
    /// Follows releases without two weeks' notice and an auditor's approval.
    ReleasePolicy = 7,
    /// Runs on a demo clock, so its delays are too short to protect anyone.
    RealTime = 8,
}

#[contract]
pub struct QuantaAccountV2;

#[contractimpl]
impl QuantaAccountV2 {
    /// Born Armed, or PostQuantum when `init.classical` is `None`.
    pub fn __constructor(env: Env, init: InitV2, pop: PqSig) -> Result<(), QuantaError> {
        let now = env.ledger().sequence();
        let bad = init.day_secs < MIN_DAY
            || init.day_secs > DAY
            || init.classical_sunset.is_some_and(|l| l <= now)
            || (init.code != CodeMode::Pinned && init.registry.is_none())
            || init.haven == Some(env.current_contract_address());
        if bad {
            return Err(QuantaError::InvalidConfig);
        }
        check_pop(&env, &init.pq, &pop)?;
        lockdown::check_canaries(&env, &init.canaries)?;
        change::check_helpers(&init.helpers)?;
        release::check_policy(&init.release_policy)?;
        store_guardians(&env, &init.guardians)?;
        let phase = if init.classical.is_some() {
            Phase::Armed
        } else {
            Phase::PostQuantum
        };
        let mut cfg = Config {
            phase,
            classical: init.classical,
            pq: init.pq,
            breakglass_root: None,
            canaries: init.canaries,
            classical_sunset: init.classical_sunset,
            lockdown: Lockdown::None,
            lockdown_since: 0,
            hybrid_days: init.hybrid_days,
            hybrid_until: When::PAST,
            classical_epoch: 0,
            owner_epoch: 0,
            haven: init.haven,
            trusted: Vec::new(&env),
            helpers: init.helpers,
            freeze: Freeze::NONE,
            contested_until: When::PAST,
            veto_window: When::PAST,
            override_window: When::PAST,
            registry: init.registry,
            code: init.code,
            release_policy: init.release_policy,
            two_keys: false,
            day_secs: init.day_secs,
            next_id: 0,
        };
        if let Some(root) = init.breakglass_root {
            change::install_root(&env, &mut cfg, root)?;
        }
        let budgets = budget::open(&env, &cfg, &init.budgets)?;
        state::set_budgets(&env, &budgets);
        events::Born {
            phase,
            pk_hash: cfg.pq.pk_hash.clone(),
            haven: cfg.haven.clone(),
        }
        .publish(&env);
        state::save(&env, &cfg);
        state::extend_ttl(&env);
        Ok(())
    }

    // ---- the queue --------------------------------------------------------

    /// Queues a payment above the instant budget. Returns its id.
    pub fn queue_transfer(
        env: Env,
        by: By,
        token: Address,
        to: Address,
        amount: i128,
    ) -> Result<u64, QuantaError> {
        let mut cfg = state::load(&env);
        let id = queue::add(&env, &mut cfg, &by, token, to, amount, QueueKind::Transfer)?;
        state::save(&env, &cfg);
        Ok(id)
    }

    /// The same to the `M…` address made of `to` and `number`, such as an
    /// exchange deposit. `to` being trusted doesn't make any number trusted.
    pub fn queue_transfer_id(
        env: Env,
        by: By,
        token: Address,
        to: Address,
        number: u64,
        amount: i128,
    ) -> Result<u64, QuantaError> {
        let mut cfg = state::load(&env);
        let kind = QueueKind::TransferId(number);
        let id = queue::add(&env, &mut cfg, &by, token, to, amount, kind)?;
        state::save(&env, &cfg);
        Ok(id)
    }

    /// Queues an allowance above the instant budget.
    pub fn queue_approve(
        env: Env,
        by: By,
        token: Address,
        spender: Address,
        amount: i128,
        until_ledger: u32,
    ) -> Result<u64, QuantaError> {
        // An allowance outlives a lockdown, so a hot key can't even queue one.
        if by != By::Owner {
            return Err(QuantaError::NotAllowedForTier);
        }
        let mut cfg = state::load(&env);
        let kind = QueueKind::Approve(until_ledger);
        let id = queue::add(&env, &mut cfg, &by, token, spender, amount, kind)?;
        state::save(&env, &cfg);
        Ok(id)
    }

    /// Permissionless once the delay has passed.
    pub fn execute_queued(env: Env, id: u64) -> Result<(), QuantaError> {
        queue::execute(&env, &state::load(&env), id, false)
    }

    /// A second kind of key agrees to a queued payment. It still waits as long
    /// as before. Only accounts with `two_keys` ask for this.
    pub fn confirm(env: Env, by: By, id: u64) -> Result<(), QuantaError> {
        let mut cfg = state::load(&env);
        lockdown::latch(&env, &mut cfg);
        let tier = authorize(&env, &cfg, &by)?;
        queue::confirm(&env, tier, id)?;
        state::save(&env, &cfg);
        Ok(())
    }

    /// The guardians vouch for a large payment, so it needn't wait. Only they
    /// can: if the owner's key could, whoever stole it would skip the queue.
    pub fn release_early(env: Env, by: By, id: u64) -> Result<(), QuantaError> {
        let mut cfg = state::load(&env);
        lockdown::latch(&env, &mut cfg);
        if authorize(&env, &cfg, &by)? != Tier::Guardians {
            return Err(QuantaError::NotAllowedForTier);
        }
        queue::execute(&env, &cfg, id, true)
    }

    // ---- other contracts --------------------------------------------------

    /// Calls other contracts under bounds the account checks itself. If more
    /// leaves or less arrives than `bounds` say, nothing has happened. Returns
    /// what changed.
    pub fn execute(
        env: Env,
        calls: Vec<Call>,
        bounds: Vec<Bound>,
    ) -> Result<Vec<Bound>, QuantaError> {
        env.current_contract_address().require_auth();
        let cfg = state::load(&env);
        execute::now(&env, &cfg, &Plan { calls, bounds })
    }

    /// The same through the queue: for more than the instant budget, and for
    /// the first contact with a contract. Anyone runs it with `execute_queued`,
    /// and the bounds are checked then.
    pub fn queue_execute(
        env: Env,
        calls: Vec<Call>,
        bounds: Vec<Bound>,
    ) -> Result<u64, QuantaError> {
        let mut cfg = admin(&env);
        let id = execute::file(&env, &mut cfg, Plan { calls, bounds })?;
        state::save(&env, &cfg);
        Ok(id)
    }

    // ---- calling things off -----------------------------------------------

    /// Calls off a queued payment or a pending change that was started by a
    /// key no colder than `by`.
    pub fn cancel(env: Env, by: By, id: u64) -> Result<(), QuantaError> {
        let mut cfg = state::load(&env);
        lockdown::latch(&env, &mut cfg);
        let tier = authorize(&env, &cfg, &by)?;
        let started = queue::cancel(&env, tier, id)?;
        if tier == Tier::Guardians && started == Tier::Owner {
            freeze::note_override(&env, &mut cfg);
        }
        state::save(&env, &cfg);
        Ok(())
    }

    /// "It wasn't me": in one call, everything this key can undo is undone, all
    /// outstanding signatures and sessions die, and nothing leaves for a while.
    pub fn stop(env: Env, by: By) -> Result<(), QuantaError> {
        let mut cfg = state::load(&env);
        lockdown::latch(&env, &mut cfg);
        let tier = authorize(&env, &cfg, &by)?;
        let owners = queue::cancel_all(&env, tier);
        if tier == Tier::Guardians && owners {
            freeze::note_override(&env, &mut cfg);
        }
        state::clear_sessions(&env);
        bump(&env, &mut cfg, tier);
        if tier == Tier::Classical {
            // Already frozen, or it had its freeze this week. The rest of
            // "stop" is worth doing all the same.
            let _ = freeze::weak(&env, &mut cfg, &env.current_contract_address());
        } else {
            freeze::strong(&env, &mut cfg, tier);
        }
        state::save(&env, &cfg);
        Ok(())
    }

    /// Voids every signature made so far by keys no colder than `by`.
    pub fn bump_epoch(env: Env, by: By) -> Result<(), QuantaError> {
        let mut cfg = state::load(&env);
        lockdown::latch(&env, &mut cfg);
        let tier = authorize(&env, &cfg, &by)?;
        bump(&env, &mut cfg, tier);
        state::save(&env, &cfg);
        Ok(())
    }

    /// Stops all outflows for a while. One guardian is enough; so is a helper.
    pub fn freeze(env: Env, by: By) -> Result<(), QuantaError> {
        let mut cfg = state::load(&env);
        lockdown::latch(&env, &mut cfg);
        match &by {
            By::Helper(who) => {
                require_helper(&cfg, who, can::FREEZE)?;
                freeze::weak(&env, &mut cfg, who)?;
            }
            By::Guardians(list) if list.len() < state::guardians(&env).threshold => {
                require_members(&env, &cfg, list)?;
                let first = list.first().ok_or(QuantaError::NotEnoughGuardians)?;
                freeze::weak(&env, &mut cfg, &first.guardian)?;
            }
            _ => match authorize(&env, &cfg, &by)? {
                Tier::Classical => freeze::weak(&env, &mut cfg, &env.current_contract_address())?,
                tier => freeze::strong(&env, &mut cfg, tier),
            },
        }
        state::save(&env, &cfg);
        Ok(())
    }

    /// Ends a freeze early, after a short cool-down. Takes a key at least as
    /// cold as the one that froze, and never the Ed25519 key.
    pub fn unfreeze(env: Env, by: By) -> Result<(), QuantaError> {
        let mut cfg = state::load(&env);
        lockdown::latch(&env, &mut cfg);
        let tier = authorize(&env, &cfg, &by)?;
        if tier < Tier::Owner {
            return Err(QuantaError::NotAllowedForTier);
        }
        freeze::lift(&env, &mut cfg, tier)?;
        state::save(&env, &cfg);
        Ok(())
    }

    /// Moves everything to the haven. The destination was fixed long before,
    /// so it hardly matters who calls: a thief who does only saves the money.
    pub fn sweep_to_haven(env: Env, by: By, tokens: Vec<Address>) -> Result<(), QuantaError> {
        let mut cfg = state::load(&env);
        lockdown::latch(&env, &mut cfg);
        let haven = cfg.haven.clone().ok_or(QuantaError::NoHaven)?;
        if tokens.len() > MAX_SWEEP {
            return Err(QuantaError::InvalidConfig);
        }
        match &by {
            By::Anyone if freeze::open_to_all(&env, &cfg) => {}
            By::Anyone => return Err(QuantaError::NotAllowedForTier),
            By::Helper(who) => require_helper(&cfg, who, can::SWEEP)?,
            _ => {
                // Only the account's own keys and its guardians end sessions
                // and void signatures. If a bot or a stranger could, they could
                // do it over and over and keep the owner from signing.
                let tier = authorize(&env, &cfg, &by)?;
                queue::cancel_all(&env, tier);
                state::clear_sessions(&env);
                bump(&env, &mut cfg, tier);
            }
        }
        state::save(&env, &cfg);
        sweep(&env, &haven, &tokens);
        Ok(())
    }

    /// Opens a trap: mandate `id` was planted for thieves, and one has used it.
    /// `secret` proves the first, the account remembers the second. Freezes the
    /// account and lets anyone carry its money to the haven.
    pub fn trip_wire(env: Env, id: u32, secret: BytesN<32>) -> Result<(), QuantaError> {
        let mut cfg = state::load(&env);
        lockdown::latch(&env, &mut cfg);
        mandate::trip(&env, &mut cfg, id, &secret)?;
        state::save(&env, &cfg);
        Ok(())
    }

    // ---- settings ---------------------------------------------------------

    /// Changes a setting. What only tightens applies at once and returns
    /// `None`. Everything else waits, and returns the id to apply it by.
    pub fn propose(env: Env, by: By, change: Change) -> Result<Option<u64>, QuantaError> {
        if matches!(change, Change::OwnerKey(_)) {
            return Err(QuantaError::PqKeyMismatch); // needs its proof: `propose_key`
        }
        Self::file(env, by, change)
    }

    /// Proposes a new owner key, with proof that somebody holds it.
    pub fn propose_key(
        env: Env,
        by: By,
        key: PqKeyRef,
        pop: PqSig,
    ) -> Result<Option<u64>, QuantaError> {
        check_pop(&env, &key, &pop)?;
        Self::file(env, by, Change::OwnerKey(key))
    }

    /// Permissionless once the delay has passed.
    pub fn apply_pending(env: Env, id: u64) -> Result<(), QuantaError> {
        let mut cfg = state::load(&env);
        change::apply(&env, &mut cfg, id)?;
        state::save(&env, &cfg);
        Ok(())
    }

    // ---- migration --------------------------------------------------------

    /// Armed → Hybrid.
    pub fn begin_migration(env: Env) -> Result<(), QuantaError> {
        let mut cfg = admin(&env);
        if cfg.phase != Phase::Armed {
            return Err(QuantaError::WrongPhase);
        }
        cfg.hybrid_until = When::after(&env, cfg.days(cfg.hybrid_days as u64));
        set_phase(&env, &mut cfg, Phase::Hybrid);
        state::save(&env, &cfg);
        Ok(())
    }

    /// Hybrid → PostQuantum, deleting the Ed25519 key. Under lockdown that key
    /// is already dead, so an Armed account may finalize directly.
    pub fn finalize_migration(env: Env) -> Result<(), QuantaError> {
        let mut cfg = admin(&env);
        if cfg.phase == Phase::PostQuantum {
            return Err(QuantaError::WrongPhase);
        }
        if cfg.lockdown == Lockdown::None {
            if cfg.phase != Phase::Hybrid {
                return Err(QuantaError::WrongPhase);
            }
            if !cfg.hybrid_until.reached(&env) {
                return Err(QuantaError::HybridDwellNotMet);
            }
        }
        go_post_quantum(&env, &mut cfg);
        change::second_key(&cfg, &state::guardians(&env))?;
        state::save(&env, &cfg);
        Ok(())
    }

    /// Turns every Ed25519 path off for good: the owner or the guardians
    /// believe that key is stolen.
    pub fn lock_classical(env: Env, by: By) -> Result<(), QuantaError> {
        let mut cfg = state::load(&env);
        lockdown::latch(&env, &mut cfg);
        let reason = match authorize(&env, &cfg, &by)? {
            Tier::Owner => Lockdown::OwnerPanic,
            Tier::Guardians => Lockdown::GuardianPanic,
            _ => return Err(QuantaError::NotAllowedForTier),
        };
        if cfg.lockdown != Lockdown::None {
            return Err(QuantaError::AlreadyLockedDown);
        }
        lockdown::set(&env, &mut cfg, reason);
        state::save(&env, &cfg);
        Ok(())
    }

    /// Permissionless. Persists a lockdown that is due.
    pub fn sync_canaries(env: Env) -> bool {
        let mut cfg = state::load(&env);
        if lockdown::latch(&env, &mut cfg) {
            state::save(&env, &cfg);
        }
        state::extend_ttl(&env);
        cfg.lockdown != Lockdown::None
    }

    // ---- sessions ---------------------------------------------------------

    /// A key for one app or bot. What it spends also counts against the
    /// account's own instant budget, so adding one loosens nothing.
    pub fn add_session(env: Env, params: SessionParams) -> Result<u32, QuantaError> {
        let cfg = admin(&env);
        freeze::ensure_open(&env, &cfg)?;
        if params.ttl_secs == 0 || params.ttl_secs > 365 * DAY || params.limits.is_empty() {
            return Err(QuantaError::InvalidConfig);
        }
        let limits = budget::open(&env, &cfg, &params.limits)?;
        let mut live = state::live_sessions(&env);
        if live.len() >= MAX_SESSIONS {
            return Err(QuantaError::TooManySessions);
        }
        let id = state::next_session_id(&env);
        live.push_back(id);
        state::set_live_sessions(&env, &live);
        let expires_at = env.ledger().timestamp() + params.ttl_secs;
        let s = Session {
            key: params.key,
            limits,
            expires_at,
        };
        state::set_session(&env, id, &s);
        state::save(&env, &cfg);
        events::SessionAdded { id, expires_at }.publish(&env);
        Ok(id)
    }

    pub fn revoke_session(env: Env, id: u32) -> Result<(), QuantaError> {
        let cfg = admin(&env);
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

    /// Takes a mandate back. New ones are given with `Change::Mandate`.
    pub fn revoke_mandate(env: Env, id: u32) -> Result<(), QuantaError> {
        let cfg = admin(&env);
        state::mandate(&env, id).ok_or(QuantaError::SessionNotFound)?;
        state::drop_mandate(&env, id);
        state::save(&env, &cfg);
        events::SessionRevoked { id }.publish(&env);
        Ok(())
    }

    // ---- guardians --------------------------------------------------------

    /// The guardians start replacing a lost or stolen owner key.
    pub fn recovery_initiate(
        env: Env,
        approvers: Vec<Approver>,
        new_pq: PqKeyRef,
        pop: PqSig,
        new_breakglass_root: Option<BytesN<32>>,
    ) -> Result<(), QuantaError> {
        let mut cfg = state::load(&env);
        lockdown::latch(&env, &mut cfg);
        let g = require_quorum(&env, &cfg, &approvers)?;
        check_pop(&env, &new_pq, &pop)?;
        shield::owner_key_free(&env, &new_pq)?;
        if let Some(root) = &new_breakglass_root {
            check_root_unused(&env, root)?;
        }
        let ready = When::after(&env, cfg.days(g.delay_days as u64));
        events::RecoveryInitiated {
            new_pk_hash: new_pq.pk_hash.clone(),
            ready: ready.clone(),
        }
        .publish(&env);
        let mut approvals = Vec::new(&env);
        approvers
            .iter()
            .for_each(|a| approvals.push_back(a.guardian));
        state::set_recovery(
            &env,
            &Recovery {
                new_pq,
                new_breakglass_root,
                approvals,
                ready,
            },
        );
        state::save(&env, &cfg);
        Ok(())
    }

    /// The owner calls a recovery off. If the guardians have just called off
    /// something of the owner's, that makes the account contested.
    pub fn recovery_veto(env: Env) -> Result<(), QuantaError> {
        let mut cfg = admin(&env);
        state::recovery(&env).ok_or(QuantaError::RecoveryNone)?;
        state::clear_recovery(&env);
        freeze::note_veto(&env, &mut cfg);
        state::save(&env, &cfg);
        events::RecoveryVetoed {}.publish(&env);
        Ok(())
    }

    /// Permissionless once the delay has passed. Ends in PostQuantum, and
    /// throws out everything the old key had started.
    pub fn recovery_execute(env: Env) -> Result<(), QuantaError> {
        let mut cfg = state::load(&env);
        lockdown::latch(&env, &mut cfg);
        let r = state::recovery(&env).ok_or(QuantaError::RecoveryNone)?;
        if !r.ready.reached(&env) {
            return Err(QuantaError::RecoveryNotReady);
        }
        // Approvals given before Q-Day by Ed25519 guardians stop counting too.
        reject_classical(&cfg, &r.approvals)?;
        state::clear_recovery(&env);
        if let Some(root) = r.new_breakglass_root {
            change::install_root(&env, &mut cfg, root)?;
        }
        take_over(&env, &mut cfg, r.new_pq, Tier::Guardians);
        if cfg.phase != Phase::PostQuantum {
            go_post_quantum(&env, &mut cfg);
        }
        state::save(&env, &cfg);
        shield::land(&env, &cfg);
        Ok(())
    }

    // ---- break-glass ------------------------------------------------------

    /// The one call a break-glass signature authorizes, and nothing else does.
    /// The coldest key ends every dispute: a new owner key, a new sheet, and a
    /// clean slate. `then` may also file one change at this tier's delay.
    pub fn breakglass_rotate(
        env: Env,
        new_pq: PqKeyRef,
        pop: PqSig,
        new_root: BytesN<32>,
        then: Option<Change>,
    ) -> Result<(), QuantaError> {
        let mut cfg = admin(&env);
        check_pop(&env, &new_pq, &pop)?;
        change::install_root(&env, &mut cfg, new_root.clone())?;
        state::clear_recovery(&env);
        shield::owner_key_free(&env, &new_pq)?;
        take_over(&env, &mut cfg, new_pq, Tier::BreakGlass);
        state::set_probation(&env, None);
        if let Some(change) = then {
            change::propose(&env, &mut cfg, Tier::BreakGlass, change)?;
        }
        state::save(&env, &cfg);
        events::BreakglassUsed { new_root }.publish(&env);
        Ok(())
    }

    // ---- code -------------------------------------------------------------

    /// Stops following releases and stays on the code that runs now.
    pub fn pin(env: Env, by: By) -> Result<(), QuantaError> {
        let mut cfg = state::load(&env);
        match &by {
            By::Helper(who) => require_helper(&cfg, who, can::PIN)?,
            _ => {
                authorize(&env, &cfg, &by)?;
            }
        }
        release::pin(&env, &mut cfg, None)?;
        state::save(&env, &cfg);
        Ok(())
    }

    /// Permissionless. If a scheduled release breaks this account's policy, the
    /// account pins itself before the new code can take over.
    pub fn pin_if_policy_violated(env: Env) -> Result<(), QuantaError> {
        let mut cfg = state::load(&env);
        let bad = release::violation(&env, &cfg).ok_or(QuantaError::PolicyNotViolated)?;
        release::pin(&env, &mut cfg, Some(bad.id))?;
        state::save(&env, &cfg);
        Ok(())
    }

    // ---- views ------------------------------------------------------------

    pub fn config(env: Env) -> Config {
        state::load(&env)
    }

    pub fn phase(env: Env) -> Phase {
        state::load(&env).phase
    }

    /// The lockdown in force right now, stored or not.
    pub fn lockdown(env: Env) -> Lockdown {
        lockdown::effective(&env, &state::load(&env))
    }

    pub fn budgets(env: Env) -> Vec<Budget> {
        state::budgets(&env)
    }

    pub fn queue(env: Env) -> Vec<Queued> {
        state::queue(&env)
    }

    pub fn pending(env: Env) -> Vec<Pending> {
        state::pending(&env)
    }

    pub fn guardians(env: Env) -> GuardianSet {
        state::guardians(&env)
    }

    pub fn recovery(env: Env) -> Option<Recovery> {
        state::recovery(&env)
    }

    pub fn sessions(env: Env) -> Vec<u32> {
        state::live_sessions(&env)
    }

    pub fn session(env: Env, id: u32) -> Option<Session> {
        state::session(&env, id)
    }

    pub fn shield(env: Env) -> Option<Shield> {
        state::shield(&env)
    }

    pub fn breaker(env: Env) -> Breaker {
        state::breaker(&env)
    }

    /// End of the probation after a recovery.
    pub fn probation(env: Env) -> Option<When> {
        state::probation(&env)
    }

    /// Can this address be paid at once?
    pub fn knows(env: Env, who: Address) -> bool {
        shield::knows(&env, &state::load(&env), &who)
    }

    /// The calls behind a queued item.
    pub fn plan(env: Env, id: u64) -> Option<Plan> {
        state::plan(&env, id)
    }

    pub fn mandates(env: Env) -> Vec<u32> {
        state::live_mandates(&env)
    }

    pub fn mandate(env: Env, id: u32) -> Option<Mandate> {
        state::mandate(&env, id)
    }

    /// The most a stolen key can take before anyone can react, per token.
    pub fn at_risk_now(env: Env) -> Vec<Cap> {
        let cfg = state::load(&env);
        if freeze::active(&env, &cfg) {
            return Vec::new(&env);
        }
        budget::at_risk(&env, &cfg)
    }

    pub fn code(env: Env) -> CodeInfo {
        CodeInfo {
            mode: state::load(&env).code,
            wasm: release::running(&env),
            version: String::from_str(&env, VERSION),
        }
    }

    pub fn security_stage(env: Env) -> Stage {
        let cfg = state::load(&env);
        let post_quantum = cfg.phase == Phase::PostQuantum;
        let p = &cfg.release_policy;
        let releases_ok =
            cfg.code == CodeMode::Pinned || (p.min_notice_secs >= 14 * DAY && p.min_auditors > 0);
        let first = [
            (Gap::BreakGlass, cfg.breakglass_root.is_some()),
            (
                Gap::TwoGuardians,
                state::guardians(&env).commitments.len() >= 2,
            ),
            (Gap::Canary, post_quantum || !cfg.canaries.is_empty()),
            (Gap::Sunset, post_quantum || cfg.classical_sunset.is_some()),
        ];
        let second = [
            (Gap::PostQuantum, post_quantum),
            (Gap::Haven, cfg.haven.is_some()),
            (Gap::ReleasePolicy, releases_ok),
            (Gap::RealTime, cfg.real_time()),
        ];
        let mut stage = 0;
        let mut missing = Vec::new(&env);
        for (n, gaps) in [(1, first), (2, second)] {
            gaps.iter()
                .filter(|(_, ok)| !ok)
                .for_each(|(g, _)| missing.push_back(*g));
            if missing.is_empty() {
                stage = n;
            } else {
                break;
            }
        }
        Stage { stage, missing }
    }
}

impl QuantaAccountV2 {
    fn file(env: Env, by: By, change: Change) -> Result<Option<u64>, QuantaError> {
        let mut cfg = state::load(&env);
        lockdown::latch(&env, &mut cfg);
        let tier = authorize(&env, &cfg, &by)?;
        if tier < Tier::Owner {
            return Err(QuantaError::NotAllowedForTier);
        }
        let id = change::propose(&env, &mut cfg, tier, change)?;
        state::save(&env, &cfg);
        Ok(id)
    }
}

/// Moves whole balances to the haven.
fn sweep(env: &Env, haven: &Address, tokens: &Vec<Address>) {
    let me = env.current_contract_address();
    for token in tokens.iter() {
        let t = TokenClient::new(env, &token);
        let amount = t.balance(&me);
        if amount > 0 {
            // One token that refuses must not hold back the others.
            let ok = matches!(t.try_transfer(&me, haven, &amount), Ok(Ok(())));
            events::Swept {
                token,
                to: haven.clone(),
                amount,
                ok,
            }
            .publish(env);
        }
    }
}

/// Requires what `by` claims, and returns how cold that is. For the account's
/// own keys `__check_auth` has compared the claim with the signature.
fn authorize(env: &Env, cfg: &Config, by: &By) -> Result<Tier, QuantaError> {
    match by {
        By::Classical | By::Owner => {
            env.current_contract_address().require_auth();
            Ok(if *by == By::Owner {
                Tier::Owner
            } else {
                Tier::Classical
            })
        }
        By::Guardians(list) => {
            require_quorum(env, cfg, list)?;
            Ok(Tier::Guardians)
        }
        By::Helper(_) | By::Anyone => Err(QuantaError::NotAllowedForTier),
    }
}

/// Requires this account's authorization, then latches any lockdown that is due.
fn admin(env: &Env) -> Config {
    env.current_contract_address().require_auth();
    let mut cfg = state::load(env);
    lockdown::latch(env, &mut cfg);
    cfg
}

fn require_helper(cfg: &Config, who: &Address, power: u32) -> Result<(), QuantaError> {
    let ok = cfg
        .helpers
        .iter()
        .any(|h| h.who == *who && h.can & power != 0);
    if !ok {
        return Err(QuantaError::NotHelper);
    }
    who.require_auth();
    Ok(())
}

fn bump(env: &Env, cfg: &mut Config, tier: Tier) {
    cfg.classical_epoch += 1;
    if tier >= Tier::Owner {
        cfg.owner_epoch += 1;
    }
    events::EpochBumped {
        classical: cfg.classical_epoch,
        owner: cfg.owner_epoch,
    }
    .publish(env);
}

/// A new owner key moves in: everything started by keys up to `tier` is void.
fn take_over(env: &Env, cfg: &mut Config, key: PqKeyRef, tier: Tier) {
    queue::cancel_all(env, tier);
    change::install_owner_key(env, cfg, key);
    cfg.classical_epoch += 1;
    freeze::settle(cfg);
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
    set_phase(env, cfg, Phase::PostQuantum);
}

fn check_pop(env: &Env, key: &PqKeyRef, proof: &PqSig) -> Result<(), QuantaError> {
    auth::check_pq_shape(env, key, proof)?;
    let me = env.current_contract_address();
    pop::verify(env, &me, key.alg, &key.pk_hash, proof);
    Ok(())
}

fn check_root_unused(env: &Env, root: &BytesN<32>) -> Result<(), QuantaError> {
    if env.storage().persistent().has(&Key::UsedRoot(root.clone())) {
        return Err(QuantaError::BreakGlassReused);
    }
    Ok(())
}

fn check_guardians(g: &GuardianSet) -> Result<(), QuantaError> {
    let n = g.commitments.len();
    let duplicate = g
        .commitments
        .iter()
        .enumerate()
        .any(|(i, c)| g.commitments.first_index_of(&c) != Some(i as u32));
    if duplicate {
        return Err(QuantaError::DuplicateGuardian);
    }
    if n > MAX_GUARDIANS
        || g.threshold > n
        || (g.threshold == 0) != (n == 0)
        || (n > 0 && g.delay_days == 0)
    {
        return Err(QuantaError::InvalidConfig);
    }
    Ok(())
}

fn store_guardians(env: &Env, g: &GuardianSet) -> Result<(), QuantaError> {
    check_guardians(g)?;
    state::set_guardians(env, g);
    Ok(())
}

/// `sha256("QSG" ‖ xdr(guardian) ‖ salt)`
fn commitment(env: &Env, a: &Approver) -> BytesN<32> {
    let mut b = Bytes::from_slice(env, b"QSG");
    b.append(&a.guardian.clone().to_xdr(env));
    b.append(&a.salt.clone().into());
    env.crypto().sha256(&b).to_bytes()
}

/// Every approver is a guardian, signs, and may still be trusted to.
fn require_members(env: &Env, cfg: &Config, list: &Vec<Approver>) -> Result<(), QuantaError> {
    let known = state::guardians(env).commitments;
    let mut seen: Vec<Address> = Vec::new(env);
    for a in list.iter() {
        if seen.contains(&a.guardian) {
            return Err(QuantaError::DuplicateGuardian);
        }
        let c = commitment(env, &a);
        if !known.contains(&c) {
            return Err(QuantaError::NotGuardian);
        }
        shield::same_code(env, &a.guardian, &c)?;
        a.guardian.require_auth();
        seen.push_back(a.guardian);
    }
    reject_classical(cfg, &seen)
}

fn require_quorum(
    env: &Env,
    cfg: &Config,
    list: &Vec<Approver>,
) -> Result<GuardianSet, QuantaError> {
    let g = state::guardians(env);
    if g.threshold == 0 || list.len() < g.threshold {
        return Err(QuantaError::NotEnoughGuardians);
    }
    require_members(env, cfg, list)?;
    Ok(g)
}

/// A `G...` guardian signs with Ed25519, so once Ed25519 is considered broken
/// it no longer counts. Contract guardians decide for themselves.
fn reject_classical(cfg: &Config, approvers: &Vec<Address>) -> Result<(), QuantaError> {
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
