#![no_std]
//! Lifeboat: a way out for ordinary `G…` accounts when Ed25519 breaks.
//!
//! The owner allows this contract to move their tokens, and names a haven: a
//! contract account with a post-quantum key. From then on the money can go to
//! that haven and nowhere else, and only if
//!
//! - one of the owner's canaries has tripped, or
//! - enough of the crew they chose have called distress, for example because
//!   the owner lost their key or an attack is known that no canary caught.
//!
//! After that *anyone* may carry it over, without a signature of the owner's,
//! who may be asleep. The owner can offer them a small share for it.
//!
//! What it can't do: the Ed25519 key stays the master of a `G…` account, so
//! whoever holds or forges it can still empty the account before the boat
//! leaves. This contract has no admin, no upgrade and no pause.

use soroban_sdk::{
    contract, contractclient, contracterror, contractevent, contractimpl, contracttype,
    token::TokenClient, Address, Env, Executable, Vec,
};

const LEDGERS: u32 = 17_280;
pub const MAX_CANARIES: u32 = 4;
pub const MAX_CREW: u32 = 10;
pub const MAX_LOADS: u32 = 8;
/// 1% of what is saved.
pub const MAX_REWARD_BPS: u32 = 100;

#[contracterror]
#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord)]
#[repr(u32)]
pub enum LifeboatError {
    /// This account has no lifeboat.
    NotAboard = 1,
    InvalidPlan = 2,
    /// The haven must be a contract that exists already.
    BadHaven = 3,
    /// A canary has already tripped or doesn't answer.
    CanaryNotAlive = 4,
    /// No canary has tripped and nobody has called distress.
    Calm = 5,
    NotCrew = 6,
    NotEnoughCrew = 7,
    InvalidAmount = 8,
}

#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Plan {
    pub haven: Address,
    pub canaries: Vec<Address>,
    /// People who may say that it is time to go.
    pub crew: Vec<Address>,
    /// How many of them it takes. 0 exactly when there is no crew.
    pub crew_needed: u32,
    /// Share for whoever carries the money over after a canary tripped, in
    /// hundredths of a percent. Distress pays nothing, or the crew could earn
    /// by calling it.
    pub reward_bps: u32,
}

#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Load {
    pub token: Address,
    pub amount: i128,
}

/// What is stored of an account, so that a stranger can save it without
/// knowing anything else about it.
#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Boat {
    pub plan: Plan,
    /// The tokens allowed when the owner last boarded.
    pub tokens: Vec<Address>,
    /// The ledger those allowances run out at.
    pub until: u32,
}

#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Alarm {
    Calm,
    CanaryTripped(Address),
    Distress,
}

#[contracttype]
enum Key {
    Boat(Address),
    Distress(Address),
}

#[contractevent(topics = ["lifeboat", "boarded"], data_format = "vec")]
pub struct Boarded {
    #[topic]
    pub owner: Address,
    pub haven: Address,
    pub until: u32,
}
#[contractevent(topics = ["lifeboat", "left"], data_format = "vec")]
pub struct Left {
    #[topic]
    pub owner: Address,
}
#[contractevent(topics = ["lifeboat", "distress"], data_format = "vec")]
pub struct Distress {
    #[topic]
    pub owner: Address,
    pub crew: Vec<Address>,
}
#[contractevent(topics = ["lifeboat", "saved"], data_format = "vec")]
pub struct Saved {
    #[topic]
    pub owner: Address,
    pub token: Address,
    pub amount: i128,
    pub reward: i128,
    pub rescuer: Address,
}

#[contractclient(name = "CanaryClient")]
#[allow(dead_code)]
trait Canary {
    fn is_tripped(env: Env) -> bool;
}

#[contract]
pub struct Lifeboat;

#[contractimpl]
impl Lifeboat {
    /// Makes or replaces the plan, and allows this contract to move up to
    /// `loads` until ledger `until`. The owner signs once for all of it.
    /// Called again before `until`, it renews the allowances. It also takes
    /// back a distress call.
    pub fn board(
        env: Env,
        owner: Address,
        plan: Plan,
        loads: Vec<Load>,
        until: u32,
    ) -> Result<(), LifeboatError> {
        owner.require_auth();
        check(&env, &owner, &plan, &loads)?;
        let me = env.current_contract_address();
        let mut tokens = Vec::new(&env);
        for l in loads.iter() {
            if l.amount <= 0 {
                return Err(LifeboatError::InvalidAmount);
            }
            TokenClient::new(&env, &l.token).approve(&owner, &me, &l.amount, &until);
            tokens.push_back(l.token);
        }
        let s = env.storage().persistent();
        let haven = plan.haven.clone();
        let boat = Boat {
            plan,
            tokens,
            until,
        };
        s.set(&Key::Boat(owner.clone()), &boat);
        s.remove(&Key::Distress(owner.clone()));
        extend(&env, &owner);
        Boarded {
            owner,
            haven,
            until,
        }
        .publish(&env);
        Ok(())
    }

    /// Ends the plan. The allowances then lead nowhere, and run out.
    pub fn leave(env: Env, owner: Address) -> Result<(), LifeboatError> {
        owner.require_auth();
        load(&env, &owner)?;
        let s = env.storage().persistent();
        s.remove(&Key::Boat(owner.clone()));
        s.remove(&Key::Distress(owner.clone()));
        Left { owner }.publish(&env);
        Ok(())
    }

    /// The crew says it's time to go. They can't touch the money: all they can
    /// cause is that it moves to the owner's own haven.
    pub fn distress(env: Env, owner: Address, crew: Vec<Address>) -> Result<(), LifeboatError> {
        let plan = load(&env, &owner)?;
        if plan.crew.is_empty() || crew.len() < plan.crew_needed || !distinct(&crew) {
            return Err(LifeboatError::NotEnoughCrew);
        }
        for c in crew.iter() {
            if !plan.crew.contains(&c) {
                return Err(LifeboatError::NotCrew);
            }
            c.require_auth();
        }
        env.storage()
            .persistent()
            .set(&Key::Distress(owner.clone()), &());
        extend(&env, &owner);
        Distress { owner, crew }.publish(&env);
        Ok(())
    }

    /// Carries tokens to the haven. Permissionless once there is an alarm. The
    /// caller says how much, because a `G…` account has to keep a reserve of
    /// XLM that no contract can read. `rescuer` gets the reward.
    pub fn evacuate(
        env: Env,
        owner: Address,
        loads: Vec<Load>,
        rescuer: Address,
    ) -> Result<(), LifeboatError> {
        let plan = load(&env, &owner)?;
        let reward_bps = match alarm(&env, &owner, &plan) {
            Alarm::Calm => return Err(LifeboatError::Calm),
            Alarm::CanaryTripped(_) => plan.reward_bps,
            Alarm::Distress => 0,
        };
        if loads.is_empty() || loads.len() > MAX_LOADS {
            return Err(LifeboatError::InvalidAmount);
        }
        let me = env.current_contract_address();
        for Load { token, amount } in loads.iter() {
            if amount <= 0 {
                return Err(LifeboatError::InvalidAmount);
            }
            let mut reward = amount
                .checked_mul(reward_bps.into())
                .ok_or(LifeboatError::InvalidAmount)?
                / 10_000;
            let t = TokenClient::new(&env, &token);
            // A rescuer who can't hold this token must not stop the rescue.
            if reward > 0
                && !matches!(
                    t.try_transfer_from(&me, &owner, &rescuer, &reward),
                    Ok(Ok(()))
                )
            {
                reward = 0;
            }
            t.transfer_from(&me, &owner, &plan.haven, &(amount - reward));
            Saved {
                owner: owner.clone(),
                token,
                amount: amount - reward,
                reward,
                rescuer: rescuer.clone(),
            }
            .publish(&env);
        }
        Ok(())
    }

    /// Permissionless. Keeps a plan from being archived.
    pub fn keep_alive(env: Env, owner: Address) -> Result<(), LifeboatError> {
        load(&env, &owner)?;
        extend(&env, &owner);
        Ok(())
    }

    // ---- views ------------------------------------------------------------

    pub fn boat(env: Env, owner: Address) -> Option<Boat> {
        env.storage().persistent().get(&Key::Boat(owner))
    }

    /// Whether the money may move right now, and why.
    pub fn alarm(env: Env, owner: Address) -> Result<Alarm, LifeboatError> {
        let plan = load(&env, &owner)?;
        Ok(alarm(&env, &owner, &plan))
    }
}

fn load(env: &Env, owner: &Address) -> Result<Plan, LifeboatError> {
    env.storage()
        .persistent()
        .get::<_, Boat>(&Key::Boat(owner.clone()))
        .map(|b| b.plan)
        .ok_or(LifeboatError::NotAboard)
}

fn extend(env: &Env, owner: &Address) {
    let s = env.storage().persistent();
    for key in [Key::Boat(owner.clone()), Key::Distress(owner.clone())] {
        if s.has(&key) {
            s.extend_ttl(&key, 30 * LEDGERS, 180 * LEDGERS);
        }
    }
}

/// A canary that can't be read is no alarm: here a false one costs the owner
/// something, unlike in an account that just asks for its other key.
fn is_tripped(env: &Env, canary: &Address) -> Option<bool> {
    match CanaryClient::new(env, canary).try_is_tripped() {
        Ok(Ok(t)) => Some(t),
        _ => None,
    }
}

fn alarm(env: &Env, owner: &Address, plan: &Plan) -> Alarm {
    if let Some(c) = plan
        .canaries
        .iter()
        .find(|c| is_tripped(env, c) == Some(true))
    {
        return Alarm::CanaryTripped(c);
    }
    let called = env
        .storage()
        .persistent()
        .has(&Key::Distress(owner.clone()));
    if called {
        Alarm::Distress
    } else {
        Alarm::Calm
    }
}

fn check(env: &Env, owner: &Address, p: &Plan, loads: &Vec<Load>) -> Result<(), LifeboatError> {
    let crew = p.crew.len();
    let bad = p.canaries.len() > MAX_CANARIES
        || crew > MAX_CREW
        || p.crew_needed > crew
        || (p.crew_needed == 0) != (crew == 0)
        || !distinct(&p.crew)
        || p.crew.contains(owner)
        || (p.canaries.is_empty() && crew == 0)
        || p.reward_bps > MAX_REWARD_BPS
        || loads.len() > MAX_LOADS;
    if bad {
        return Err(LifeboatError::InvalidPlan);
    }
    // Money sent to a contract that doesn't exist is stuck, and a `G…` haven
    // would fall together with this account.
    let contract = matches!(p.haven.executable(), Some(Executable::Wasm(_)));
    if !contract || p.haven == env.current_contract_address() {
        return Err(LifeboatError::BadHaven);
    }
    if p.canaries
        .iter()
        .any(|c| is_tripped(env, &c) != Some(false))
    {
        return Err(LifeboatError::CanaryNotAlive);
    }
    Ok(())
}

fn distinct(list: &Vec<Address>) -> bool {
    list.iter()
        .enumerate()
        .all(|(i, a)| list.first_index_of(&a) == Some(i as u32))
}
