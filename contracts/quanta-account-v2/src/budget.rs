//! The instant lane. Every direct outflow is charged here, whoever signs it,
//! so a stolen key of any kind takes at most what is left of today's budget.

use crate::{
    state::{self, Budget, Config},
    QuantaError, MAX_BUDGETS,
};
use quanta_shared_v2::{Cap, When};
use soroban_sdk::{Address, Env, Vec};

pub enum Charge {
    Ok { remaining: i128 },
    UnknownToken,
    OverCap,
}

pub fn open(env: &Env, cfg: &Config, caps: &Vec<Cap>) -> Result<Vec<Budget>, QuantaError> {
    if caps.len() > MAX_BUDGETS {
        return Err(QuantaError::InvalidConfig);
    }
    let mut out: Vec<Budget> = Vec::new(env);
    for c in caps.iter() {
        if c.per_day <= 0 || out.iter().any(|b| b.token == c.token) {
            return Err(QuantaError::InvalidConfig);
        }
        out.push_back(Budget {
            token: c.token,
            per_day: c.per_day,
            spent: 0,
            resets: When::after(env, cfg.day_secs),
        });
    }
    Ok(out)
}

fn roll(env: &Env, cfg: &Config, b: &mut Budget) {
    if b.resets.reached(env) {
        b.spent = 0;
        b.resets = When::after(env, cfg.day_secs);
    }
}

fn left(b: &Budget) -> i128 {
    (b.per_day - b.spent).max(0)
}

/// Charges `amount` (never negative) against the budget for `token`.
pub fn charge(
    env: &Env,
    cfg: &Config,
    list: &mut Vec<Budget>,
    token: &Address,
    amount: i128,
) -> Charge {
    if amount == 0 {
        return Charge::Ok { remaining: 0 }; // e.g. taking back an approval
    }
    let Some(i) = list.iter().position(|b| b.token == *token) else {
        return Charge::UnknownToken;
    };
    let mut b = list.get_unchecked(i as u32);
    roll(env, cfg, &mut b);
    if amount > left(&b) {
        return Charge::OverCap;
    }
    b.spent += amount;
    let remaining = left(&b);
    list.set(i as u32, b);
    Charge::Ok { remaining }
}

pub fn per_day(env: &Env, token: &Address) -> i128 {
    state::budgets(env)
        .iter()
        .find(|b| b.token == *token)
        .map_or(0, |b| b.per_day)
}

/// Sets one budget. What was already spent today stays spent. 0 removes it.
pub fn set(env: &Env, cfg: &Config, cap: &Cap) -> Result<(), QuantaError> {
    let mut list = state::budgets(env);
    let at = list.iter().position(|b| b.token == cap.token);
    match (at, cap.per_day) {
        (_, n) if n < 0 => return Err(QuantaError::InvalidConfig),
        (Some(i), 0) => {
            list.remove(i as u32);
        }
        (None, 0) => {}
        (Some(i), n) => {
            let mut b = list.get_unchecked(i as u32);
            roll(env, cfg, &mut b);
            b.per_day = n;
            list.set(i as u32, b);
        }
        (None, n) => {
            if list.len() >= MAX_BUDGETS {
                return Err(QuantaError::InvalidConfig);
            }
            list.push_back(Budget {
                token: cap.token.clone(),
                per_day: n,
                spent: 0,
                resets: When::after(env, cfg.day_secs),
            });
        }
    }
    state::set_budgets(env, &list);
    Ok(())
}

/// What a stolen key can take right now, per token.
pub fn at_risk(env: &Env, cfg: &Config) -> Vec<Cap> {
    let mut out = Vec::new(env);
    for mut b in state::budgets(env).iter() {
        roll(env, cfg, &mut b);
        out.push_back(Cap {
            per_day: left(&b),
            token: b.token,
        });
    }
    out
}
