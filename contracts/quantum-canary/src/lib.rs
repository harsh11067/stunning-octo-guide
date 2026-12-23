#![no_std]
//! Quantum Canary: a bounty behind an Ed25519 key that nobody knows.
//!
//! `target_pk` is a nothing-up-my-sleeve point derived with RFC 9380
//! hash-to-curve from the public string `nums_msg`. A valid signature under it
//! can only exist if Ed25519 is broken. There is no admin, no pause and no
//! upgrade path: the host's `ed25519_verify` is the only judge.

use soroban_sdk::{
    contract, contracterror, contractevent, contractimpl, contracttype, token::TokenClient,
    xdr::ToXdr, Address, Bytes, BytesN, Env, String,
};

pub const MESSAGE_TAG: &[u8] = b"QSCANARY/v1";
const DAY: u32 = 17_280;

#[contracterror]
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
#[repr(u32)]
pub enum CanaryError {
    AlreadyTripped = 1,
    NotTripped = 2,
    InvalidAmount = 3,
}

#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum CanaryStatus {
    Alive,
    /// Ledger of the trip, and the claimant who proved the break.
    Tripped(u32, Address),
}

#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct CanaryInfo {
    pub target_pk: BytesN<32>,
    pub label: String,
    pub nums_msg: Bytes,
    pub bounty_token: Address,
    pub bounty: i128,
}

#[contracttype]
enum Key {
    Target,
    Label,
    NumsMsg,
    Token,
    Status,
}

#[contractevent(topics = ["canary", "tripped"], data_format = "vec")]
pub struct Tripped {
    pub claimant: Address,
    pub ledger: u32,
}

#[contractevent(topics = ["canary", "funded"], data_format = "vec")]
pub struct Funded {
    pub from: Address,
    pub amount: i128,
}

#[contractevent(topics = ["canary", "paid"], data_format = "vec")]
pub struct Paid {
    pub claimant: Address,
    pub amount: i128,
}

#[contract]
pub struct QuantumCanary;

#[contractimpl]
impl QuantumCanary {
    pub fn __constructor(
        env: Env,
        target_pk: BytesN<32>,
        label: String,
        nums_msg: Bytes,
        bounty_token: Address,
    ) {
        let s = env.storage().instance();
        s.set(&Key::Target, &target_pk);
        s.set(&Key::Label, &label);
        s.set(&Key::NumsMsg, &nums_msg);
        s.set(&Key::Token, &bounty_token);
        s.set(&Key::Status, &CanaryStatus::Alive);
        Self::extend(&env);
    }

    /// Adds to the bounty. Anyone can.
    pub fn fund(env: Env, from: Address, amount: i128) -> Result<(), CanaryError> {
        from.require_auth();
        if amount <= 0 {
            return Err(CanaryError::InvalidAmount);
        }
        if Self::is_tripped(env.clone()) {
            return Err(CanaryError::AlreadyTripped);
        }
        Self::token(&env).transfer(&from, env.current_contract_address(), &amount);
        Self::extend(&env);
        Funded { from, amount }.publish(&env);
        Ok(())
    }

    /// `"QSCANARY/v1" ‖ network_id ‖ xdr(this canary) ‖ xdr(claimant)`.
    /// Binding the claimant makes a copied signature worthless to a front-runner.
    pub fn message_for(env: Env, claimant: Address) -> Bytes {
        let mut m = Bytes::from_slice(&env, MESSAGE_TAG);
        m.append(&env.ledger().network_id().into());
        m.append(&env.current_contract_address().to_xdr(&env));
        m.append(&claimant.to_xdr(&env));
        m
    }

    /// Trips the canary, permanently. Traps unless `sig` is valid. The signature
    /// is the only authorization needed, so anyone may submit it.
    pub fn trip(env: Env, claimant: Address, sig: BytesN<64>) -> Result<(), CanaryError> {
        if Self::is_tripped(env.clone()) {
            return Err(CanaryError::AlreadyTripped);
        }
        let target: BytesN<32> = env.storage().instance().get(&Key::Target).unwrap();
        let msg = Self::message_for(env.clone(), claimant.clone());
        env.crypto().ed25519_verify(&target, &msg, &sig);

        let ledger = env.ledger().sequence();
        env.storage().instance().set(
            &Key::Status,
            &CanaryStatus::Tripped(ledger, claimant.clone()),
        );
        Self::extend(&env);
        Tripped {
            claimant: claimant.clone(),
            ledger,
        }
        .publish(&env);
        // The warning must land even if the claimant can't receive the token
        // (no trustline, for example). `claim` pays out later in that case.
        Self::pay(&env, &claimant);
        Ok(())
    }

    /// Pays any outstanding bounty to the recorded claimant. Permissionless.
    pub fn claim(env: Env) -> Result<i128, CanaryError> {
        match Self::status(env.clone()) {
            CanaryStatus::Alive => Err(CanaryError::NotTripped),
            CanaryStatus::Tripped(_, claimant) => Ok(Self::pay(&env, &claimant)),
        }
    }

    pub fn is_tripped(env: Env) -> bool {
        Self::status(env) != CanaryStatus::Alive
    }

    pub fn status(env: Env) -> CanaryStatus {
        env.storage().instance().get(&Key::Status).unwrap()
    }

    pub fn info(env: Env) -> CanaryInfo {
        let s = env.storage().instance();
        CanaryInfo {
            target_pk: s.get(&Key::Target).unwrap(),
            label: s.get(&Key::Label).unwrap(),
            nums_msg: s.get(&Key::NumsMsg).unwrap(),
            bounty_token: s.get(&Key::Token).unwrap(),
            bounty: Self::token(&env).balance(&env.current_contract_address()),
        }
    }
}

impl QuantumCanary {
    fn token(env: &Env) -> TokenClient<'_> {
        TokenClient::new(env, &env.storage().instance().get(&Key::Token).unwrap())
    }

    fn pay(env: &Env, claimant: &Address) -> i128 {
        let me = env.current_contract_address();
        let token = Self::token(env);
        let amount = match token.try_balance(&me) {
            Ok(Ok(b)) if b > 0 => b,
            _ => return 0,
        };
        if let Ok(Ok(())) = token.try_transfer(&me, claimant, &amount) {
            Paid {
                claimant: claimant.clone(),
                amount,
            }
            .publish(env);
            return amount;
        }
        0
    }

    fn extend(env: &Env) {
        env.storage().instance().extend_ttl(30 * DAY, 120 * DAY);
    }
}
