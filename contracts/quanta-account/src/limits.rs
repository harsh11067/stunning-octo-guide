//! Per-token spending caps over fixed windows.

use crate::{
    lockdown::{self, Lockdown},
    state::{self, Config, SessionKey},
    QuantaError, MAX_LIMITS,
};
use quanta_shared::{Phase, SpendLimit};
use soroban_sdk::{contracttype, Address, Env, Vec};

#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Allowance {
    pub token: Address,
    pub per_period: i128,
    pub period_ledgers: u32,
    pub spent: i128,
    pub window_start: u32,
}

/// Exposure of one token to an Ed25519 forger.
#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct TokenRisk {
    pub token: Address,
    /// Spendable right now, in the current windows.
    pub now: i128,
    /// Spendable in total if nobody reacts until the sunset or the sessions'
    /// expiry. `None`: unbounded, because no sunset is set.
    pub until_cutoff: Option<i128>,
}

impl Allowance {
    fn roll(&mut self, now: u32) {
        let elapsed = now.saturating_sub(self.window_start) / self.period_ledgers;
        if elapsed > 0 {
            self.window_start += elapsed * self.period_ledgers;
            self.spent = 0;
        }
    }

    fn remaining(&self) -> i128 {
        self.per_period - self.spent
    }

    /// Total spendable from `now` until `end`, exclusive.
    fn until(&self, end: u32) -> i128 {
        let windows = (end - 1).saturating_sub(self.window_start) / self.period_ledgers;
        self.per_period
            .saturating_mul(windows as i128)
            .saturating_add(self.remaining())
    }
}

/// Validates limits and opens their first window.
pub fn open(limits: &Vec<SpendLimit>, now: u32) -> Result<Vec<Allowance>, QuantaError> {
    if limits.len() > MAX_LIMITS {
        return Err(QuantaError::InvalidConfig);
    }
    let mut out: Vec<Allowance> = Vec::new(limits.env());
    for l in limits.iter() {
        if l.per_period <= 0 || l.period_ledgers == 0 || out.iter().any(|a| a.token == l.token) {
            return Err(QuantaError::InvalidConfig);
        }
        out.push_back(Allowance {
            token: l.token,
            per_period: l.per_period,
            period_ledgers: l.period_ledgers,
            spent: 0,
            window_start: now,
        });
    }
    Ok(out)
}

pub enum Charge {
    Ok { remaining: i128 },
    UnknownToken,
    OverCap,
}

/// Charges `amount` (never negative) against the cap for `token`.
pub fn charge(list: &mut Vec<Allowance>, token: &Address, amount: i128, now: u32) -> Charge {
    for i in 0..list.len() {
        let mut a = list.get_unchecked(i);
        if a.token != *token {
            continue;
        }
        a.roll(now);
        if amount > a.remaining() {
            return Charge::OverCap;
        }
        a.spent += amount;
        let remaining = a.remaining();
        list.set(i, a);
        return Charge::Ok { remaining };
    }
    Charge::UnknownToken
}

fn add(out: &mut Vec<TokenRisk>, token: Address, now: i128, until: Option<i128>) {
    for i in 0..out.len() {
        let mut r = out.get_unchecked(i);
        if r.token == token {
            r.now = r.now.saturating_add(now);
            r.until_cutoff = match (r.until_cutoff, until) {
                (Some(a), Some(b)) => Some(a.saturating_add(b)),
                _ => None,
            };
            out.set(i, r);
            return;
        }
    }
    out.push_back(TokenRisk {
        token,
        now,
        until_cutoff: until,
    });
}

pub fn at_risk(env: &Env, cfg: &Config) -> Vec<TokenRisk> {
    let mut out = Vec::new(env);
    let now = env.ledger().sequence();
    if lockdown::effective(env, cfg) != Lockdown::None || cfg.phase == Phase::PostQuantum {
        return out;
    }
    if cfg.phase == Phase::Armed {
        for mut a in cfg.allowances.iter() {
            a.roll(now);
            let until = cfg.classical_sunset.map(|end| a.until(end));
            add(&mut out, a.token.clone(), a.remaining(), until);
        }
    }
    for id in state::live_sessions(env).iter() {
        let Some(s) = state::session(env, id) else {
            continue;
        };
        if s.expires_at <= now || !matches!(s.key, SessionKey::Ed25519(_)) {
            continue;
        }
        let end = cfg
            .classical_sunset
            .map_or(s.expires_at, |l| l.min(s.expires_at));
        for mut a in s.limits.iter() {
            a.roll(now);
            add(&mut out, a.token.clone(), a.remaining(), Some(a.until(end)));
        }
    }
    out
}
