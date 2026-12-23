//! `__check_auth`: phase × class × signature.
//!
//! |                | Capped spend  | Other call | Admin              |
//! |----------------|---------------|------------|--------------------|
//! | Classical      | C             | C          | C                  |
//! | Armed          | C, S, P, C+P  | P, C+P     | C+P                |
//! | Hybrid         | S, C+P        | C+P        | C+P                |
//! | PostQuantum    | S*, P         | P          | P                  |
//! | + Lockdown     | S*, P, C+P    | P, C+P     | P, C+P             |
//!
//! `S*`: ML-DSA sessions only. Break-glass (B) authorizes exactly one call to
//! `breakglass_rotate`, in any phase from Armed on.
//!
//! Policy is checked before cryptography, so a caller gets a precise error and
//! no verification is paid for when it can't matter.

use crate::{
    events,
    limits::{self, Charge},
    lockdown::{self, Lockdown},
    state::{self, Config, PqCommitment, QuantaSig, SessionKey, SessionSig},
    QuantaAccount, QuantaAccountArgs, QuantaAccountClient, QuantaError,
};
use quanta_shared::{wots, Phase, PqKeyRef, PqSig, AUTH_CONTEXT};
use soroban_sdk::{
    auth::{Context, CustomAccountInterface},
    contractimpl,
    crypto::Hash,
    symbol_short, Address, Bytes, BytesN, Env, Symbol, TryFromVal, Vec,
};

#[contractimpl]
impl CustomAccountInterface for QuantaAccount {
    type Signature = QuantaSig;
    type Error = QuantaError;

    #[allow(non_snake_case)]
    fn __check_auth(
        env: Env,
        signature_payload: Hash<32>,
        signature: QuantaSig,
        auth_contexts: Vec<Context>,
    ) -> Result<(), QuantaError> {
        let mut cfg = state::load(&env);
        let request = Request::classify(&env, &auth_contexts);
        let payload: Bytes = signature_payload.to_bytes().into();
        match signature {
            QuantaSig::Classical(sig) => classical(&env, &mut cfg, &request, &payload, &sig)?,
            QuantaSig::Pq(p) => {
                let allowed = match cfg.phase {
                    Phase::Classical => return Err(QuantaError::NotArmed),
                    Phase::PostQuantum => true,
                    Phase::Armed if !request.admin => true,
                    _ => is_locked(&env, &cfg),
                };
                if !allowed {
                    return Err(QuantaError::InsufficientSignature);
                }
                verify_pq(&env, &pq_key(&cfg)?, &payload, &p)?;
            }
            QuantaSig::Hybrid(sig, p) => {
                if cfg.phase == Phase::Classical {
                    return Err(QuantaError::NotArmed);
                }
                let key = cfg.classical.clone().ok_or(QuantaError::NoClassicalKey)?;
                verify_pq(&env, &pq_key(&cfg)?, &payload, &p)?;
                env.crypto().ed25519_verify(&key, &payload, &sig);
            }
            QuantaSig::Session(id, sig) => session(&env, &cfg, &request, &payload, id, sig)?,
            QuantaSig::BreakGlass(w) => {
                if cfg.phase == Phase::Classical {
                    return Err(QuantaError::NotArmed);
                }
                if !request.breakglass_only {
                    return Err(QuantaError::BreakGlassScope);
                }
                let msg = signature_payload.to_array();
                let root = wots::recover_root(&env, &msg, &w.root_id, &w.chains);
                if root.is_none() || root != cfg.breakglass_root {
                    return Err(QuantaError::BreakGlassInvalid);
                }
            }
        }
        state::extend_ttl(&env);
        Ok(())
    }
}

/// What one auth entry asks for, summed over all its contexts.
struct Request {
    /// Touches this contract or deploys a contract.
    admin: bool,
    /// Every context is a plain transfer or burn out of this account.
    spends_only: bool,
    /// Exactly one context: `self.breakglass_rotate(..)`.
    breakglass_only: bool,
    spends: Vec<(Address, i128)>,
}

impl Request {
    fn classify(env: &Env, contexts: &Vec<Context>) -> Self {
        let me = env.current_contract_address();
        let mut r = Request {
            admin: false,
            spends_only: !contexts.is_empty(),
            breakglass_only: false,
            spends: Vec::new(env),
        };
        for ctx in contexts.iter() {
            let Context::Contract(c) = ctx else {
                r.admin = true;
                r.spends_only = false;
                continue;
            };
            if c.contract == me {
                r.admin = true;
                r.spends_only = false;
                r.breakglass_only =
                    contexts.len() == 1 && c.fn_name == Symbol::new(env, "breakglass_rotate");
                continue;
            }
            // `approve` is deliberately not a spend: an approval outlives a
            // lockdown, which would leave a classical path open.
            let amount_at = if c.fn_name == symbol_short!("transfer") {
                2
            } else if c.fn_name == symbol_short!("burn") {
                1
            } else {
                r.spends_only = false;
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
                Some(n)
                    if n >= 0 && c.args.len() == amount_at + 1 && from.as_ref() == Some(&me) =>
                {
                    r.spends.push_back((c.contract, n))
                }
                _ => r.spends_only = false,
            }
        }
        r
    }
}

fn classical(
    env: &Env,
    cfg: &mut Config,
    request: &Request,
    payload: &Bytes,
    sig: &BytesN<64>,
) -> Result<(), QuantaError> {
    let key = cfg.classical.clone().ok_or(QuantaError::NoClassicalKey)?;
    if cfg.phase != Phase::Classical {
        if !lockdown::classical_trusted(env, cfg) {
            return Err(QuantaError::LockedDown);
        }
        if cfg.phase != Phase::Armed || !request.spends_only {
            return Err(QuantaError::InsufficientSignature);
        }
        let now = env.ledger().sequence();
        for (token, amount) in request.spends.iter() {
            match limits::charge(&mut cfg.allowances, &token, amount, now) {
                Charge::Ok { remaining } => events::AllowanceSpent {
                    token,
                    amount,
                    remaining,
                }
                .publish(env),
                Charge::UnknownToken => return Err(QuantaError::InsufficientSignature),
                Charge::OverCap => return Err(QuantaError::AllowanceExceeded),
            }
        }
        state::save(env, cfg);
    }
    env.crypto().ed25519_verify(&key, payload, sig);
    Ok(())
}

fn session(
    env: &Env,
    cfg: &Config,
    request: &Request,
    payload: &Bytes,
    id: u32,
    sig: SessionSig,
) -> Result<(), QuantaError> {
    let mut s = state::session(env, id).ok_or(QuantaError::SessionNotFound)?;
    let now = env.ledger().sequence();
    if s.expires_at <= now {
        return Err(QuantaError::SessionExpired);
    }
    if matches!(s.key, SessionKey::Ed25519(_)) {
        if cfg.phase == Phase::PostQuantum {
            return Err(QuantaError::InsufficientSignature);
        }
        if !lockdown::classical_trusted(env, cfg) {
            return Err(QuantaError::LockedDown);
        }
    }
    if !request.spends_only {
        return Err(QuantaError::SessionScope);
    }
    for (token, amount) in request.spends.iter() {
        match limits::charge(&mut s.limits, &token, amount, now) {
            Charge::Ok { .. } => {}
            Charge::UnknownToken => return Err(QuantaError::SessionScope),
            Charge::OverCap => return Err(QuantaError::SessionCapExceeded),
        }
    }
    match (&s.key, sig) {
        (SessionKey::Ed25519(pk), SessionSig::Ed25519(sig)) => {
            env.crypto().ed25519_verify(pk, payload, &sig)
        }
        (SessionKey::MlDsa(key), SessionSig::MlDsa(p)) => verify_pq(env, key, payload, &p)?,
        _ => return Err(QuantaError::InsufficientSignature),
    }
    state::set_session(env, id, &s);
    Ok(())
}

/// Lockdown as seen by a PQ signature. Unreadable canaries don't count here:
/// dropping the Ed25519 requirement needs positive evidence.
fn is_locked(env: &Env, cfg: &Config) -> bool {
    lockdown::effective(env, cfg) != Lockdown::None
}

fn pq_key(cfg: &Config) -> Result<PqKeyRef, QuantaError> {
    match &cfg.pq {
        PqCommitment::Key(key) => Ok(key.clone()),
        PqCommitment::None => Err(QuantaError::NotArmed),
    }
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

fn verify_pq(env: &Env, key: &PqKeyRef, payload: &Bytes, p: &PqSig) -> Result<(), QuantaError> {
    check_pq_shape(env, key, p)?;
    key.alg.verify(env, p, payload, AUTH_CONTEXT);
    Ok(())
}
