#![no_std]
//! Deterministic deployment of `quanta-account`. No admin.
//!
//! The address commits to the *whole* initial configuration, not only to a
//! caller-chosen salt. Otherwise anyone could deploy a victim's predicted
//! address first with their own guardians and wait for it to be funded.

use quanta_shared::{InitConfig, PqSig};
use soroban_sdk::{
    contract, contractevent, contractimpl, contracttype, xdr::ToXdr, Address, Bytes, BytesN,
    ContractExecutable, Env,
};

const DAY: u32 = 17_280;

#[contracttype]
enum Key {
    Wasm,
    Count,
}

#[contractevent(topics = ["factory", "account_created"], data_format = "vec")]
pub struct AccountCreated {
    pub address: Address,
    pub salt: BytesN<32>,
}

#[contract]
pub struct QuantaFactory;

#[contractimpl]
impl QuantaFactory {
    pub fn __constructor(env: Env, account_wasm: BytesN<32>) {
        env.storage().instance().set(&Key::Wasm, &account_wasm);
        env.storage().instance().set(&Key::Count, &0u32);
    }

    /// Deploys an account. `pop` is required when `init.genesis` is `Armed`, and must be
    /// made for the address returned by `predict(salt, init)`.
    pub fn deploy(env: Env, salt: BytesN<32>, init: InitConfig, pop: Option<PqSig>) -> Address {
        let s = env.storage().instance();
        let wasm: BytesN<32> = s.get(&Key::Wasm).unwrap();
        let bound = Self::bind(&env, &salt, &init);
        let address = env
            .deployer()
            .with_current_contract(bound)
            .deploy_contract(ContractExecutable::Wasm(wasm), (init, pop));
        let n: u32 = s.get(&Key::Count).unwrap();
        s.set(&Key::Count, &(n + 1));
        s.extend_ttl(30 * DAY, 120 * DAY);
        AccountCreated {
            address: address.clone(),
            salt,
        }
        .publish(&env);
        address
    }

    pub fn predict(env: Env, salt: BytesN<32>, init: InitConfig) -> Address {
        let bound = Self::bind(&env, &salt, &init);
        env.deployer()
            .with_current_contract(bound)
            .deployed_address()
    }

    pub fn count(env: Env) -> u32 {
        env.storage().instance().get(&Key::Count).unwrap()
    }

    pub fn account_wasm(env: Env) -> BytesN<32> {
        env.storage().instance().get(&Key::Wasm).unwrap()
    }
}

impl QuantaFactory {
    /// `sha256(salt ‖ xdr(init))`
    fn bind(env: &Env, salt: &BytesN<32>, init: &InitConfig) -> BytesN<32> {
        let mut b: Bytes = salt.clone().into();
        b.append(&init.clone().to_xdr(env));
        env.crypto().sha256(&b).to_bytes()
    }
}
