//! Signing outcomes instead of calls.
//!
//! A wallet shows a prediction of what a transaction will do and then asks for
//! a signature on the transaction. Attackers live in that gap: a contract can
//! tell a simulation from the real thing, a server can lie about what it
//! simulated. Here the owner signs what may leave and what must arrive, and the
//! account compares its real balances before and after. If they don't fit,
//! nothing has happened.
//!
//! Three rules of Soroban make that sound: a contract can move this account's
//! tokens only with an authorization for that very transfer; it can't call back
//! into this account; and a failed call undoes everything.

use crate::{
    budget::{self, Charge},
    events, freeze, queue, shield,
    state::{self, Bound, Config, Grant, Plan, QueueKind, Queued},
    QuantaError, MAX_BUDGETS, MAX_QUEUE,
};
use quanta_shared_v2::{Tier, When};
use soroban_sdk::{
    auth::{ContractContext, InvokerContractAuthEntry, SubContractInvocation},
    symbol_short,
    token::TokenClient,
    Address, Env, Symbol, TryFromVal, Val, Vec,
};

pub const MAX_CALLS: u32 = 8;
pub const MAX_BOUNDS: u32 = 8;
/// Grants of one plan, all levels together.
const MAX_GRANTS: u32 = 16;

/// Runs a plan now. What leaves counts against the instant budget.
pub fn now(env: &Env, cfg: &Config, plan: &Plan) -> Result<Vec<Bound>, QuantaError> {
    freeze::ensure_open(env, cfg)?;
    let touched = check(env, plan)?;
    if shield::known_only(env) && touched.iter().any(|a| !shield::knows(env, cfg, &a)) {
        return Err(QuantaError::NewDestination);
    }
    let changes = run(env, plan)?;
    // Loaded only now: a payment signed for separately may have happened since.
    let mut list = state::budgets(env);
    for c in changes.iter().filter(|c| c.min_change < 0) {
        let out = c.min_change.saturating_neg();
        match budget::charge(env, cfg, &mut list, &c.asset, out) {
            Charge::Ok { .. } => {}
            _ => return Err(QuantaError::UseQueue),
        }
    }
    state::set_budgets(env, &list);
    shield::watch(env, cfg, &list, 1);
    Ok(changes)
}

/// Files a plan in the queue: for more than the instant budget, or for the
/// first contact with a contract.
pub fn file(env: &Env, cfg: &mut Config, plan: Plan) -> Result<u64, QuantaError> {
    freeze::ensure_open(env, cfg)?;
    let touched = check(env, &plan)?;
    if state::probation(env).is_some() {
        return Err(QuantaError::OnProbation);
    }
    let mut q = state::queue(env);
    if q.len() >= MAX_QUEUE {
        return Err(QuantaError::QueueFull);
    }
    // One unknown address makes the whole plan unknown.
    let first = plan.calls.get_unchecked(0).contract;
    let judged = touched
        .iter()
        .find(|a| !shield::knows(env, cfg, a))
        .or_else(|| touched.iter().find(|a| !shield::trusted(cfg, a)))
        .unwrap_or(first.clone());
    let mut secs = queue::least_delay(env, cfg, &judged);
    let (mut token, mut amount) = (first.clone(), 0);
    for b in plan.bounds.iter().filter(|b| b.min_change < 0) {
        let out = b.min_change.saturating_neg();
        let waiting = queue::waiting(env, &q, &b.asset).saturating_add(out);
        secs = secs.max(queue::delay(env, cfg, &b.asset, &judged, waiting));
        if out > amount {
            (token, amount) = (b.asset, out);
        }
    }
    let item = Queued {
        id: cfg.take_id(),
        token,
        to: first,
        amount,
        kind: QueueKind::Execute,
        tier: Tier::Owner,
        confirmed: false,
        ready: When::after(env, secs),
        expires: When::after(env, secs + cfg.days(queue::OPEN_DAYS)),
    };
    state::set_plan(env, item.id, &plan);
    let id = item.id;
    queue::announce(env, &item);
    q.push_back(item);
    state::set_queue(env, &q);
    Ok(id)
}

/// Makes the calls and holds the account to its bounds.
pub fn run(env: &Env, plan: &Plan) -> Result<Vec<Bound>, QuantaError> {
    let me = env.current_contract_address();
    let mut before = Vec::new(env);
    for asset in assets(env, &plan.bounds).iter() {
        let min_change = TokenClient::new(env, &asset).balance(&me);
        before.push_back(Bound { asset, min_change });
    }
    for c in plan.calls.iter() {
        if !c.grants.is_empty() {
            env.authorize_as_current_contract(entries(env, &c.grants));
        }
        env.invoke_contract::<Val>(&c.contract, &c.func, c.args);
    }
    let mut changes = Vec::new(env);
    for b in before.iter() {
        let now = TokenClient::new(env, &b.asset).balance(&me);
        // Both are balances of ours. A token that lies about them can only
        // cheat about itself.
        let change = now.saturating_sub(b.min_change);
        let least = plan
            .bounds
            .iter()
            .find(|x| x.asset == b.asset)
            .map_or(0, |x| x.min_change);
        if change < least {
            return Err(QuantaError::EffectBound);
        }
        if change != 0 {
            changes.push_back(Bound {
                asset: b.asset,
                min_change: change,
            });
        }
    }
    events::Executed {
        changes: changes.clone(),
    }
    .publish(env);
    Ok(changes)
}

/// Everything that is weighed: what the plan names, and every token with a
/// budget, which may not shrink unless the plan says so.
fn assets(env: &Env, bounds: &Vec<Bound>) -> Vec<Address> {
    let mut out = Vec::new(env);
    bounds.iter().for_each(|b| out.push_back(b.asset));
    for b in state::budgets(env).iter() {
        if !out.contains(&b.token) {
            out.push_back(b.token);
        }
    }
    out
}

/// Refuses plans that could take something no balance shows. Returns every
/// address the plan deals with.
pub fn check(env: &Env, plan: &Plan) -> Result<Vec<Address>, QuantaError> {
    let n = plan.calls.len();
    if n == 0 || n > MAX_CALLS || plan.bounds.len() > MAX_BOUNDS {
        return Err(QuantaError::InvalidConfig);
    }
    let weighed = assets(env, &plan.bounds);
    if weighed.len() > MAX_BOUNDS + MAX_BUDGETS || twice(&plan.bounds) {
        return Err(QuantaError::InvalidConfig);
    }
    let me = env.current_contract_address();
    let mut touched = Vec::new(env);
    let mut left = MAX_GRANTS;
    for c in plan.calls.iter() {
        // As the direct caller this account needs no further authorization, so
        // moving money this way would leave no trace in the grants.
        if c.contract == me || gives_away(env, &c.func) || moves(&c.func) {
            return Err(QuantaError::CallDenied);
        }
        note(&mut touched, c.contract);
        grants(env, &me, &c.grants, &weighed, &mut touched, &mut left)?;
    }
    Ok(touched)
}

fn grants(
    env: &Env,
    me: &Address,
    list: &Vec<Grant>,
    weighed: &Vec<Address>,
    touched: &mut Vec<Address>,
    left: &mut u32,
) -> Result<(), QuantaError> {
    for g in list.iter() {
        *left = left.checked_sub(1).ok_or(QuantaError::InvalidConfig)?;
        if g.contract == *me || gives_away(env, &g.func) {
            return Err(QuantaError::CallDenied);
        }
        if moves(&g.func) {
            let who = |i| {
                let v: Option<Val> = g.args.get(i);
                v.and_then(|v| Address::try_from_val(env, &v).ok())
            };
            // Only our own money, and only money that is weighed afterwards.
            if who(0).as_ref() != Some(me) || !weighed.contains(&g.contract) {
                return Err(QuantaError::CallDenied);
            }
            if g.func == symbol_short!("transfer") {
                note(touched, who(1).ok_or(QuantaError::CallDenied)?);
            }
        } else {
            note(touched, g.contract);
        }
        grants(env, me, &g.grants, weighed, touched, left)?;
    }
    Ok(())
}

fn note(list: &mut Vec<Address>, a: Address) {
    if !list.contains(&a) {
        list.push_back(a);
    }
}

fn twice(bounds: &Vec<Bound>) -> bool {
    bounds
        .iter()
        .enumerate()
        .any(|(i, b)| bounds.iter().take(i).any(|o| o.asset == b.asset))
}

fn moves(f: &Symbol) -> bool {
    *f == symbol_short!("transfer") || *f == symbol_short!("burn")
}

/// Rights over money or over a token. They outlast the call, and no balance
/// shows them.
fn gives_away(env: &Env, f: &Symbol) -> bool {
    *f == symbol_short!("approve")
        || *f == symbol_short!("set_admin")
        || *f == Symbol::new(env, "increase_allowance")
}

fn entries(env: &Env, list: &Vec<Grant>) -> Vec<InvokerContractAuthEntry> {
    let mut out = Vec::new(env);
    for g in list.iter() {
        out.push_back(InvokerContractAuthEntry::Contract(SubContractInvocation {
            sub_invocations: entries(env, &g.grants),
            context: ContractContext {
                contract: g.contract,
                fn_name: g.func,
                args: g.args,
            },
        }));
    }
    out
}
