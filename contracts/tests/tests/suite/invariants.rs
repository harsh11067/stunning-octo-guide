//! Random operation sequences with real signatures, honest and forged. After
//! every step the invariants of `docs/ARCHITECTURE.md` §9 must hold.

use proptest::prelude::*;
use quanta_account::{
    shared::{Phase, PqAlg},
    Config, Lockdown, SessionKey, SessionParams,
};
use quanta_tests::*;
use soroban_sdk::{vec as svec, IntoVal};

#[derive(Clone, Copy, Debug)]
enum Who {
    C,
    P,
    Cp,
    S,
    Sp,
    ThiefC,
    ThiefP,
    ThiefCp,
}

#[derive(Clone, Copy, Debug)]
enum Op {
    Spend(Who, i128),
    Begin(Who),
    Finalize(Who),
    Rotate(Who),
    AddSession(Who, bool),
    Revoke(Who, u32),
    Sunset(Who, u32),
    Panic(Who),
    Lift(Who),
    Veto(Who),
    Unsubscribe(Who),
    Arm(Who),
    Trip,
    Sync,
    Advance(u32),
    Recover(usize),
    Execute,
    Breakglass(bool),
}

fn who() -> impl Strategy<Value = Who> {
    use Who::*;
    prop_oneof![
        3 => Just(C), 3 => Just(P), 6 => Just(Cp), 2 => Just(S), 2 => Just(Sp),
        1 => Just(ThiefC), 1 => Just(ThiefP), 1 => Just(ThiefCp),
    ]
}

fn op() -> impl Strategy<Value = Op> {
    prop_oneof![
        8 => (who(), 1..1_500i128).prop_map(|(w, n)| Op::Spend(w, n)),
        3 => who().prop_map(Op::Begin),
        3 => who().prop_map(Op::Finalize),
        2 => who().prop_map(Op::Rotate),
        3 => (who(), any::<bool>()).prop_map(|(w, q)| Op::AddSession(w, q)),
        1 => (who(), 0..4u32).prop_map(|(w, i)| Op::Revoke(w, i)),
        1 => (who(), 1_100..3_000u32).prop_map(|(w, l)| Op::Sunset(w, l)),
        1 => who().prop_map(Op::Panic),
        2 => who().prop_map(Op::Lift),
        1 => who().prop_map(Op::Veto),
        1 => who().prop_map(Op::Unsubscribe),
        1 => who().prop_map(Op::Arm),
        1 => Just(Op::Trip),
        1 => Just(Op::Sync),
        4 => (1..120u32).prop_map(Op::Advance),
        2 => (1..4usize).prop_map(Op::Recover),
        2 => Just(Op::Execute),
        2 => any::<bool>().prop_map(Op::Breakglass),
    ]
}

/// The world plus the keys currently believed to be in control.
struct Model {
    w: World,
    pq_seed: u8,
    next_seed: u8,
    pending: Option<u8>,
    sheet: Wots,
    old_sheets: Vec<Wots>,
    s_ed: Ed,
    s_pq: Pq,
    last_ed: u32,
    last_pq: u32,
}

/// Seeds stay clear of every fixed seed in the test kit.
fn fresh(m: &mut Model) -> u8 {
    m.next_seed += 1;
    m.next_seed
}

impl Model {
    fn signed<T>(&self, who: Who, f: impl FnOnce(By) -> T) -> T {
        let (thief_c, thief_p) = (Ed::new(66), Pq::new(67));
        let w = &self.w;
        f(match who {
            Who::C => w.c(),
            Who::P => w.p(),
            Who::Cp => w.cp(),
            Who::S => By::S(self.last_ed, &self.s_ed),
            Who::Sp => By::Sp(self.last_pq, &self.s_pq),
            Who::ThiefC => By::C(&thief_c),
            Who::ThiefP => By::P(&thief_p),
            Who::ThiefCp => By::Cp(&w.ed, &thief_p), // forged Ed25519, no PQ key
        })
    }

    fn admin(&self, who: Who, func: &str, args: soroban_sdk::Vec<soroban_sdk::Val>) -> bool {
        self.signed(who, |by| self.w.admin(by, func, args).is_ok())
    }

    fn set_pq(&mut self, seed: u8) {
        self.pq_seed = seed;
        self.w.pq = Pq::new(seed);
    }

    fn run(&mut self, op: Op) -> bool {
        let env = self.w.env.clone();
        let none = svec![&env];
        match op {
            Op::Spend(who, n) => self.signed(who, |by| self.w.spend(by, n).is_ok()),
            Op::Begin(who) => self.admin(who, "begin_migration", none),
            Op::Finalize(who) => self.admin(who, "finalize_migration", none),
            Op::Rotate(who) => {
                let seed = fresh(self);
                let new = Pq::new(seed);
                let args = (new.key_ref(&env), new.pop(&env, &self.w.acct)).into_val(&env);
                let ok = self.admin(who, "rotate_pq", args);
                if ok {
                    self.set_pq(seed);
                }
                ok
            }
            Op::AddSession(who, quantum_safe) => {
                let key = if quantum_safe {
                    SessionKey::MlDsa(self.s_pq.key_ref(&env))
                } else {
                    SessionKey::Ed25519(self.s_ed.pk(&env))
                };
                let p = SessionParams {
                    key,
                    limits: svec![&env, self.w.limit(400)],
                    expires_at: self.w.now() + 200,
                };
                let ok = self.admin(who, "add_session", (p,).into_val(&env));
                if ok {
                    let id = self.w.client().sessions().last().unwrap();
                    *(if quantum_safe {
                        &mut self.last_pq
                    } else {
                        &mut self.last_ed
                    }) = id;
                }
                ok
            }
            Op::Revoke(who, id) => self.admin(who, "revoke_session", (id,).into_val(&env)),
            Op::Sunset(who, l) => self.admin(who, "set_sunset", (l,).into_val(&env)),
            Op::Panic(who) => self.admin(who, "panic_lockdown", none),
            Op::Lift(who) => self.admin(who, "lift_owner_panic", none),
            Op::Veto(who) => self.admin(who, "recovery_veto", none),
            Op::Unsubscribe(who) => {
                let empty = soroban_sdk::Vec::<soroban_sdk::Address>::new(&env);
                self.admin(who, "set_canaries", (empty,).into_val(&env))
            }
            Op::Arm(who) => {
                let args = (self.w.arm_params(), self.w.pq.pop(&env, &self.w.acct));
                self.admin(who, "arm", args.into_val(&env))
            }
            Op::Trip => {
                if self.w.canary().is_tripped() {
                    return false;
                }
                self.w.trip_canary();
                true
            }
            Op::Sync => self.w.client().sync_canaries(),
            Op::Advance(n) => {
                self.w.advance(n);
                true
            }
            Op::Recover(n) => {
                let seed = fresh(self);
                let ids: Vec<usize> = (0..n).collect();
                let ok = self.w.recover(&ids, &Pq::new(seed), None).is_ok();
                if ok {
                    self.pending = Some(seed);
                }
                ok
            }
            Op::Execute => {
                let r = self.w.call(&[], &self.w.acct, "recovery_execute", none);
                if r.is_ok() {
                    let seed = self.pending.take().unwrap();
                    self.set_pq(seed);
                }
                r.is_ok()
            }
            Op::Breakglass(reuse) => {
                let stale = reuse.then(|| self.old_sheets.last().cloned()).flatten();
                let by = stale.clone().unwrap_or_else(|| self.sheet.clone());
                let seed = fresh(self);
                let (new, next) = (Pq::new(seed), Wots::new(seed));
                let args = (
                    new.key_ref(&env),
                    next.root_n(&env),
                    new.pop(&env, &self.w.acct),
                );
                let ok = self
                    .w
                    .admin(By::B(&by), "breakglass_rotate", args.into_val(&env))
                    .is_ok();
                assert!(!(ok && stale.is_some()), "I7: a used sheet was accepted");
                if ok {
                    self.set_pq(seed);
                    let used = std::mem::replace(&mut self.sheet, next);
                    self.old_sheets.push(used);
                }
                ok
            }
        }
    }
}

struct Snap {
    cfg: Config,
    lockdown: Lockdown,
    balance: i128,
}

fn snap(w: &World) -> Snap {
    Snap {
        cfg: w.client().config(),
        lockdown: w.client().lockdown(),
        balance: w.balance(),
    }
}

fn signer(op: Op) -> Option<Who> {
    match op {
        Op::Spend(w, _)
        | Op::Begin(w)
        | Op::Finalize(w)
        | Op::Rotate(w)
        | Op::AddSession(w, _)
        | Op::Revoke(w, _)
        | Op::Sunset(w, _)
        | Op::Panic(w)
        | Op::Lift(w)
        | Op::Veto(w)
        | Op::Unsubscribe(w)
        | Op::Arm(w) => Some(w),
        _ => None,
    }
}

fn check(op: Op, ok: bool, a: &Snap, b: &Snap, m: &Model) {
    let locked = a.lockdown != Lockdown::None;
    assert!(a.cfg.phase <= b.cfg.phase, "I1");
    if let (true, Some(who)) = (ok, signer(op)) {
        assert!(
            !matches!(who, Who::ThiefC | Who::ThiefP | Who::ThiefCp),
            "forged key accepted"
        );
        assert!(!(locked && matches!(who, Who::C | Who::S)), "I2");
        if !matches!(op, Op::Spend(..)) {
            // World starts Armed, so P is always involved in an admin call.
            let enough = matches!(who, Who::Cp)
                || (matches!(who, Who::P) && (locked || a.cfg.phase == Phase::PostQuantum));
            assert!(enough, "I4: {op:?}");
        }
    }
    let permanent = |l: &Lockdown| !matches!(l, Lockdown::None | Lockdown::OwnerPanic);
    if permanent(&a.lockdown) {
        assert!(permanent(&b.lockdown), "I3");
    }
    assert_eq!(
        b.cfg.classical.is_none(),
        b.cfg.phase == Phase::PostQuantum,
        "I5"
    );
    let sessions = m.w.client().sessions();
    let limits = sessions
        .iter()
        .flat_map(|id| m.w.client().session(&id).unwrap().limits)
        .chain(b.cfg.allowances.iter());
    for l in limits {
        assert!(l.spent >= 0 && l.spent <= l.per_period, "I6");
    }
    if m.w.canary().is_tripped() && !matches!(op, Op::Trip) {
        // I8's converse is covered by the canary tests: only `trip` can do it.
        assert!(matches!(a.lockdown, Lockdown::None) || locked);
    }
    let paid = match op {
        Op::Spend(_, n) if ok => n,
        _ => 0,
    };
    assert_eq!(a.balance - b.balance, paid, "I9");
}

fn run_sequence(ops: &[Op]) {
    let w = World::armed();
    let sheet = w.sheet.clone();
    let mut m = Model {
        w,
        pq_seed: 2,
        next_seed: 100,
        pending: None,
        sheet,
        old_sheets: Vec::new(),
        s_ed: Ed::new(50),
        s_pq: Pq::from_seed([51; 32], PqAlg::MlDsa44),
        last_ed: 0,
        last_pq: 0,
    };
    let mut before = snap(&m.w);
    for op in ops {
        let ok = m.run(*op);
        let after = snap(&m.w);
        check(*op, ok, &before, &after, &m);
        before = after;
    }
    // Liveness: whatever happened, the rightful PQ key can still spend.
    let by = if before.cfg.phase == Phase::Hybrid {
        m.w.cp()
    } else {
        m.w.p()
    };
    let r = m.w.spend(by, 1);
    assert!(r.is_ok(), "owner locked out: {r:?} (pq seed {})", m.pq_seed);
}

proptest! {
    #![proptest_config(ProptestConfig {
        cases: std::env::var("PROPTEST_CASES").ok().and_then(|v| v.parse().ok()).unwrap_or(48),
        max_shrink_iters: 400,
        ..ProptestConfig::default()
    })]

    #[test]
    fn invariants_hold_a(ops in prop::collection::vec(op(), 1..40)) { run_sequence(&ops); }
    #[test]
    fn invariants_hold_b(ops in prop::collection::vec(op(), 1..40)) { run_sequence(&ops); }
    #[test]
    fn invariants_hold_c(ops in prop::collection::vec(op(), 1..40)) { run_sequence(&ops); }
    #[test]
    fn invariants_hold_d(ops in prop::collection::vec(op(), 1..40)) { run_sequence(&ops); }
}
