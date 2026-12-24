#![no_std]
//! Quantum-canary protection for OpenZeppelin smart accounts.
//!
//! Implements the `Policy` interface of `stellar-accounts` 0.8. While every
//! canary is alive, a rule needs `threshold` of its signers. As soon as one trips
//! or can't be read, only signers behind a trusted post-quantum verifier count,
//! and the rule needs `pq_threshold` of those.
//!
//! An account picks which of its rules to use for a call, and an attacker picks
//! the weakest. Install this policy on every rule that a classical key can
//! satisfy, above all on the one that manages the account itself.

use soroban_sdk::{
    auth::Context, contract, contractclient, contracterror, contractimpl, contracttype,
    panic_with_error, Address, Bytes, BytesN, Env, String, Vec,
};

const DAY: u32 = 17_280;
pub const MAX_CANARIES: u32 = 4;
pub const MAX_VERIFIERS: u32 = 4;

// The next three types mirror `stellar_accounts::smart_account`.

#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq, PartialOrd, Ord)]
pub enum Signer {
    /// Signs with its own authorization: a G-account or another contract.
    Delegated(Address),
    /// A verifier contract, and the key data it understands.
    External(Address, Bytes),
}

#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum ContextRuleType {
    Default,
    CallContract(Address),
    CreateContract(BytesN<32>),
    CreateContractExternalRef(Address, String),
}

#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ContextRule {
    pub id: u32,
    pub context_type: ContextRuleType,
    pub name: String,
    pub signers: Vec<Signer>,
    pub signer_ids: Vec<u32>,
    pub policies: Vec<Address>,
    pub policy_ids: Vec<u32>,
    pub valid_until: Option<u32>,
}

/// What an account chooses when it installs the policy on a rule.
#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct CanaryPolicyParams {
    pub canaries: Vec<Address>,
    /// Verifier contracts whose signatures survive a quantum computer.
    pub pq_verifiers: Vec<Address>,
    /// Signers needed while every canary is alive.
    pub threshold: u32,
    /// Post-quantum signers needed after a trip.
    pub pq_threshold: u32,
}

#[contracterror]
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
#[repr(u32)]
pub enum CanaryPolicyError {
    NotInstalled = 1,
    AlreadyInstalled = 2,
    InvalidParams = 3,
    /// A canary has already tripped or doesn't answer.
    CanaryNotAlive = 4,
    /// Not enough signers.
    ThresholdNotMet = 5,
    /// A canary tripped, and too few of the signers are post-quantum.
    PostQuantumRequired = 6,
}

#[contracttype]
enum Key {
    /// Per account and rule id.
    Params(Address, u32),
}

#[contractclient(name = "CanaryClient")]
#[allow(dead_code)]
trait Canary {
    fn is_tripped(env: Env) -> bool;
}

#[contract]
pub struct CanaryPolicy;

#[contractimpl]
impl CanaryPolicy {
    /// Refuses a setup that could never sign again after a trip.
    pub fn install(
        env: Env,
        install_params: CanaryPolicyParams,
        context_rule: ContextRule,
        smart_account: Address,
    ) {
        smart_account.require_auth();
        let p = install_params;
        let key = Key::Params(smart_account, context_rule.id);
        if env.storage().persistent().has(&key) {
            panic_with_error!(&env, CanaryPolicyError::AlreadyInstalled);
        }
        let pq = post_quantum(&p, &context_rule.signers);
        if p.canaries.is_empty()
            || p.canaries.len() > MAX_CANARIES
            || p.pq_verifiers.len() > MAX_VERIFIERS
            || !(1..=context_rule.signers.len()).contains(&p.threshold)
            || !(1..=pq).contains(&p.pq_threshold)
        {
            panic_with_error!(&env, CanaryPolicyError::InvalidParams);
        }
        if !all_alive(&env, &p) {
            panic_with_error!(&env, CanaryPolicyError::CanaryNotAlive);
        }
        env.storage().persistent().set(&key, &p);
        extend(&env, &key);
    }

    pub fn uninstall(env: Env, context_rule: ContextRule, smart_account: Address) {
        smart_account.require_auth();
        let key = Key::Params(smart_account, context_rule.id);
        load(&env, &key);
        env.storage().persistent().remove(&key);
    }

    /// Called by the account's `__check_auth`. `authenticated_signers` are the
    /// rule's signers whose signatures the account has verified. It changes
    /// nothing but the entry's lifetime, so it needs no authorization.
    pub fn enforce(
        env: Env,
        _context: Context,
        authenticated_signers: Vec<Signer>,
        context_rule: ContextRule,
        smart_account: Address,
    ) {
        let key = Key::Params(smart_account, context_rule.id);
        let p = load(&env, &key);
        if all_alive(&env, &p) {
            if authenticated_signers.len() < p.threshold {
                panic_with_error!(&env, CanaryPolicyError::ThresholdNotMet);
            }
        } else if post_quantum(&p, &authenticated_signers) < p.pq_threshold {
            panic_with_error!(&env, CanaryPolicyError::PostQuantumRequired);
        }
        extend(&env, &key);
    }

    pub fn get_params(
        env: Env,
        context_rule_id: u32,
        smart_account: Address,
    ) -> CanaryPolicyParams {
        load(&env, &Key::Params(smart_account, context_rule_id))
    }

    /// Would a classical signature still count for this rule?
    pub fn classical_trusted(env: Env, context_rule_id: u32, smart_account: Address) -> bool {
        let p = load(&env, &Key::Params(smart_account, context_rule_id));
        all_alive(&env, &p)
    }
}

fn load(env: &Env, key: &Key) -> CanaryPolicyParams {
    env.storage()
        .persistent()
        .get(key)
        .unwrap_or_else(|| panic_with_error!(env, CanaryPolicyError::NotInstalled))
}

fn extend(env: &Env, key: &Key) {
    env.storage()
        .persistent()
        .extend_ttl(key, 30 * DAY, 120 * DAY);
}

/// Fails closed: a canary that can't be read counts as tripped.
fn all_alive(env: &Env, p: &CanaryPolicyParams) -> bool {
    p.canaries
        .iter()
        .all(|c| CanaryClient::new(env, &c).try_is_tripped() == Ok(Ok(false)))
}

fn post_quantum(p: &CanaryPolicyParams, signers: &Vec<Signer>) -> u32 {
    signers
        .iter()
        .filter(|s| matches!(s, Signer::External(v, _) if p.pq_verifiers.contains(v)))
        .count() as u32
}
