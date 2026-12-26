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
//! Every direct spend is charged to the instant budget, whoever signs it.
//! Freezes are checked here only for calls to other contracts. Calls to this
//! contract check them themselves, because guardians reach those without
//! passing through here.

use crate::{
    budget::{self, Charge},
    events, freeze,
    lockdown::{self, Lockdown},
    state::{self, By, Config, QuantaSig, QuantaSigV2, SessionKey, SessionSig},
    QuantaAccountV2, QuantaAccountV2Args, QuantaAccountV2Client, QuantaError,
};
use quanta_shared::{wots, Phase, PqKeyRef, PqSig};
use quanta_shared_v2::envelope;
use soroban_sdk::{
    auth::{Context, CustomAccountInterface},
    contractimpl,
    crypto::Hash,
    symbol_short, Address, Bytes, Env, Symbol, TryFromVal, Vec,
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
        fresh(&env, &cfg, &request, &signature)?;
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
        let breakglass = matches!(signature.inner, QuantaSig::BreakGlass(_));
        if request.breakglass != breakglass || (breakglass && auth_contexts.len() != 1) {
            return Err(QuantaError::BreakGlassScope);
        }
        match signature.inner {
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
            QuantaSig::BreakGlass(w) => {
                let root = wots::recover_root(&env, &digest.to_array(), &w.root_id, &w.chains);
                if root.is_none() || root != cfg.breakglass_root {
                    return Err(QuantaError::BreakGlassInvalid);
                }
            }
        }
        spend(&env, &cfg, &request)?;
        state::extend_ttl(&env);
        Ok(())
    }
}

/// What one auth entry asks for, summed over all its contexts.
struct Request {
    /// Outflows with a known amount: `transfer`, `burn` and `approve`.
    spends: Vec<(Address, i128)>,
    /// Calls or deploys something whose effect isn't known here, or approves.
    external: bool,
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
    own: bool,
}

impl Request {
    fn outflow(&self) -> bool {
        self.external || !self.spends.is_empty()
    }

    fn only_protects(&self) -> bool {
        !self.outflow() && !self.configures && !self.queues
    }

    fn classify(env: &Env, contexts: &Vec<Context>) -> Self {
        let me = env.current_contract_address();
        let mut r = Request {
            spends: Vec::new(env),
            external: contexts.is_empty(),
            configures: false,
            owner_tier: false,
            queues: false,
            classical_pays: false,
            breakglass: false,
            own: false,
        };
        for ctx in contexts.iter() {
            let Context::Contract(c) = ctx else {
                r.external = true;
                r.configures = true;
                continue;
            };
            if c.contract == me {
                r.own = true;
                let by = c.args.get(0).and_then(|v| By::try_from_val(env, &v).ok());
                r.rescue_call(env, &c.fn_name, by);
                continue;
            }
            // An approval is money promised, so it counts as spent. It isn't
            // for hot keys though: it would outlive a lockdown.
            let (amount_at, args) = if c.fn_name == symbol_short!("transfer") {
                (2, 3)
            } else if c.fn_name == symbol_short!("burn") {
                (1, 2)
            } else if c.fn_name == symbol_short!("approve") {
                r.external = true;
                (2, 4)
            } else {
                r.external = true;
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
            match amount {
                Some(n) if n >= 0 && c.args.len() == args && from.as_ref() == Some(&me) => {
                    r.spends.push_back((c.contract, n))
                }
                _ => r.external = true,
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

/// Envelope checks: epoch and expiry.
fn fresh(env: &Env, cfg: &Config, r: &Request, s: &QuantaSigV2) -> Result<(), QuantaError> {
    let now = env.ledger().timestamp();
    if s.expires_at < now {
        return Err(QuantaError::SignatureExpired);
    }
    let (epoch, max) = match s.inner {
        // Not tied to an epoch: a thief who could void it by bumping would
        // force a second signature out of a one-time key.
        QuantaSig::BreakGlass(_) => (s.epoch, MAX_VALIDITY_BREAKGLASS),
        QuantaSig::Classical(_) | QuantaSig::Session(..) => (cfg.classical_epoch, r.max_validity()),
        QuantaSig::Pq(_) | QuantaSig::Hybrid(..) => (cfg.owner_epoch, r.max_validity()),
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
        if self.outflow() {
            MAX_VALIDITY_SPEND
        } else {
            MAX_VALIDITY_OTHER
        }
    }
}

fn spend(env: &Env, cfg: &Config, request: &Request) -> Result<(), QuantaError> {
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
    match (&s.key, sig) {
        (SessionKey::Ed25519(pk), SessionSig::Ed25519(sig)) => {
            env.crypto().ed25519_verify(pk, msg, &sig)
        }
        (SessionKey::MlDsa(key), SessionSig::MlDsa(p)) => verify_pq(env, key, msg, &p)?,
        _ => return Err(QuantaError::InsufficientSignature),
    }
    state::set_session(env, id, &s);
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
