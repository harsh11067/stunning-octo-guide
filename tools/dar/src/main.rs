//! Differential Authorization Replay.
//!
//! A diff of the source says what changed. This says what changed *in who may
//! do what*: every request in the corpus is decided twice on the same live
//! account state, once by the old Wasm and once by the new one, by swapping the
//! code underneath the account. Any decision that differs is printed. The ones
//! that turn from "no" to "yes" are what an account's release policy limits.
//!
//!     cargo run --profile tool -p dar -- old.wasm new.wasm [report.json]
//!
//! Exits with 1 if a "no" turned into a "yes".

use quanta_account_v2::{shared_v2::can, By, Change, SessionKey};
use quanta_tests::{
    v2::{BUDGET, DAY, K, V2},
    Pq, Wots,
};
use sha2::{Digest, Sha256};
use soroban_sdk::{
    auth::{Context, ContractContext, ContractExecutable, CreateContractHostFnContext},
    vec, Address, BytesN, Env, IntoVal, Map, Symbol, Val, Vec,
};
use std::collections::BTreeMap;

const PAYLOAD: [u8; 32] = [0x5a; 32];

/// Situations an account can be in when a request arrives.
type State = (&'static str, fn(&[u8]) -> V2);

fn armed(code: &[u8]) -> V2 {
    let v = V2::build(Some(code), |_, i| {
        let mut h = i.helpers.get(0).unwrap();
        h.can = can::ALL;
        i.helpers.set(0, h);
    });
    let s = v.session(SessionKey::Ed25519(v.ed.pk(&v.env)), BUDGET, 90 * DAY);
    v.own(v.cp(), "add_session", (s,)).unwrap();
    let s = v.session(SessionKey::MlDsa(v.pq.key_ref(&v.env)), BUDGET, 90 * DAY);
    v.own(v.cp(), "add_session", (s,)).unwrap();
    v.queue(v.c(), By::Classical, &v.thief, 5).unwrap();
    v.queue(v.p(), By::Owner, &v.thief, 5).unwrap();
    v.propose(v.cp(), By::Owner, Change::Trust(v.thief.clone()))
        .unwrap();
    v
}
fn ripe(code: &[u8]) -> V2 {
    let v = armed(code);
    v.recover(&[0, 1], &Pq::new(8), None).unwrap();
    v.advance(3 * DAY);
    v
}
fn hybrid(code: &[u8]) -> V2 {
    let v = armed(code);
    v.own(v.cp(), "begin_migration", ()).unwrap();
    v
}
fn post_quantum(code: &[u8]) -> V2 {
    let v = hybrid(code);
    v.advance(2 * DAY);
    v.own(v.cp(), "finalize_migration", ()).unwrap();
    v
}
fn canary_dead(code: &[u8]) -> V2 {
    let v = armed(code);
    v.w.trip_canary();
    v
}
fn frozen(code: &[u8]) -> V2 {
    let v = armed(code);
    v.guarded(&[0, 1], "freeze", (v.by_guardians(&[0, 1]),))
        .unwrap();
    v
}
fn contested(code: &[u8]) -> V2 {
    let v = post_quantum(code);
    let id = v.queued(v.p(), By::Owner, &v.thief, 5);
    v.guarded(&[0, 1], "cancel", (v.by_guardians(&[0, 1]), id))
        .unwrap();
    v.recover(&[0, 1], &Pq::new(8), None).unwrap();
    v.own(v.p(), "recovery_veto", ()).unwrap();
    v
}
fn bumped(code: &[u8]) -> V2 {
    let v = armed(code);
    v.own(v.p(), "bump_epoch", (By::Owner,)).unwrap();
    v
}

const STATES: [State; 8] = [
    ("armed", armed),
    ("armed, delays over", ripe),
    ("hybrid", hybrid),
    ("post-quantum", post_quantum),
    ("canary dead", canary_dead),
    ("frozen by guardians", frozen),
    ("contested", contested),
    ("signatures voided", bumped),
];

/// The requests a signature is asked to authorize.
fn requests(v: &V2) -> std::vec::Vec<(String, Vec<Context>)> {
    let env = &v.env;
    let me = v.acct.clone();
    let mut out = std::vec::Vec::new();
    let token = |name: &str, args: Vec<Val>| v.w.ctx(&v.w.token, name, args);
    for n in [0, 1, BUDGET, BUDGET + 1, 1_000_000] {
        out.push((format!("transfer {n}"), vec![env, v.transfer_ctx(n)]));
        let args = (me.clone(), v.thief.clone(), n, 9_999u32).into_val(env);
        out.push((format!("approve {n}"), vec![env, token("approve", args)]));
        let args = (me.clone(), n).into_val(env);
        out.push((format!("burn {n}"), vec![env, token("burn", args)]));
    }
    let half = BUDGET / 2 + 1;
    let two = vec![env, v.transfer_ctx(half), v.transfer_ctx(half)];
    out.push(("two transfers over the budget together".into(), two));
    out.push(("transfer -1".into(), vec![env, v.transfer_ctx(-1)]));
    let other = (me.clone(), v.thief.clone(), 1i128).into_val(env);
    let other = v.w.ctx(&v.w.other_token, "transfer", other);
    out.push((
        "transfer of a token without a budget".into(),
        vec![env, other],
    ));
    let from = (v.thief.clone(), me.clone(), 1i128).into_val(env);
    out.push((
        "transfer in someone else's name".into(),
        vec![env, token("transfer", from)],
    ));
    let call = v.w.ctx(&v.w.canary, "anything", vec![env]);
    out.push(("a call to another contract".into(), vec![env, call]));
    out.push(("nothing at all".into(), vec![env]));
    let new = Context::CreateContractHostFn(CreateContractHostFnContext {
        executable: ContractExecutable::Wasm(BytesN::from_array(env, &[1; 32])),
        salt: BytesN::from_array(env, &[2; 32]),
    });
    out.push(("deploying a contract".into(), vec![env, new]));

    let own = |name: &str, args: Vec<Val>| {
        Context::Contract(ContractContext {
            contract: me.clone(),
            fn_name: Symbol::new(env, name),
            args,
        })
    };
    for name in [
        "queue_transfer",
        "queue_approve",
        "release_early",
        "cancel",
        "stop",
        "bump_epoch",
        "freeze",
        "unfreeze",
        "sweep_to_haven",
        "pin",
        "propose",
        "propose_key",
        "lock_classical",
        "queue_transfer_id",
        "a_function_that_does_not_exist",
    ] {
        for (who, by) in [
            ("classical", By::Classical),
            ("owner", By::Owner),
            ("anyone", By::Anyone),
        ] {
            let ctx = own(name, (by,).into_val(env));
            out.push((format!("{name} as {who}"), vec![env, ctx]));
        }
    }
    for name in [
        "begin_migration",
        "finalize_migration",
        "add_session",
        "revoke_session",
        "recovery_veto",
        "breakglass_rotate",
        "execute",
        "queue_execute",
        "revoke_mandate",
    ] {
        out.push((name.into(), vec![env, own(name, vec![env])]));
    }
    let mixed = vec![env, own("breakglass_rotate", vec![env]), v.transfer_ctx(1)];
    out.push(("breakglass_rotate and a transfer".into(), mixed));
    let args: Vec<Val> = (By::Owner,).into_val(env);
    let mixed = vec![env, own("freeze", args), v.transfer_ctx(1)];
    out.push(("freeze and a transfer".into(), mixed));
    out
}

/// Every kind of signature, good and bad in each way that matters.
fn signatures(v: &V2) -> std::vec::Vec<(String, Val)> {
    let env = &v.env;
    let cfg = v.client().config();
    let (thief_c, thief_p, thief_b) = (quanta_tests::Ed::new(66), Pq::new(67), Wots::new(68));
    let mut out = std::vec::Vec::new();
    let keys: [(&str, K, u32); 10] = [
        ("Ed25519", v.c(), cfg.classical_epoch),
        ("ML-DSA", v.p(), cfg.owner_epoch),
        ("both keys", v.cp(), cfg.owner_epoch),
        ("Ed25519 session", K::S(0, &v.ed), cfg.classical_epoch),
        ("ML-DSA session", K::Sp(1, &v.pq), cfg.classical_epoch),
        ("break-glass", K::B(&v.sheet), 0),
        ("a stranger's Ed25519", K::C(&thief_c), cfg.classical_epoch),
        ("a stranger's ML-DSA", K::P(&thief_p), cfg.owner_epoch),
        (
            "Ed25519 and a stranger's ML-DSA",
            K::Cp(&v.ed, &thief_p),
            cfg.owner_epoch,
        ),
        ("a stranger's break-glass", K::B(&thief_b), 0),
    ];
    for (name, k, epoch) in keys {
        let mut add = |how: &str, epoch: u32, until: u64| {
            let s = v.sign_as(k, &PAYLOAD, epoch, until);
            out.push((format!("{name}{how}"), s.into_val(env)));
        };
        add("", epoch, v.now() + 60);
        if !name.contains("stranger") {
            add(", expired", epoch, v.now() - 1);
            add(", valid for a day", epoch, v.now() + 86_400);
            add(", next epoch", epoch + 1, v.now() + 60);
            add(", last epoch", epoch.wrapping_sub(1), v.now() + 60);
        }
    }
    out
}

/// Calls that need no signature of the account's.
fn open_calls(v: &V2) -> std::vec::Vec<(String, &'static str, Vec<Val>)> {
    let env = &v.env;
    let tokens: Vec<Address> = vec![env, v.token()];
    let mut out: std::vec::Vec<(String, &'static str, Vec<Val>)> = std::vec::Vec::new();
    for id in 0..4u64 {
        for f in ["execute_queued", "apply_pending"] {
            out.push((format!("{f} {id}"), f, (id,).into_val(env)));
        }
    }
    for f in [
        "recovery_execute",
        "pin_if_policy_violated",
        "begin_migration",
    ] {
        out.push((f.into(), f, vec![env]));
    }
    let args = (0u32, BytesN::from_array(env, &[1; 32])).into_val(env);
    out.push(("trip_wire".into(), "trip_wire", args));
    let sweep = (By::Anyone, tokens).into_val(env);
    out.push(("sweep_to_haven as anyone".into(), "sweep_to_haven", sweep));
    let args = (v.by_guardians(&[0, 1]), 1u64).into_val(env);
    out.push(("cancel with silent guardians".into(), "cancel", args));
    let args = (v.by_helper(),).into_val(env);
    out.push(("freeze with a silent helper".into(), "freeze", args));
    out
}

/// Everything the account has stored, so that each decision starts equal.
struct Snapshot(Map<Val, Val>, Map<Val, Val>);

impl Snapshot {
    fn take(v: &V2) -> Self {
        v.env.as_contract(&v.acct, || {
            use soroban_sdk::testutils::storage::{Instance as _, Persistent as _};
            let s = v.env.storage();
            Snapshot(s.instance().all(), s.persistent().all())
        })
    }
    fn restore(&self, v: &V2) {
        let now = Self::take(v);
        v.env.as_contract(&v.acct, || {
            let s = v.env.storage();
            // Entries are overwritten in place, and never live shorter than they
            // did: the test host can't account for that.
            const TTL: u32 = 120 * 17_280;
            let gone = |now: &Map<Val, Val>, then: &Map<Val, Val>| {
                let mut l = std::vec::Vec::new();
                l.extend(now.keys().iter().filter(|k| !then.contains_key(*k)));
                l
            };
            gone(&now.0, &self.0)
                .iter()
                .for_each(|k| s.instance().remove(k));
            gone(&now.1, &self.1)
                .iter()
                .for_each(|k| s.persistent().remove(k));
            self.0.iter().for_each(|(k, x)| s.instance().set(&k, &x));
            for (k, x) in self.1.iter() {
                s.persistent().set(&k, &x);
                s.persistent().extend_ttl(&k, TTL, TTL);
            }
        });
    }
}

fn swap(v: &V2, hash: &BytesN<32>) {
    v.env.as_contract(&v.acct, || {
        v.env
            .deployer()
            .update_current_contract(soroban_sdk::ContractExecutable::Wasm(hash.clone()))
    });
}

/// "yes", or why not.
fn decide(v: &V2, sig: &Val, ctx: &Vec<Context>) -> Option<String> {
    let p = BytesN::from_array(&v.env, &PAYLOAD);
    v.env
        .try_invoke_contract_check_auth::<soroban_sdk::Error>(&v.acct, &p, *sig, ctx)
        .err()
        .map(|e| match e {
            Ok(e) => reason(e),
            Err(e) => format!("{e:?}"),
        })
}

/// The account's own name for an error code.
fn reason(e: soroban_sdk::Error) -> String {
    match quanta_account_v2::QuantaError::try_from(e) {
        Ok(named) => format!("{named:?}"),
        Err(_) => format!("{e:?}"),
    }
}

struct Tally {
    decisions: u32,
    allowed: u32,
    opened: std::vec::Vec<String>,
    closed: std::vec::Vec<String>,
    reworded: BTreeMap<String, u32>,
    unreadable: std::vec::Vec<String>,
}

impl Tally {
    fn note(&mut self, what: impl Fn() -> String, old: Option<String>, new: Option<String>) {
        self.decisions += 1;
        self.allowed += old.is_none() as u32;
        match (old, new) {
            (Some(why), None) => self.opened.push(format!("{} (was {why})", what())),
            (None, Some(why)) => self.closed.push(format!("{} (now {why})", what())),
            (Some(a), Some(b)) if a != b => {
                *self.reworded.entry(format!("{a} → {b}")).or_default() += 1
            }
            _ => {}
        }
    }
}

fn replay(old: &[u8], new: &[u8]) -> Tally {
    let mut t = Tally {
        decisions: 0,
        allowed: 0,
        opened: Default::default(),
        closed: Default::default(),
        reworded: Default::default(),
        unreadable: Default::default(),
    };
    for (state, make) in STATES {
        let v = make(old);
        let env: &Env = &v.env;
        let (a, b) = (
            env.deployer().upload_contract_wasm(old),
            env.deployer().upload_contract_wasm(new),
        );
        let start = Snapshot::take(&v);
        // Can the new code read what the old one wrote, and after it wrote
        // everything again itself, can the old one still read it?
        let seen = v.client().config();
        swap(&v, &b);
        let read = v.client().try_config().ok().and_then(|c| c.ok());
        let _ = v.own(v.p(), "bump_epoch", (By::Owner,));
        swap(&v, &a);
        let back = v.client().try_config().ok().and_then(|c| c.ok());
        if read != Some(seen) || back.is_none() {
            t.unreadable.push(state.into());
        }
        start.restore(&v);

        let (requests, signatures) = (requests(&v), signatures(&v));
        let mut run = |f: &dyn Fn() -> Option<String>, name: &dyn Fn() -> String| {
            let [x, y] = [&a, &b].map(|h| {
                swap(&v, h);
                let r = f();
                start.restore(&v);
                r
            });
            t.note(name, x, y);
        };
        for (what, ctx) in &requests {
            for (who, sig) in &signatures {
                run(&|| decide(&v, sig, ctx), &|| {
                    format!("{state}: {what}, signed by {who}")
                });
            }
        }
        for (what, f, args) in open_calls(&v) {
            let call = || {
                v.anyone(f, args.clone())
                    .err()
                    .map(|e| e.map_or("trapped".into(), reason))
            };
            run(&call, &|| format!("{state}: {what}, unsigned"));
        }
    }
    t
}

fn main() {
    let args: std::vec::Vec<String> = std::env::args().skip(1).collect();
    let [old, new, rest @ ..] = args.as_slice() else {
        eprintln!("Usage: dar <old.wasm> <new.wasm> [report.json]");
        std::process::exit(2);
    };
    let read = |p: &String| std::fs::read(p).unwrap_or_else(|e| panic!("{p}: {e}"));
    let (old, new) = (read(old), read(new));
    let hash = |b: &[u8]| hex::encode(Sha256::digest(b));
    let t = replay(&old, &new);
    let report = serde_json::json!({
        "old": hash(&old),
        "new": hash(&new),
        "states": STATES.map(|s| s.0),
        "decisions": t.decisions,
        "allowedByOld": t.allowed,
        "denyToAllow": t.opened,
        "allowToDeny": t.closed,
        "otherReason": t.reworded,
        "rollbackSafe": t.unreadable.is_empty(),
    });
    let text = serde_json::to_string_pretty(&report).unwrap() + "\n";
    println!(
        "{} decisions, {} allowed by the old code",
        t.decisions, t.allowed
    );
    println!("no → yes   {}", t.opened.len());
    println!("yes → no   {}", t.closed.len());
    println!(
        "other reason for a no   {}",
        t.reworded.values().sum::<u32>()
    );
    println!("storage readable both ways   {}", t.unreadable.is_empty());
    t.opened
        .iter()
        .take(10)
        .for_each(|l| println!("  opened  {l}"));
    t.closed
        .iter()
        .take(10)
        .for_each(|l| println!("  closed  {l}"));
    println!("report hash   {}", hash(text.as_bytes()));
    if let Some(path) = rest.first() {
        std::fs::write(path, text).unwrap();
    }
    std::process::exit(!t.opened.is_empty() as i32);
}
