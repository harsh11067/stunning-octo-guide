#![no_std]
//! Deterministic deployment of v2 accounts, alone or as a pair with a cold
//! haven. No admin. As in v1, an address commits to the whole configuration it
//! was made for.

use quanta_shared::PqSig;
use quanta_shared_v2::{CodeMode, InitV2};
use soroban_sdk::{
    contract, contracterror, contractevent, contractimpl, contracttype, xdr::ToXdr, Address, Bytes,
    BytesN, ContractExecutable, ContractExecutableRef, Env,
};

const LEDGERS: u32 = 17_280;

#[contracterror]
#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord)]
#[repr(u32)]
pub enum FactoryError {
    /// The hot account must name the haven deployed with it.
    HavenMismatch = 1,
    /// Following releases needs a registry.
    NoRegistry = 2,
}

#[contracttype]
enum Key {
    Wasm,
}

#[contractevent(topics = ["factory2", "account_created"], data_format = "vec")]
pub struct AccountCreated {
    pub address: Address,
    pub haven: Option<Address>,
    pub code: CodeMode,
}

#[contract]
pub struct QuantaFactoryV2;

#[contractimpl]
impl QuantaFactoryV2 {
    pub fn __constructor(env: Env, account_wasm: BytesN<32>) {
        env.storage().instance().set(&Key::Wasm, &account_wasm);
    }

    /// Deploys an account, pinned or following a release ring as `init.code`
    /// says. `pop` must be made for the address `predict` returns.
    pub fn deploy(
        env: Env,
        salt: BytesN<32>,
        init: InitV2,
        pop: PqSig,
    ) -> Result<Address, FactoryError> {
        let s = env.storage().instance();
        let executable = match init.code {
            CodeMode::Pinned => ContractExecutable::Wasm(s.get(&Key::Wasm).unwrap()),
            CodeMode::Following(ring) => ContractExecutable::ExternalRef(ContractExecutableRef {
                owner: init.registry.clone().ok_or(FactoryError::NoRegistry)?,
                tag: ring.tag(&env),
            }),
        };
        s.extend_ttl(30 * LEDGERS, 120 * LEDGERS);
        let (haven, code) = (init.haven.clone(), init.code.clone());
        let address = env
            .deployer()
            .with_current_contract(bind(&env, &salt, &init))
            .deploy_contract(executable, (init, pop));
        AccountCreated {
            address: address.clone(),
            haven,
            code,
        }
        .publish(&env);
        Ok(address)
    }

    /// Deploys a haven and the hot account that falls back to it, in one
    /// transaction. `hot.haven` must be the haven's predicted address.
    pub fn deploy_pair(
        env: Env,
        salt: BytesN<32>,
        hot: InitV2,
        hot_pop: PqSig,
        haven: InitV2,
        haven_pop: PqSig,
    ) -> Result<(Address, Address), FactoryError> {
        let cold = Self::deploy(env.clone(), salt.clone(), haven, haven_pop)?;
        if hot.haven.as_ref() != Some(&cold) {
            return Err(FactoryError::HavenMismatch);
        }
        let hot = Self::deploy(env, salt, hot, hot_pop)?;
        Ok((hot, cold))
    }

    pub fn predict(env: Env, salt: BytesN<32>, init: InitV2) -> Address {
        env.deployer()
            .with_current_contract(bind(&env, &salt, &init))
            .deployed_address()
    }

    pub fn account_wasm(env: Env) -> BytesN<32> {
        env.storage().instance().get(&Key::Wasm).unwrap()
    }
}

/// `sha256(salt ‖ xdr(init))`
fn bind(env: &Env, salt: &BytesN<32>, init: &InitV2) -> BytesN<32> {
    let mut b: Bytes = salt.clone().into();
    b.append(&init.clone().to_xdr(env));
    env.crypto().sha256(&b).to_bytes()
}
