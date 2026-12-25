//! Which code this account runs, and who may change it (CAP-85, CAP-68).

use crate::{events, state::Config, QuantaError};
use quanta_shared_v2::{CodeMode, RegistryClient, ReleasePolicy, Ring, Scheduled};
use soroban_sdk::{BytesN, ContractExecutable, ContractExecutableRef, Env, Executable};

const MAX_AUDITORS: u32 = 8;

pub fn check_policy(p: &ReleasePolicy) -> Result<(), QuantaError> {
    if p.auditors.len() > MAX_AUDITORS || p.min_auditors > p.auditors.len() {
        return Err(QuantaError::InvalidConfig);
    }
    Ok(())
}

/// The Wasm this contract runs right now, also when it follows a reference.
pub fn running(env: &Env) -> Option<BytesN<32>> {
    match env.current_contract_address().executable() {
        Some(Executable::Wasm(h)) => Some(h),
        _ => None,
    }
}

pub fn ensure_approved(env: &Env, cfg: &Config, hash: &BytesN<32>) -> Result<(), QuantaError> {
    let registry = cfg.registry.as_ref().ok_or(QuantaError::InvalidConfig)?;
    if !RegistryClient::new(env, registry).is_approved(hash) {
        return Err(QuantaError::ReleaseNotApproved);
    }
    Ok(())
}

pub fn follow(env: &Env, cfg: &mut Config, ring: Ring) -> Result<(), QuantaError> {
    let owner = cfg.registry.clone().ok_or(QuantaError::InvalidConfig)?;
    env.deployer()
        .update_current_contract(ContractExecutable::ExternalRef(ContractExecutableRef {
            owner,
            tag: ring.tag(env),
        }));
    set_mode(env, cfg, CodeMode::Following(ring), None);
    Ok(())
}

/// Stays on the code that is running now, whatever the registry does next.
pub fn pin(env: &Env, cfg: &mut Config, refused: Option<u32>) -> Result<(), QuantaError> {
    if cfg.code == CodeMode::Pinned {
        return Err(QuantaError::NotFollowing);
    }
    let hash = running(env).ok_or(QuantaError::InvalidConfig)?;
    env.deployer()
        .update_current_contract(ContractExecutable::Wasm(hash));
    set_mode(env, cfg, CodeMode::Pinned, refused);
    Ok(())
}

/// Only reached through `Change::UnpinTo`, after [`ensure_approved`].
pub fn unpin_to(env: &Env, cfg: &mut Config, hash: BytesN<32>) {
    env.deployer()
        .update_current_contract(ContractExecutable::Wasm(hash));
    set_mode(env, cfg, CodeMode::Pinned, None);
}

fn set_mode(env: &Env, cfg: &mut Config, mode: CodeMode, refused_release: Option<u32>) {
    events::CodeChanged {
        mode: mode.clone(),
        refused_release,
    }
    .publish(env);
    cfg.code = mode;
}

/// The release this account would refuse, judged by the code it runs today.
/// The new code never gets a say in whether it is acceptable.
pub fn violation(env: &Env, cfg: &Config) -> Option<Scheduled> {
    let (CodeMode::Following(ring), Some(registry)) = (&cfg.code, &cfg.registry) else {
        return None;
    };
    let registry = RegistryClient::new(env, registry);
    let policy = &cfg.release_policy;
    registry.scheduled(ring).filter(|s| {
        !accepts(policy, s) || registry.approvals(&s.id, &policy.auditors) < policy.min_auditors
    })
}

fn accepts(p: &ReleasePolicy, s: &Scheduled) -> bool {
    !s.revoked
        && s.notice_secs >= p.min_notice_secs
        && (s.meta.rollback_safe || !p.require_rollback_safe)
        && s.meta.deny_to_allow <= p.max_deny_to_allow
}
