//! What a request does, in words, and which dangers it holds. This is written
//! from the specification, not copied from the account: the two have to come to
//! the same result on their own. If this one overlooks something, the account
//! refuses the signature.

use crate::{
    chain::{Account, Token},
    text::{self, hex, lookalike, plain},
    value::{Address, Call, Entry, Val},
};
use std::collections::BTreeMap;

pub mod flag {
    pub const NEW_PAYEE: u32 = 1;
    pub const LARGE: u32 = 2;
    pub const APPROVE: u32 = 4;
    pub const CALLS: u32 = 8;
    pub const SETTINGS: u32 = 16;
    pub const CODE: u32 = 32;
    pub const ALL: u32 = 63;
}

pub const FLAGS: [(u32, &str, &str); 6] = [
    (
        flag::NEW_PAYEE,
        "NEW DESTINATION",
        "this account has never paid this address",
    ),
    (
        flag::LARGE,
        "THROUGH THE QUEUE",
        "more than a day's budget, or a first payment",
    ),
    (
        flag::APPROVE,
        "ALLOWANCE",
        "someone else may take money later, without asking again",
    ),
    (
        flag::CALLS,
        "OTHER CONTRACTS",
        "another program acts in this account's name",
    ),
    (
        flag::SETTINGS,
        "CONTROL",
        "this changes who controls the account, or how",
    ),
    (
        flag::CODE,
        "PROGRAM",
        "this changes the program that the account runs",
    ),
];

#[derive(Debug, Default)]
pub struct Report {
    pub lines: Vec<String>,
    pub flags: u32,
    /// What a person has to read to the end: they type its last characters.
    pub check: Vec<(String, String)>,
    pub warnings: Vec<String>,
}

/// What the words need from the chain.
pub struct Facts<'a> {
    pub account: &'a Account,
    /// Addresses the account has paid before.
    pub paid: &'a dyn Fn(&Address) -> bool,
    pub tokens: &'a BTreeMap<Address, Token>,
    /// More addresses this person knows, with names. Never from the request.
    pub book: &'a [(Address, String)],
}

impl Facts<'_> {
    fn trusted(&self, a: &Address) -> bool {
        a.number().is_none()
            && (self.account.trusted.contains(a) || self.account.haven.as_ref() == Some(a))
    }
    fn knows(&self, a: &Address) -> bool {
        self.trusted(a) || (self.paid)(a)
    }
    fn money(&self, token: &Address, n: i128) -> String {
        match self.tokens.get(token) {
            Some(t) => format!("{} {}", text::amount(n, t.decimals), t.name),
            None => format!("{n} units of the unknown token {token}"),
        }
    }
    fn who(&self, a: &Address) -> String {
        let name = if self.account.haven.as_ref() == Some(a) {
            " (this account's haven)"
        } else if self.account.trusted.contains(a) {
            " (trusted by this account)"
        } else if a.number().is_none() && (self.paid)(a) {
            " (paid before)"
        } else {
            ""
        };
        match self.book.iter().find(|(b, _)| b == a) {
            Some((_, n)) => format!("{a} \"{n}\"{name}"),
            None => format!("{a}{name}"),
        }
    }
}

/// Every address a request mentions, so that the chain can be asked about it.
pub fn addresses(e: &Entry) -> Vec<Address> {
    fn walk(v: &Val, out: &mut Vec<Address>) {
        match v {
            Val::Address(a) if !out.contains(a) => out.push(a.clone()),
            Val::Vec(l) => l.iter().for_each(|v| walk(v, out)),
            Val::Map(m) => m.iter().for_each(|(k, v)| {
                walk(k, out);
                walk(v, out);
            }),
            _ => {}
        }
    }
    let mut out = vec![];
    for n in e.root.all() {
        if let Some(c) = &n.call {
            walk(&Val::Address(c.contract.clone()), &mut out);
            c.args.iter().for_each(|v| walk(v, &mut out));
            // `queue_transfer_id` names the account and the number apart.
            if let ("queue_transfer_id", [_, _, Val::Address(to), Val::U64(n), _]) =
                (c.func.as_str(), c.args.as_slice())
            {
                out.extend(numbered(to, *n));
            }
        }
    }
    out
}

fn numbered(to: &Address, n: u64) -> Option<Address> {
    match to {
        Address::Account(k) => Some(Address::MuxedAccount(*k, n)),
        Address::Contract(k) => Some(Address::MuxedContract(*k, n)),
        _ => None,
    }
}

pub fn explain(e: &Entry, f: &Facts) -> Report {
    let mut r = Report::default();
    for n in e.root.all() {
        match &n.call {
            None => {
                r.flags |= flag::CALLS;
                r.say("DEPLOY a new contract in this account's name");
                r.ask("the account", &e.account);
            }
            Some(c) if c.contract == e.account => r.own(c, f),
            Some(c) => r.other(c, &e.account, f),
        }
    }
    r.look(e, f);
    r
}

impl Report {
    fn say(&mut self, s: impl Into<String>) {
        self.lines.push(s.into());
    }
    fn ask(&mut self, what: &str, a: &impl ToString) {
        let item = (what.to_string(), a.to_string());
        if !self.check.contains(&item) {
            self.check.push(item);
        }
    }
    fn pays(&mut self, to: &Address, f: &Facts) {
        if !f.knows(to) {
            self.flags |= flag::NEW_PAYEE;
            self.ask("the address that gets the money", to);
        }
    }
    fn unreadable(&mut self, c: &Call) {
        self.flags |= flag::ALL;
        self.warnings.push(format!(
            "The arguments of {} don't have the form they should have",
            c.func
        ));
        self.say(format!("{} {}", c.func, args(&c.args)));
        self.ask("the contract", &c.contract);
    }

    /// Calls to anything but the account itself.
    fn other(&mut self, c: &Call, me: &Address, f: &Facts) {
        let t = &c.contract;
        match (c.func.as_str(), c.args.as_slice()) {
            ("transfer", [Val::Address(from), Val::Address(to), Val::I128(n)])
                if from == me && *n >= 0 =>
            {
                self.say(format!("PAY {} to {}", f.money(t, *n), f.who(to)));
                self.pays(to, f);
            }
            ("approve", [Val::Address(from), Val::Address(to), Val::I128(n), Val::U32(until)])
                if from == me && *n >= 0 =>
            {
                self.flags |= flag::APPROVE;
                self.say(format!(
                    "ALLOW {} to take up to {} until ledger {until}",
                    f.who(to),
                    f.money(t, *n)
                ));
                self.ask("the address that may take money", to);
            }
            ("burn", [Val::Address(from), Val::I128(n)]) if from == me => {
                self.flags |= flag::CALLS;
                self.say(format!("DESTROY {}", f.money(t, *n)));
                self.ask("the token", t);
            }
            (name, list) => {
                self.flags |= flag::CALLS;
                if name == "approve" {
                    self.flags |= flag::APPROVE;
                }
                // Our money, in a form that can't be read.
                if name == "transfer" && list.first().and_then(|v| v.address()) == Some(me) {
                    self.flags |= flag::NEW_PAYEE;
                }
                self.say(format!("CALL {name}{} on {}", args(list), f.who(t)));
                self.warnings.push(format!(
                    "Nobody can tell from here what {name} does. Nothing limits it."
                ));
                self.ask("the contract", t);
            }
        }
    }

    /// Calls to the account's own functions.
    fn own(&mut self, c: &Call, f: &Facts) {
        match (c.func.as_str(), c.args.as_slice()) {
            ("queue_transfer", [_, Val::Address(token), Val::Address(to), Val::I128(n)]) => {
                self.flags |= flag::LARGE;
                self.say(format!(
                    "QUEUE A PAYMENT of {} to {}",
                    f.money(token, *n),
                    f.who(to)
                ));
                self.pays(to, f);
            }
            (
                "queue_transfer_id",
                [_, Val::Address(token), Val::Address(to), Val::U64(id), Val::I128(n)],
            ) => {
                self.flags |= flag::LARGE | flag::NEW_PAYEE;
                let Some(full) = numbered(to, *id) else {
                    return self.unreadable(c);
                };
                self.say(format!(
                    "QUEUE A PAYMENT of {} to {} (customer {id} of {to})",
                    f.money(token, *n),
                    f.who(&full)
                ));
                self.ask("the address that gets the money", &full);
            }
            (
                "queue_approve",
                [_, Val::Address(token), Val::Address(to), Val::I128(n), Val::U32(until)],
            ) => {
                self.flags |= flag::LARGE | flag::APPROVE;
                self.say(format!(
                    "QUEUE AN ALLOWANCE: {} may take up to {} until ledger {until}",
                    f.who(to),
                    f.money(token, *n)
                ));
                self.ask("the address that may take money", to);
            }
            ("confirm", [_, Val::U64(id)]) => {
                self.flags |= flag::LARGE | flag::NEW_PAYEE;
                self.agree(*id, f);
            }
            (name @ ("execute" | "queue_execute"), [Val::Vec(calls), Val::Vec(bounds)]) => {
                self.flags |= flag::CALLS;
                if name == "queue_execute" {
                    self.flags |= flag::LARGE | flag::NEW_PAYEE;
                }
                let when = match name {
                    "execute" => "NOW",
                    _ => "LATER, after a public delay",
                };
                self.say(format!("USE OTHER CONTRACTS {when}. The account checks:"));
                if !self.plan(calls, bounds, f) {
                    self.unreadable(c);
                }
            }
            ("propose", [_, change]) => self.change(change, f, c),
            ("propose_key", [_, key, ..]) => {
                self.flags |= flag::SETTINGS;
                let hash = key.get("pk_hash").and_then(|k| k.bytes());
                let hash = hash.map(hex).unwrap_or_default();
                self.say(format!(
                    "CHANGE THE OWNER'S KEY to the one with hash {hash}"
                ));
                self.ask("the hash of the new key", &hash);
            }
            (
                name @ ("cancel" | "stop" | "freeze" | "unfreeze" | "bump_epoch" | "sweep_to_haven"
                | "pin" | "revoke_session" | "revoke_mandate" | "recovery_veto"),
                list,
            ) => self.say(format!("PROTECT: {name}{}", args(list))),
            ("breakglass_rotate", list) => {
                self.flags |= flag::SETTINGS;
                self.say(format!(
                    "BREAK GLASS: new keys for everything {}",
                    args(list)
                ));
                self.ask("the account", &c.contract);
            }
            (
                "queue_transfer" | "queue_transfer_id" | "queue_approve" | "confirm" | "execute"
                | "queue_execute" | "propose" | "propose_key",
                _,
            ) => self.unreadable(c),
            (name, list) => {
                self.flags |= flag::SETTINGS;
                self.say(format!("CHANGE THIS ACCOUNT: {name}{}", args(list)));
                self.ask("the account", &c.contract);
            }
        }
    }

    /// The second yes for something that waits in the queue. What it is comes
    /// from the chain, not from whoever asks.
    fn agree(&mut self, id: u64, f: &Facts) {
        let id_is = |v: &&Val| v.get("id").and_then(|v| v.u64()) == Some(id);
        let Some(item) = f.account.queue.iter().find(id_is) else {
            self.warnings
                .push(format!("Payment {id} isn't in the queue of this account"));
            return;
        };
        let who = |k: &str| item.get(k).and_then(|v| v.address());
        let kind = item.get("kind").and_then(|k| k.variant());
        let n = item.get("amount").and_then(|v| v.i128());
        let (Some(token), Some(to), Some(n), Some(kind)) = (who("token"), who("to"), n, kind)
        else {
            self.warnings.push(format!("Payment {id} can't be read"));
            return;
        };
        let to = match kind {
            ("TransferId", [Val::U64(n)]) => numbered(to, *n).unwrap_or(to.clone()),
            _ => to.clone(),
        };
        match kind.0 {
            "Execute" => {
                self.say(format!("AGREE to number {id}, which is waiting:"));
                let p = f.account.plans.get(&id);
                let part = |k: &str| p.and_then(|p| p.get(k)).and_then(|v| v.vec());
                let read = match (part("calls"), part("bounds")) {
                    (Some(calls), Some(bounds)) => self.plan(calls, bounds, f),
                    _ => false,
                };
                if !read {
                    self.warnings
                        .push(format!("What number {id} does can't be read"));
                }
            }
            "Approve" => {
                self.flags |= flag::APPROVE;
                self.say(format!(
                    "AGREE to allowance {id}, which is waiting: {} may take {}",
                    f.who(&to),
                    f.money(token, n)
                ));
                self.ask("the address that may take money", &to);
            }
            _ => {
                self.say(format!(
                    "AGREE to payment {id}, which is waiting: {} to {}",
                    f.money(token, n),
                    f.who(&to)
                ));
                self.ask("the address that gets the money", &to);
            }
        }
    }

    /// `false` if a part of it has an unexpected form.
    fn plan(&mut self, calls: &[Val], bounds: &[Val], f: &Facts) -> bool {
        let limits: Option<Vec<_>> = bounds
            .iter()
            .map(|b| Some((b.get("asset")?.address()?, b.get("min_change")?.i128()?)))
            .collect();
        let Some(limits) = limits else {
            return false;
        };
        for (asset, n) in limits {
            self.say(match n {
                1.. => format!("   at least {} must arrive", f.money(asset, n)),
                0 => format!("   no {} may leave", f.asset(asset)),
                _ => format!(
                    "   at most {} may leave",
                    f.money(asset, n.saturating_neg())
                ),
            });
        }
        self.say("   nothing may leave of any other token that has a budget");
        // The contracts it hands money to are what there is to compare.
        for call in calls {
            if let Some(to) = call.get("contract").and_then(|v| v.address()) {
                self.ask("the contract", to);
            }
        }
        calls.iter().all(|call| self.step(call, f, 1))
    }

    /// One call of a plan, and what may happen in the account's name below it.
    fn step(&mut self, v: &Val, f: &Facts, depth: usize) -> bool {
        let (Some(to), Some(func), Some(list), Some(grants)) = (
            v.get("contract").and_then(|v| v.address()),
            v.get("func").and_then(|v| v.symbol()),
            v.get("args").and_then(|v| v.vec()),
            v.get("grants").and_then(|v| v.vec()),
        ) else {
            return false;
        };
        let pad = "   ".repeat(depth);
        let word = if depth == 1 { "call" } else { "which may call" };
        self.say(match (func, list) {
            ("transfer", [_, Val::Address(payee), Val::I128(n)]) => {
                format!(
                    "{pad}which may move {} to {}",
                    f.money(to, *n),
                    f.who(payee)
                )
            }
            _ => format!("{pad}{word} {func}{} on {}", args(list), f.who(to)),
        });
        if !f.knows(to) && !f.tokens.contains_key(to) {
            self.ask("the contract", to);
        }
        if let ("transfer", [_, Val::Address(payee), _]) = (func, list) {
            if !f.knows(payee) {
                self.ask("the address that gets the money", payee);
            }
        }
        grants.iter().all(|g| self.step(g, f, depth + 1))
    }

    fn change(&mut self, v: &Val, f: &Facts, c: &Call) {
        self.flags |= flag::SETTINGS;
        let Some((tag, rest)) = v.variant() else {
            return self.unreadable(c);
        };
        let subject = rest.first();
        let text = match (tag, subject) {
            ("Trust", Some(Val::Address(a))) => {
                self.ask("the address to be trusted", a);
                format!(
                    "TRUST {}: payments there wait only a quarter of a day",
                    f.who(a)
                )
            }
            ("Untrust", Some(Val::Address(a))) => format!("PROTECT: stop trusting {}", f.who(a)),
            ("Haven", Some(Val::Address(a))) => {
                self.ask("the new haven", a);
                format!("MOVE THE HAVEN, where rescued money goes, to {}", f.who(a))
            }
            ("Follow" | "UnpinTo" | "ReleasePolicy", Some(x)) => {
                self.flags |= flag::CODE;
                let what = match x.bytes() {
                    Some(b) => hex(b),
                    None => c.contract.to_string(),
                };
                self.ask("what this is about", &what);
                format!("CHANGE THE PROGRAM or who may: {tag} {}", show(x))
            }
            ("Shield", Some(x)) => {
                self.ask("the account", &c.contract);
                format!("CHANGE THE SHIELD to {}", show(x))
            }
            ("Mandate", Some(x)) => match self.agent(x, f) {
                Some(text) => text,
                None => return self.unreadable(c),
            },
            (tag, x) => {
                self.ask("the account", &c.contract);
                format!("CHANGE {tag} to {}", x.map(show).unwrap_or_default())
            }
        };
        self.say(text);
    }

    /// A key for an agent, or a trap that looks like one.
    fn agent(&mut self, m: &Val, f: &Facts) -> Option<String> {
        let key = hex(m.get("key_hash")?.bytes()?);
        let payees = m.get("payees")?.vec()?;
        let calls = m.get("calls")?.vec()?;
        let days = m.get("ttl_secs")?.u64()? / 86_400;
        let whom = match payees {
            [] => "ANYONE".to_string(),
            l => l.iter().map(show).collect::<Vec<_>>().join(", "),
        };
        let mut text = format!("GIVE A KEY to an agent for {days} days. It may pay {whom}:");
        for l in m.get("limits")?.vec()? {
            let token = l.get("token")?.address()?;
            text += &format!(
                "\n     {} at a time, {} a day",
                f.money(token, l.get("each")?.i128()?),
                f.money(token, l.get("per_day")?.i128()?)
            );
        }
        for c in calls {
            text += &format!(
                "\n     and call {} on {}",
                c.get("func")?.symbol()?,
                c.get("contract")?.address()?
            );
        }
        self.ask("the hash of the agent's key", &key);
        Some(text)
    }

    /// Addresses that only look like known ones. Nobody pays a lookalike by
    /// accident: somebody made it, and put it where it would be copied from.
    fn look(&mut self, e: &Entry, f: &Facts) {
        let known = f.account.trusted.iter().chain(&f.account.haven);
        let known: Vec<String> = known
            .chain(f.book.iter().map(|(a, _)| a))
            .chain([&e.account])
            .map(|a| a.to_string())
            .collect();
        for a in addresses(e).iter().filter(|a| !f.trusted(a)) {
            let a = a.base().to_string();
            for k in known.iter().filter(|k| lookalike(&a, k)) {
                self.warnings.push(format!(
                    "{a} is made to look like {k}. It is another address"
                ));
            }
        }
    }
}

impl Facts<'_> {
    fn asset(&self, t: &Address) -> String {
        match self.tokens.get(t) {
            Some(t) => t.name.clone(),
            None => format!("unknown token {t}"),
        }
    }
}

fn args(list: &[Val]) -> String {
    let l: Vec<String> = list.iter().map(show).collect();
    format!("({})", l.join(", "))
}

pub fn show(v: &Val) -> String {
    match v {
        Val::Void => "nothing".into(),
        Val::Bool(b) => if *b { "yes" } else { "no" }.into(),
        Val::U32(n) => n.to_string(),
        Val::I32(n) => n.to_string(),
        Val::U64(n) | Val::Timepoint(n) | Val::Duration(n) => n.to_string(),
        Val::I64(n) => n.to_string(),
        Val::U128(n) => n.to_string(),
        Val::I128(n) => n.to_string(),
        Val::U256(b) | Val::I256(b) => hex(b),
        // A public key or a signature. Its hash is what counts elsewhere.
        Val::Bytes(b) if b.len() > 64 => format!("{} bytes", b.len()),
        Val::Bytes(b) => hex(b),
        Val::String(b) => format!("\"{}\"", plain(b)),
        Val::Symbol(s) => s.clone(),
        Val::Address(a) => a.to_string(),
        Val::Vec(l) => format!("[{}]", l.iter().map(show).collect::<Vec<_>>().join(", ")),
        Val::Map(m) => {
            let l: Vec<String> = m
                .iter()
                .map(|(k, v)| format!("{}: {}", show(k), show(v)))
                .collect();
            format!("{{{}}}", l.join(", "))
        }
    }
}
