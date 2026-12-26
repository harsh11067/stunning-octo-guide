//! Random fights over one v2 account: the owner, a thief who holds some of the
//! keys, guardians, a helper and strangers. A shadow of the queue and of the
//! settings says after every step whether what happened was allowed. The
//! numbers are those of `docs/v2/THREAT-MODEL-V2.md`.

use proptest::prelude::*;
use quanta_account_v2::{
    delay_days,
    shared::Phase,
    shared_v2::{Tier, When},
    By, Change, Config, SessionKey,
};
use quanta_tests::{v2::*, Ed, Pq, Wots};
use soroban_sdk::vec as svec;
use std::collections::BTreeSet;

#[derive(Clone, Copy, Debug)]
enum Who {
    C,
    P,
    Cp,
    S,
    Forger,
}

/// The authority a call names, whatever the signature is worth.
#[derive(Clone, Copy, Debug)]
enum As {
    Classical,
    Owner,
    Guardians(usize),
    Helper,
    Anyone,
}

#[derive(Clone, Copy, Debug)]
enum What {
    Haven,
    BudgetTo(i128),
    Trust,
    Untrust,
    Guardians,
    NoCanary,
    Sunset(u32),
    Sheet,
    TwoKeys(bool),
}

#[derive(Clone, Copy, Debug)]
enum Op {
    Pay(Who, i128),
    Queue(Who, As, i128),
    Open(u64),
    Early(Who, As, u64),
    Confirm(Who, As, u64),
    Cancel(Who, As, u64),
    Stop(Who, As),
    Freeze(Who, As),
    Unfreeze(Who, As),
    Bump(Who, As),
    Sweep(Who, As),
    Propose(Who, As, What),
    ProposeKey(Who),
    Apply(u64),
    Begin(Who),
    Finalize(Who),
    AddSession(Who),
    Lock(Who, As),
    Recover(usize),
    Veto(Who),
    Execute,
    BreakGlass(bool),
    Trip,
    Advance(u64, u32),
}

fn who() -> impl Strategy<Value = Who> {
    use Who::*;
    prop_oneof![3 => Just(C), 4 => Just(P), 6 => Just(Cp), 1 => Just(S), 1 => Just(Forger)]
}
fn by() -> impl Strategy<Value = As> {
    prop_oneof![
        2 => Just(As::Classical), 5 => Just(As::Owner), 3 => (1..4usize).prop_map(As::Guardians),
        2 => Just(As::Helper), 1 => Just(As::Anyone),
    ]
}
fn what() -> impl Strategy<Value = What> {
    prop_oneof![
        1 => Just(What::Haven),
        1 => (0..300i128).prop_map(What::BudgetTo),
        1 => Just(What::Trust),
        1 => Just(What::Untrust),
        1 => Just(What::Guardians),
        1 => Just(What::NoCanary),
        1 => (900_000..1_100_000u32).prop_map(What::Sunset),
        1 => Just(What::Sheet),
        3 => any::<bool>().prop_map(What::TwoKeys),
    ]
}
fn op() -> impl Strategy<Value = Op> {
    let id = || 1..8u64;
    prop_oneof![
        6 => (who(), 1..150i128).prop_map(|(w, n)| Op::Pay(w, n)),
        6 => (who(), by(), 1..3_000i128).prop_map(|(w, b, n)| Op::Queue(w, b, n)),
        6 => id().prop_map(Op::Open),
        2 => (who(), by(), id()).prop_map(|(w, b, i)| Op::Early(w, b, i)),
        5 => (who(), by(), id()).prop_map(|(w, b, i)| Op::Confirm(w, b, i)),
        3 => (who(), by(), id()).prop_map(|(w, b, i)| Op::Cancel(w, b, i)),
        1 => (who(), by()).prop_map(|(w, b)| Op::Stop(w, b)),
        2 => (who(), by()).prop_map(|(w, b)| Op::Freeze(w, b)),
        2 => (who(), by()).prop_map(|(w, b)| Op::Unfreeze(w, b)),
        1 => (who(), by()).prop_map(|(w, b)| Op::Bump(w, b)),
        1 => (who(), by()).prop_map(|(w, b)| Op::Sweep(w, b)),
        6 => (who(), by(), what()).prop_map(|(w, b, c)| Op::Propose(w, b, c)),
        1 => who().prop_map(Op::ProposeKey),
        5 => id().prop_map(Op::Apply),
        1 => who().prop_map(Op::Begin),
        1 => who().prop_map(Op::Finalize),
        1 => who().prop_map(Op::AddSession),
        1 => (who(), by()).prop_map(|(w, b)| Op::Lock(w, b)),
        2 => (1..4usize).prop_map(Op::Recover),
        2 => who().prop_map(Op::Veto),
        1 => Just(Op::Execute),
        1 => any::<bool>().prop_map(Op::BreakGlass),
        1 => Just(Op::Trip),
        9 => (1..5 * DAY, prop_oneof![Just(5u64), Just(1), Just(50)])
            .prop_map(|(s, pace)| Op::Advance(s, (s / pace) as u32)),
    ]
}

/// Only what gets money out. Spread over every kind of move, the few steps of
/// one payment hardly ever meet.
fn payment() -> impl Strategy<Value = Op> {
    let who = || prop_oneof![Just(Who::C), Just(Who::P), Just(Who::S)];
    let by = || prop_oneof![4 => Just(As::Classical), 4 => Just(As::Owner), 1 => (1..3usize).prop_map(As::Guardians)];
    let id = || 1..5u64;
    prop_oneof![
        2 => (who(), 1..150i128).prop_map(|(w, n)| Op::Pay(w, n)),
        4 => (who(), by(), 1..50i128).prop_map(|(w, b, n)| Op::Queue(w, b, n)),
        6 => (who(), by(), id()).prop_map(|(w, b, i)| Op::Confirm(w, b, i)),
        4 => id().prop_map(Op::Open),
        1 => (who(), by(), id()).prop_map(|(w, b, i)| Op::Early(w, b, i)),
        1 => Just(Op::AddSession(Who::Cp)),
        2 => Just(Op::Advance(DAY / 2, 100)),
    ]
}

#[derive(Clone, Debug)]
struct Shadow {
    tier: Tier,
    ready: When,
    change: Option<Change>,
    /// Which keys really signed for it, whatever they claimed to be.
    keys: BTreeSet<&'static str>,
}

struct Fight {
    v: V2,
    session: Ed,
    items: std::collections::BTreeMap<u64, Shadow>,
    recovery: Option<(u8, When)>,
    /// Direct spends in the running budget window, and the most it allowed.
    window: (When, i128, i128),
    next_seed: u8,
    tripped: bool,
    old_sheets: std::vec::Vec<Wots>,
}

impl Fight {
    fn new() -> Self {
        let v = V2::armed();
        let resets = v.client().budgets().get(0).unwrap().resets;
        Fight {
            v,
            session: Ed::new(9),
            items: Default::default(),
            recovery: None,
            window: (resets, 0, BUDGET),
            next_seed: 100,
            tripped: false,
            old_sheets: std::vec![],
        }
    }
    fn seed(&mut self) -> u8 {
        self.next_seed += 1;
        self.next_seed
    }

    fn signed<T>(&self, w: Who, f: impl FnOnce(K) -> T) -> T {
        let forged = Pq::new(66);
        f(match w {
            Who::C => self.v.c(),
            Who::P => self.v.p(),
            Who::Cp => self.v.cp(),
            Who::S => K::S(0, &self.session),
            Who::Forger => K::Cp(&self.v.ed, &forged),
        })
    }

    /// Calls `func(by, args…)` the way each authority would.
    fn act<A>(&self, w: Who, a: As, func: &str, args: impl Fn(By) -> A) -> bool
    where
        A: soroban_sdk::IntoVal<soroban_sdk::Env, soroban_sdk::Vec<soroban_sdk::Val>>,
    {
        let v = &self.v;
        match a {
            As::Classical => self.signed(w, |k| v.own(k, func, args(By::Classical)).is_ok()),
            As::Owner => self.signed(w, |k| v.own(k, func, args(By::Owner)).is_ok()),
            As::Guardians(n) => {
                let who = &[2, 0, 1][..n];
                v.guarded(who, func, args(v.by_guardians(who))).is_ok()
            }
            As::Helper => v.as_helper(func, args(v.by_helper())).is_ok(),
            As::Anyone => v.anyone(func, args(By::Anyone)).is_ok(),
        }
    }

    fn change(&mut self, w: What) -> Change {
        let v = &self.v;
        match w {
            What::Haven => Change::Haven(v.thief.clone()),
            What::BudgetTo(n) => Change::Budget(v.cap(n)),
            What::Trust => Change::Trust(v.thief.clone()),
            What::Untrust => Change::Untrust(v.thief.clone()),
            What::Guardians => Change::Guardians(guardian_set(&v.w, &[0, 2], 2)),
            What::NoCanary => Change::Canaries(svec![&v.env]),
            What::Sunset(l) => Change::Sunset(l),
            What::Sheet => {
                let s = self.seed();
                Change::BreakGlass(Wots::new(s).root_n(&self.v.env))
            }
            What::TwoKeys(on) => Change::TwoKeys(on),
        }
    }

    fn step(&mut self, op: Op) -> Result<(), TestCaseError> {
        let before = self.v.client().config();
        let budget_before = self.per_day();
        let (hot, cold, out) = self.balances();
        let items_before = self.items.clone();
        let live_before = self.live();
        let shut = self.shut(&before);
        let ok = self.run(op);
        let after = self.v.client().config();
        let (hot2, cold2, out2) = self.balances();
        let leaked = out2 - out;
        prop_assert_eq!(hot - hot2, leaked + cold2 - cold, "money vanished");

        // J1, J2, J5, J7: every way out, and nothing but those.
        match op {
            Op::Pay(w, n) if ok => {
                let hot = matches!(w, Who::C | Who::S);
                prop_assert!(!(before.two_keys && hot), "J13: Ed25519 paid alone");
                prop_assert!(!shut, "paid while shut");
                prop_assert_eq!(leaked, n);
                let b = self.v.client().budgets().get(0).unwrap();
                if b.resets != self.window.0 {
                    self.window = (b.resets, 0, budget_before);
                }
                self.window.1 += n;
                self.window.2 = self.window.2.max(budget_before);
                prop_assert!(self.window.1 <= self.window.2, "J1: over the budget");
            }
            Op::Open(id) if ok => {
                prop_assert!(!shut, "J2: executed while shut");
                let item = &items_before[&id];
                prop_assert!(item.ready.reached(&self.v.env), "J2");
                let thief = &self.v.thief;
                let known = before.trusted.contains(thief) || before.haven.as_ref() == Some(thief);
                prop_assert!(
                    !before.two_keys || known || item.keys.len() > 1,
                    "J13: only {:?} wanted it",
                    item.keys
                );
            }
            Op::Early(_, a, _) if ok => {
                prop_assert!(!shut && matches!(a, As::Guardians(2..)));
            }
            Op::Sweep(..) => prop_assert_eq!(leaked, 0, "J5"),
            _ => {
                prop_assert_eq!(leaked, 0, "J1: another way out");
                prop_assert_eq!(cold2, cold);
            }
        }

        // J3: what the colder key started is still there.
        if let Op::Cancel(_, a, id) = op {
            if ok {
                prop_assert!(tier(a) >= items_before[&id].tier, "J3");
            }
        }
        if matches!(op, Op::Stop(..) | Op::Sweep(..)) && ok {
            let t = match op {
                Op::Stop(_, a) | Op::Sweep(_, a) => tier(a),
                _ => unreachable!(),
            };
            let live = self.live();
            for id in live_before.iter().filter(|id| !live.contains(id)) {
                prop_assert!(items_before[id].tier <= t, "J3: {id} was colder");
            }
        }

        // J4: settings loosen only by a change that waited.
        let applied = match op {
            Op::Apply(id) if ok => Some(items_before[&id].clone()),
            _ => None,
        };
        if let Some(i) = &applied {
            prop_assert!(!shut && i.ready.reached(&self.v.env), "J4");
        }
        let change = applied.and_then(|i| i.change);
        let new_owner = ok && matches!(op, Op::Execute | Op::BreakGlass(_));
        if after.haven != before.haven {
            prop_assert!(matches!(change, Some(Change::Haven(_))));
        }
        if after.pq != before.pq {
            prop_assert!(new_owner || matches!(change, Some(Change::OwnerKey(_))));
        }
        if self.per_day() > budget_before {
            prop_assert!(matches!(change, Some(Change::Budget(_))));
        }
        if after.trusted.len() > before.trusted.len() {
            prop_assert!(matches!(change, Some(Change::Trust(_))));
        }
        if after.canaries.len() < before.canaries.len() {
            prop_assert!(matches!(change, Some(Change::Canaries(_))));
        }
        if after.breakglass_root != before.breakglass_root {
            prop_assert!(new_owner || matches!(change, Some(Change::BreakGlass(_))));
        }
        if before.two_keys && !after.two_keys {
            prop_assert!(matches!(change, Some(Change::TwoKeys(false))));
        }
        prop_assert!(after.classical_sunset <= before.classical_sunset);
        prop_assert!(after.lockdown == before.lockdown || shut_reason(&before));
        prop_assert!(after.phase as u32 >= before.phase as u32);
        prop_assert_eq!(after.classical.is_none(), after.phase == Phase::PostQuantum);

        // J6: epochs only grow, and a hot key moves only its own.
        prop_assert!(after.classical_epoch >= before.classical_epoch);
        prop_assert!(after.owner_epoch >= before.owner_epoch);
        if let Op::Bump(_, As::Classical) | Op::Stop(_, As::Classical) = op {
            prop_assert_eq!(after.owner_epoch, before.owner_epoch);
        }

        // J7: a helper changes nothing but the freeze.
        if let Op::Queue(_, As::Helper, _)
        | Op::Early(_, As::Helper, _)
        | Op::Confirm(_, As::Helper, _)
        | Op::Cancel(_, As::Helper, _)
        | Op::Stop(_, As::Helper)
        | Op::Unfreeze(_, As::Helper)
        | Op::Bump(_, As::Helper)
        | Op::Propose(_, As::Helper, _)
        | Op::Lock(_, As::Helper) = op
        {
            prop_assert!(!ok, "J7");
        }
        if let Op::Freeze(_, As::Helper) | Op::Sweep(_, As::Helper) = op {
            let mut same = after.clone();
            same.freeze = before.freeze.clone();
            same.lockdown = before.lockdown.clone();
            same.lockdown_since = before.lockdown_since;
            prop_assert_eq!(&same, &before, "J7");
        }

        // J8: no freeze outlasts a week.
        prop_assert!(after.freeze.until.secs <= self.v.now() + 7 * DAY, "J8");

        // A forger gets nothing, whoever they claim to be.
        if let Op::Pay(Who::Forger, _)
        | Op::ProposeKey(Who::Forger)
        | Op::Begin(Who::Forger)
        | Op::Finalize(Who::Forger)
        | Op::AddSession(Who::Forger)
        | Op::Veto(Who::Forger)
        | Op::Queue(Who::Forger, As::Owner | As::Classical, _)
        | Op::Cancel(Who::Forger, As::Owner | As::Classical, _)
        | Op::Sweep(Who::Forger, As::Owner | As::Classical) = op
        {
            prop_assert!(!ok, "forged");
        }

        self.follow(&after)?;
        if let (true, Op::Queue(w, a, _)) = (ok, op) {
            self.items.values_mut().last().unwrap().keys = keys(w, a);
        }
        if let (true, Op::Confirm(w, a, id)) = (ok, op) {
            self.items.get_mut(&id).unwrap().keys.extend(keys(w, a));
        }
        Ok(())
    }

    /// Brings the shadow up to date, checking each new entry's delay (J4).
    fn follow(&mut self, cfg: &Config) -> Result<(), TestCaseError> {
        let env = &self.v.env;
        let c = self.v.client();
        for q in c.queue().iter() {
            if !self.items.contains_key(&q.id) {
                let wait = q.ready.secs - self.v.now();
                prop_assert!(wait >= DAY / 4);
                let waiting: i128 = c.queue().iter().map(|i| i.amount).sum();
                let per_day = self.per_day();
                // The haven is as trusted as an address can be: naming one waits longest.
                let known = cfg.trusted.contains(&q.to) || cfg.haven.as_ref() == Some(&q.to);
                if waiting > 10 * per_day && !known {
                    prop_assert!(wait >= DAY, "split payments: {waiting} waits {wait}");
                }
                let s = Shadow {
                    tier: q.tier,
                    ready: q.ready,
                    change: None,
                    keys: BTreeSet::new(),
                };
                self.items.insert(q.id, s);
            }
        }
        for p in c.pending().iter() {
            if let std::collections::btree_map::Entry::Vacant(new) = self.items.entry(p.id) {
                let mut days = delay_days(&p.change, p.tier).unwrap();
                if cfg.two_keys && p.tier == Tier::Owner {
                    days = days.max(14);
                }
                prop_assert_eq!(&p.ready, &When::after(env, days * DAY));
                let s = Shadow {
                    tier: p.tier,
                    ready: p.ready,
                    change: Some(p.change),
                    keys: BTreeSet::new(),
                };
                new.insert(s);
            }
        }
        Ok(())
    }

    fn live(&self) -> std::vec::Vec<u64> {
        let c = self.v.client();
        let q = c.queue().iter().map(|i| i.id).collect::<std::vec::Vec<_>>();
        q.into_iter()
            .chain(c.pending().iter().map(|i| i.id))
            .collect()
    }
    fn per_day(&self) -> i128 {
        self.v.client().budgets().get(0).map_or(0, |b| b.per_day)
    }
    fn balances(&self) -> (i128, i128, i128) {
        let v = &self.v;
        (v.mine(), v.balance(&v.haven), v.balance(&v.thief))
    }
    fn shut(&self, c: &Config) -> bool {
        let e = &self.v.env;
        !c.freeze.until.reached(e) || !c.contested_until.reached(e)
    }

    fn run(&mut self, op: Op) -> bool {
        let env = self.v.env.clone();
        let v = &self.v;
        let to = v.thief.clone();
        match op {
            Op::Pay(w, n) => self.signed(w, |k| v.pay(k, &to, n).is_ok()),
            Op::Queue(w, a, n) => {
                self.act(w, a, "queue_transfer", |by| (by, v.token(), to.clone(), n))
            }
            Op::Open(id) => v.open(id).is_ok(),
            Op::Early(w, a, id) => self.act(w, a, "release_early", |by| (by, id)),
            Op::Confirm(w, a, id) => self.act(w, a, "confirm", |by| (by, id)),
            Op::Cancel(w, a, id) => self.act(w, a, "cancel", |by| (by, id)),
            Op::Stop(w, a) => self.act(w, a, "stop", |by| (by,)),
            Op::Freeze(w, a) => self.act(w, a, "freeze", |by| (by,)),
            Op::Unfreeze(w, a) => self.act(w, a, "unfreeze", |by| (by,)),
            Op::Bump(w, a) => self.act(w, a, "bump_epoch", |by| (by,)),
            Op::Lock(w, a) => self.act(w, a, "lock_classical", |by| (by,)),
            Op::Sweep(w, a) => self.act(w, a, "sweep_to_haven", |by| (by, svec![&env, v.token()])),
            Op::Propose(w, a, c) => {
                let c = self.change(c);
                self.act(w, a, "propose", |by| (by, c.clone()))
            }
            Op::ProposeKey(w) => {
                let new = Pq::new(8);
                let args = (By::Owner, new.key_ref(&env), new.pop(&env, &v.acct));
                self.signed(w, |k| v.own(k, "propose_key", args).is_ok())
            }
            Op::Apply(id) => {
                let ok = v.apply(id).is_ok();
                if ok && matches!(self.items[&id].change, Some(Change::OwnerKey(_))) {
                    self.v.pq = Pq::new(8);
                }
                ok
            }
            Op::Begin(w) => self.signed(w, |k| v.own(k, "begin_migration", ()).is_ok()),
            Op::Finalize(w) => self.signed(w, |k| v.own(k, "finalize_migration", ()).is_ok()),
            Op::AddSession(w) => {
                let p = v.session(SessionKey::Ed25519(self.session.pk(&env)), 60, 4 * DAY);
                self.signed(w, |k| v.own(k, "add_session", (p,)).is_ok())
            }
            Op::Recover(n) => {
                let seed = self.seed();
                let ok = self
                    .v
                    .recover(&[1, 2, 0][..n], &Pq::new(seed), None)
                    .is_ok();
                if ok {
                    let r = self.v.client().recovery().unwrap();
                    self.recovery = Some((seed, r.ready));
                }
                ok
            }
            Op::Veto(w) => self.signed(w, |k| v.own(k, "recovery_veto", ()).is_ok()),
            Op::Execute => {
                let ok = v.anyone("recovery_execute", ()).is_ok();
                if ok {
                    let (seed, ready) = self.recovery.clone().unwrap();
                    assert!(ready.reached(&env), "recovered too early");
                    self.v.pq = Pq::new(seed);
                }
                ok
            }
            Op::BreakGlass(replay) => {
                let (a, b) = (self.seed(), self.seed());
                let (new, next) = (Pq::new(a), Wots::new(b));
                if replay {
                    let old = self.old_sheets.last().cloned();
                    if let Some(old) = old {
                        assert!(self.v.breakglass(&old, &new, &next).is_err(), "reused");
                    }
                    return false;
                }
                let ok = self.v.breakglass(&self.v.sheet, &new, &next).is_ok();
                if ok {
                    self.v.pq = new;
                    self.old_sheets
                        .push(std::mem::replace(&mut self.v.sheet, next));
                }
                ok
            }
            Op::Trip => {
                if v.client().lockdown() != quanta_account_v2::Lockdown::None || self.tripped {
                    return false;
                }
                v.w.trip_canary();
                self.tripped = true;
                true
            }
            Op::Advance(s, l) => {
                v.clocks(s, l);
                true
            }
        }
    }
}

fn keys(w: Who, a: As) -> BTreeSet<&'static str> {
    let list: &[_] = match (a, w) {
        (As::Guardians(_), _) => &["guardians"],
        (As::Classical | As::Owner, Who::C) => &["Ed25519"],
        (As::Classical | As::Owner, Who::P) => &["ML-DSA"],
        (As::Classical | As::Owner, Who::Cp) => &["Ed25519", "ML-DSA"],
        _ => &[],
    };
    list.iter().copied().collect()
}

fn tier(a: As) -> Tier {
    match a {
        As::Classical => Tier::Classical,
        As::Owner => Tier::Owner,
        As::Guardians(_) => Tier::Guardians,
        As::Helper | As::Anyone => Tier::Session,
    }
}

/// A lockdown is set once and never lifted.
fn shut_reason(before: &Config) -> bool {
    before.lockdown == quanta_account_v2::Lockdown::None
}

proptest! {
    #![proptest_config(ProptestConfig {
        cases: std::env::var("PROPTEST_CASES").ok().and_then(|n| n.parse().ok()).unwrap_or(64),
        max_shrink_iters: 400,
        ..Default::default()
    })]
    /// The same, but the owner asks for two keys from the start.
    #[test]
    fn no_sequence_of_moves_makes_two_keys_out_of_one(ops in prop::collection::vec(payment(), 1..40)) {
        let mut f = Fight::new();
        f.step(Op::Propose(Who::Cp, As::Owner, What::TwoKeys(true)))?;
        for op in ops {
            f.step(op)?;
        }
    }
    #[test]
    fn no_sequence_of_moves_breaks_the_vault(ops in prop::collection::vec(op(), 1..60)) {
        let mut f = Fight::new();
        for op in ops {
            f.step(op)?;
        }
    }
}
