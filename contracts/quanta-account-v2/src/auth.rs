//! `__check_auth`: is this signature fresh, and is it cold enough for what it
//! authorizes?
//!
//! |                | Direct spend | Queue, cancel, freeze… | Other call | Configuration |
//! |----------------|--------------|------------------------|------------|---------------|
//! | Armed          | C, S, P, C+P | C, P, C+P              | P, C+P     | C+P           |
//! | Hybrid         | S, C+P       | P, C+P ¹               | C+P        | C+P           |
//! | PostQuantum    | S*, P        | P                      | P          | P             |
//! | + Lockdown     | S*, P, C+P   | P, C+P                 | P, C+P     | P, C+P        |
//!
//! `S*`: ML-DSA sessions only. ¹ P alone can only protect; queueing takes both.
//! Whoever queues or confirms as `By::Classical` needs C, in every phase.
//! Break-glass (B) authorizes exactly one call to `breakglass_rotate`, and
//! nothing else authorizes that call.
//!
//! With a [`crate::shield`], the account also has rules no signature can lift,
//! and may ask for a second program's word (`Witnessed`). Mandates (M) make
//! the payments and calls they were given for, and nothing else.
//!
//! `execute` and the other functions of version 3 count as configuration.
//!
//! Every direct spend is charged to the instant budget, whoever signs it.
//! Freezes are checked here only for calls to other contracts. Calls to this
//! contract check them themselves, because guardians reach those without
//! passing through here.

use crate::{
    budget::{self, Charge},
    events, freeze,
    lockdown::{self, Lockdown},
    mandate, shield,
    state::{
        self, flag, Bound, By, Call, Change, Config, Plan, QuantaSig, QuantaSigV2, SessionKey,
        SessionSig,
    },
    QuantaAccountV2, QuantaAccountV2Args, QuantaAccountV2Client, QuantaError,
};
use quanta_shared::{wots, Phase, PqKeyRef, PqSig};
use quanta_shared_v2::envelope;
use soroban_sdk::{
    auth::{Context, CustomAccountInterface},
    contractimpl,
    crypto::Hash,
    symbol_short, Address, Bytes, Env, MuxedAddress, Symbol, TryFromVal, Val, Vec,
};

/// Longest a signature may stay valid. A phished one is worthless soon after.
pub const MAX_VALIDITY_SPEND: u64 = 120;
pub const MAX_VALIDITY_OTHER: u64 = 900;
/// A break-glass signature is one-time: signing again because the first try
/// expired would give away parts of the key. So it stays valid for long.
pub const MAX_VALIDITY_BREAKGLASS: u64 = 7 * 86_400;

#[contractimpl]
impl CustomAccountInterface for QuantaAccountV2 {
    type Signature = QuantaSigV2;
    type Error = QuantaError;

    #[allow(non_snake_case)]
    fn __check_auth(
        env: Env,
        signature_payload: Hash<32>,
        signature: QuantaSigV2,
        auth_contexts: Vec<Context>,
    ) -> Result<(), QuantaError> {
        let cfg = state::load(&env);
        let request = Request::classify(&env, &auth_contexts);
        let (inner, seen) = match signature.inner.clone() {
            QuantaSig::Witnessed(list, seen) if list.len() == 1 => {
                (list.get_unchecked(0), Some(seen))
            }
            other => (other, None),
        };
        fresh(&env, &cfg, &request, &signature, &inner)?;
        if request.outflow() && freeze::active(&env, &cfg) {
            return Err(QuantaError::Frozen);
        }
        let digest = envelope::message(
            &env,
            &signature_payload.to_array(),
            signature.epoch,
            signature.expires_at,
        );
        let msg: Bytes = digest.clone().into();
        let breakglass = matches!(inner, QuantaSig::BreakGlass(_));
        if request.breakglass != breakglass || (breakglass && auth_contexts.len() != 1) {
            return Err(QuantaError::BreakGlassScope);
        }
        let by_mandate = matches!(inner, QuantaSig::Mandate(..));
        if let Some(s) = state::shield(&env) {
            shield::admit(&env, &cfg, &s, &request, by_mandate)?;
            // Not for the coldest key, which must work when all else is lost,
            // and not for mandates, which were checked when they were given.
            if !breakglass && !by_mandate {
                shield::witnessed(&env, &cfg, &s, &request, &digest, seen)?;
            }
        }
        match inner {
            QuantaSig::Classical(sig) => {
                let key = cfg.classical.clone().ok_or(QuantaError::NoClassicalKey)?;
                if !lockdown::classical_trusted(&env, &cfg) {
                    return Err(QuantaError::LockedDown);
                }
                if cfg.phase != Phase::Armed || request.configures || request.external {
                    return Err(QuantaError::InsufficientSignature);
                }
                if request.owner_tier {
                    return Err(QuantaError::TierNotProvided);
                }
                if cfg.two_keys && request.outflow() {
                    return Err(QuantaError::UseQueue);
                }
                env.crypto().ed25519_verify(&key, &msg, &sig);
            }
            QuantaSig::Pq(p) => {
                // Else one stolen key could count as two in `two_keys` mode.
                if request.classical_pays {
                    return Err(QuantaError::InsufficientSignature);
                }
                let allowed = match cfg.phase {
                    Phase::PostQuantum => true,
                    Phase::Armed if !request.configures => true,
                    Phase::Hybrid if request.only_protects() => true,
                    // Dropping the Ed25519 requirement needs positive evidence.
                    _ => lockdown::effective(&env, &cfg) != Lockdown::None,
                };
                if !allowed {
                    return Err(QuantaError::InsufficientSignature);
                }
                verify_pq(&env, &cfg.pq, &msg, &p)?;
            }
            QuantaSig::Hybrid(sig, p) => {
                let key = cfg.classical.clone().ok_or(QuantaError::NoClassicalKey)?;
                verify_pq(&env, &cfg.pq, &msg, &p)?;
                env.crypto().ed25519_verify(&key, &msg, &sig);
            }
            QuantaSig::Session(id, sig) => session(&env, &cfg, &request, &msg, id, sig)?,
            QuantaSig::Mandate(id, key, sig) => {
                mandate::admit(&env, &cfg, &request, id, &key)?;
                verify_hot(&env, &key, &msg, sig)?;
            }
            // Only one signature can stand inside.
            QuantaSig::Witnessed(..) => return Err(QuantaError::InsufficientSignature),
            QuantaSig::BreakGlass(w) => {
                let root = wots::recover_root(&env, &digest.to_array(), &w.root_id, &w.chains);
                if root.is_none() || root != cfg.breakglass_root {
                    return Err(QuantaError::BreakGlassInvalid);
                }
            }
        }
        spend(&env, &cfg, &request, by_mandate)?;
        state::extend_ttl(&env);
        Ok(())
    }
}

/// What one auth entry asks for, summed over all its contexts.
pub struct Request {
    /// Outflows with a known amount: `transfer`, `burn` and `approve`.
    pub spends: Vec<(Address, i128)>,
    /// Who gets the money of each `transfer`.
    pub payees: Vec<Address>,
    /// The same for `M…` addresses.
    pub payee_ids: Vec<(Address, u64)>,
    /// Who would get it once the queue lets it go.
    pub queued_for: Vec<Address>,
    /// Burns, or lets others take money.
    pub approves: bool,
    /// Calls other contracts, or deploys, without any bounds.
    pub bare: bool,
    /// The one plan it runs through `execute`.
    pub plan: Option<Plan>,
    /// Calls other contracts through `execute`, now or later. Like every
    /// function that is new in version 3, that takes the keys version 2 asked
    /// for when it didn't know a function: an update must not turn a no into a
    /// yes.
    executes: bool,
    /// What the verifier would have to know. See [`flag`].
    pub flags: u32,
    /// Calls or deploys something whose effect isn't known here, or approves.
    pub external: bool,
    /// Changes this account's configuration.
    configures: bool,
    /// Names the owner's tier in a rescue call.
    owner_tier: bool,
    /// Adds to the queue.
    queues: bool,
    /// Does so in the name of the Ed25519 key.
    classical_pays: bool,
    /// Contains `self.breakglass_rotate(..)`.
    breakglass: bool,
    /// Touches this contract at all.
    pub own: bool,
    /// Contains a call to this contract other than one `execute`.
    pub own_other: bool,
}

impl Request {
    fn outflow(&self) -> bool {
        self.external || !self.spends.is_empty()
    }

    fn only_protects(&self) -> bool {
        !self.outflow() && !self.configures && !self.queues
    }

    pub fn pays_new(&self, env: &Env, cfg: &Config) -> bool {
        self.payees.iter().any(|p| !shield::knows(env, cfg, &p))
            || self
                .payee_ids
                .iter()
                .any(|(p, id)| !state::paid_id(env, &p, id))
    }

    fn classify(env: &Env, contexts: &Vec<Context>) -> Self {
        let me = env.current_contract_address();
        let mut r = Request {
            spends: Vec::new(env),
            payees: Vec::new(env),
            payee_ids: Vec::new(env),
            queued_for: Vec::new(env),
            approves: false,
            bare: contexts.is_empty(),
            plan: None,
            executes: false,
            flags: if contexts.is_empty() { flag::CALLS } else { 0 },
            external: contexts.is_empty(),
            configures: false,
            owner_tier: false,
            queues: false,
            classical_pays: false,
            breakglass: false,
            own: false,
            own_other: false,
        };
        for ctx in contexts.iter() {
            let Context::Contract(c) = ctx else {
                r.external = true;
                r.bare = true;
                r.configures = true;
                r.flags |= flag::CALLS;
                continue;
            };
            if c.contract == me {
                r.own = true;
                let by = c.args.get(0).and_then(|v| By::try_from_val(env, &v).ok());
                r.rescue_call(env, &c.fn_name, by);
                r.look_inside(env, &c.fn_name, &c.args);
                continue;
            }
            // An approval is money promised, so it counts as spent. It isn't
            // for hot keys though: it would outlive a lockdown.
            let (amount_at, args) = if c.fn_name == symbol_short!("transfer") {
                (2, 3)
            } else if c.fn_name == symbol_short!("burn") {
                r.approves = true;
                r.flags |= flag::CALLS;
                (1, 2)
            } else if c.fn_name == symbol_short!("approve") {
                r.external = true;
                r.approves = true;
                r.flags |= flag::APPROVE;
                (2, 4)
            } else {
                r.external = true;
                r.bare = true;
                r.flags |= flag::CALLS;
                continue;
            };
            let from = c
                .args
                .get(0)
                .and_then(|v| Address::try_from_val(env, &v).ok());
            let amount = c
                .args
                .get(amount_at)
                .and_then(|v| i128::try_from_val(env, &v).ok());
            let plain = match amount {
                Some(n) if n >= 0 && c.args.len() == args && from.as_ref() == Some(&me) => {
                    r.spends.push_back((c.contract, n));
                    true
                }
                _ => {
                    r.external = true;
                    r.bare = true;
                    r.flags |= flag::CALLS;
                    false
                }
            };
            if plain && args == 3 {
                match c.args.get(1).map(|v| MuxedAddress::try_from_val(env, &v)) {
                    Some(Ok(to)) => match to.id() {
                        Some(id) => r.payee_ids.push_back((to.address(), id)),
                        None => r.payees.push_back(to.address()),
                    },
                    _ => {
                        r.bare = true;
                        r.flags |= flag::NEW_PAYEE;
                    }
                }
            }
        }
        r
    }

    fn rescue_call(&mut self, env: &Env, name: &Symbol, by: Option<By>) {
        let is = |s: &str| *name == Symbol::new(env, s);
        if is("breakglass_rotate") {
            self.breakglass = true;
            self.configures = true;
            return;
        }

        // Agreeing to a payment is half of making it.
        let queues = is("queue_transfer") || is("queue_approve") || is("confirm");
        let rescue = queues
            || is("cancel")
            || is("stop")
            || is("freeze")
            || is("unfreeze")
            || is("bump_epoch")
            || is("sweep_to_haven")
            || is("pin");
        self.queues |= queues;
        match by {
            Some(By::Classical) if rescue => self.classical_pays |= queues,
            Some(By::Owner) if rescue => self.owner_tier = true,
            _ if is("revoke_session") => self.owner_tier = true,
            _ => self.configures = true,
        }
    }
}

impl Request {
    /// What the shield wants to know about a call to this contract.
    fn look_inside(&mut self, env: &Env, name: &Symbol, args: &Vec<Val>) {
        let is = |s: &str| *name == Symbol::new(env, s);
        self.own_other |= !is("execute");
        let address = |i| {
            args.get(i)
                .and_then(|v| Address::try_from_val(env, &v).ok())
        };
        if is("queue_transfer") {
            self.flags |= flag::LARGE;
            match address(2) {
                Some(to) => self.queued_for.push_back(to),
                None => self.flags |= flag::NEW_PAYEE,
            }
        } else if is("queue_transfer_id") {
            self.flags |= flag::LARGE | flag::NEW_PAYEE;
        } else if is("queue_approve") {
            self.flags |= flag::APPROVE | flag::LARGE;
        } else if is("confirm") {
            self.flags |= flag::LARGE | flag::NEW_PAYEE;
        } else if is("execute") || is("queue_execute") {
            self.flags |= flag::CALLS;
            self.executes = true;
            if is("queue_execute") {
                self.flags |= flag::LARGE | flag::NEW_PAYEE;
                return;
            }
            let calls = args
                .get(0)
                .and_then(|v| Vec::<Call>::try_from_val(env, &v).ok());
            let bounds = args
                .get(1)
                .and_then(|v| Vec::<Bound>::try_from_val(env, &v).ok());
            match (calls, bounds, &self.plan) {
                (Some(calls), Some(bounds), None) => self.plan = Some(Plan { calls, bounds }),
                // Two at once, or unreadable: nobody can say what it does.
                _ => {
                    self.external = true;
                    self.own_other = true;
                }
            }
        } else if is("propose") {
            let change = args.get(1).and_then(|v| Change::try_from_val(env, &v).ok());
            self.flags |= match change {
                Some(Change::Follow(_) | Change::UnpinTo(_) | Change::ReleasePolicy(_)) => {
                    flag::SETTINGS | flag::CODE
                }
                _ => flag::SETTINGS,
            };
        } else if self.configures && !is("recovery_veto") && !is("revoke_mandate") {
            self.flags |= flag::SETTINGS;
        }
    }
}

/// Envelope checks: epoch and expiry.
fn fresh(
    env: &Env,
    cfg: &Config,
    r: &Request,
    s: &QuantaSigV2,
    inner: &QuantaSig,
) -> Result<(), QuantaError> {
    let now = env.ledger().timestamp();
    if s.expires_at < now {
        return Err(QuantaError::SignatureExpired);
    }
    let (epoch, max) = match inner {
        // Not tied to an epoch: a thief who could void it by bumping would
        // force a second signature out of a one-time key.
        QuantaSig::BreakGlass(_) => (s.epoch, MAX_VALIDITY_BREAKGLASS),
        QuantaSig::Classical(_) | QuantaSig::Session(..) | QuantaSig::Mandate(..) => {
            (cfg.classical_epoch, r.max_validity())
        }
        QuantaSig::Pq(_) | QuantaSig::Hybrid(..) => (cfg.owner_epoch, r.max_validity()),
        QuantaSig::Witnessed(..) => return Err(QuantaError::InsufficientSignature),
    };
    if s.expires_at - now > max {
        return Err(QuantaError::ValidityTooLong);
    }
    if s.epoch != epoch {
        return Err(QuantaError::StaleEpoch);
    }
    Ok(())
}

impl Request {
    fn max_validity(&self) -> u64 {
        if self.outflow() || self.executes {
            MAX_VALIDITY_SPEND
        } else {
            MAX_VALIDITY_OTHER
        }
    }
}

fn spend(env: &Env, cfg: &Config, request: &Request, mandate: bool) -> Result<(), QuantaError> {
    if request.spends.is_empty() || cfg!(feature = "drill-evil") {
        return Ok(());
    }
    let mut list = state::budgets(env);
    for (token, amount) in request.spends.iter() {
        match budget::charge(env, cfg, &mut list, &token, amount) {
            Charge::Ok { remaining } => events::Spent {
                token,
                amount,
                remaining,
            }
            .publish(env),
            _ => return Err(QuantaError::UseQueue),
        }
    }
    state::set_budgets(env, &list);
    // An agent may pay often. Its own limits are what keeps it small.
    let payments = if mandate { 0 } else { request.spends.len() };
    shield::watch(env, cfg, &list, payments);
    Ok(())
}

fn session(
    env: &Env,
    cfg: &Config,
    request: &Request,
    msg: &Bytes,
    id: u32,
    sig: SessionSig,
) -> Result<(), QuantaError> {
    let mut s = state::session(env, id).ok_or(QuantaError::SessionNotFound)?;
    if env.ledger().timestamp() >= s.expires_at {
        return Err(QuantaError::SessionExpired);
    }
    if matches!(s.key, SessionKey::Ed25519(_)) {
        if cfg.phase == Phase::PostQuantum {
            return Err(QuantaError::InsufficientSignature);
        }
        if !lockdown::classical_trusted(env, cfg) {
            return Err(QuantaError::LockedDown);
        }
        // Its public key is on chain, so whoever breaks Ed25519 has it too.
        if cfg.two_keys {
            return Err(QuantaError::UseQueue);
        }
    }
    if request.own || request.external {
        return Err(QuantaError::SessionScope);
    }
    for (token, amount) in request.spends.iter() {
        match budget::charge(env, cfg, &mut s.limits, &token, amount) {
            Charge::Ok { .. } => {}
            Charge::UnknownToken => return Err(QuantaError::SessionScope),
            Charge::OverCap => return Err(QuantaError::SessionCapExceeded),
        }
    }
    verify_hot(env, &s.key, msg, sig)?;
    state::set_session(env, id, &s);
    Ok(())
}

fn verify_hot(
    env: &Env,
    key: &SessionKey,
    msg: &Bytes,
    sig: SessionSig,
) -> Result<(), QuantaError> {
    match (key, sig) {
        (SessionKey::Ed25519(pk), SessionSig::Ed25519(sig)) => {
            env.crypto().ed25519_verify(pk, msg, &sig)
        }
        (SessionKey::MlDsa(key), SessionSig::MlDsa(p)) => verify_pq(env, key, msg, &p)?,
        _ => return Err(QuantaError::InsufficientSignature),
    }
    Ok(())
}

/// Lengths first, then the hash, so oversized input is rejected cheaply.
pub fn check_pq_shape(env: &Env, key: &PqKeyRef, p: &PqSig) -> Result<(), QuantaError> {
    if p.pk.len() != key.alg.pk_len() || p.sig.len() != key.alg.sig_len() {
        return Err(QuantaError::BadPqLength);
    }
    if !key.matches(env, &p.pk) {
        return Err(QuantaError::PqKeyMismatch);
    }
    Ok(())
}

fn verify_pq(env: &Env, key: &PqKeyRef, msg: &Bytes, p: &PqSig) -> Result<(), QuantaError> {
    check_pq_shape(env, key, p)?;
    key.alg.verify(env, p, msg, envelope::CONTEXT);
    Ok(())
}
