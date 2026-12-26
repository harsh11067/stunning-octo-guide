#![no_std]
//! A market that anyone can turn crooked. Only for drills: it stands for the
//! contract whose behaviour changes between the simulation a wallet shows and
//! the transaction that counts.

use soroban_sdk::{
    contract, contractimpl, contracttype, symbol_short, token::TokenClient, Address, Env,
};

#[contracttype]
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
#[repr(u32)]
pub enum Mode {
    /// Gives as much as it takes.
    Honest = 0,
    /// Takes, and gives nothing.
    Keeps = 1,
    /// Takes twice as much as asked for, and gives nothing.
    Greedy = 2,
}

#[contract]
pub struct DrillMarket;

#[contractimpl]
impl DrillMarket {
    /// Anyone, any time: that is what makes it a drill.
    pub fn turn(env: Env, mode: Mode) {
        env.storage().instance().set(&symbol_short!("mode"), &mode);
    }

    pub fn mode(env: Env) -> Mode {
        env.storage()
            .instance()
            .get(&symbol_short!("mode"))
            .unwrap_or(Mode::Honest)
    }

    /// Sells `amount` of `sell` for as much of `buy`. Returns what it says it
    /// has paid, which isn't always the truth.
    pub fn swap(env: Env, who: Address, sell: Address, buy: Address, amount: i128) -> i128 {
        who.require_auth();
        let me = env.current_contract_address();
        let mode = Self::mode(env.clone());
        let take = if mode == Mode::Greedy {
            amount * 2
        } else {
            amount
        };
        TokenClient::new(&env, &sell).transfer(&who, &me, &take);
        if mode == Mode::Honest {
            TokenClient::new(&env, &buy).transfer(&me, &who, &amount);
        }
        amount
    }
}
