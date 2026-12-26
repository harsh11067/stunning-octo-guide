//! Random attacks on a shielded account. A thief holds the Ed25519 key, or
//! signs up the owner for plans that aren't what they seem, and markets change
//! their mind at any moment. The invariants are those of `docs/v3/DESIGN.md`.

use drill_market::{DrillMarket, DrillMarketClient, Mode};
use proptest::prelude::*;
use quanta_account_v2::{
    Bound, By, Call, Change, Grant, MandateParams, QueueKind, SessionKey, Shield,
};
use quanta_tests::{v2::*, Ed};
use soroban_sdk::{
    testutils::Address as _,
    token::{StellarAssetClient, TokenClient},
    vec as svec, Address, BytesN, IntoVal, Symbol, Vec as SVec,
};

fn raise(v: &V2, percent: u32, count: u32) {
    let s = Shield {
        known_only: true,
        trip_percent: percent,
        trip_count: count,
        witness: svec![&v.env],
        landing: false,
        guardian_code: svec![&v.env],
    };
    v.propose(v.cp(), By::Owner, Change::Shield(s)).unwrap();
}

fn clock() -> impl Strategy<Value = (u64, u32)> {
    (1..4 * DAY, prop_oneof![Just(5u64), Just(1), Just(50)]).prop_map(|(s, p)| (s, (s / p) as u32))
}

// ---- the Ed25519 thief ------------------------------------------------------

#[derive(Clone, Copy, Debug)]
enum Theft {
    Pay(usize, bool, i128),
    Queue(usize, i128),
    QueueAsOwner(usize, i128),
    Open(u64),
    Confirm(u64, bool),
    Trust(usize),
    TakeShieldDown,
    TwoKeysOff,
    Apply(u64),
    Session,
    Stop,
    Unfreeze,
    /// The owner is alive, pays people and looks at nothing.
    OwnerPays(i128),
    Wait(u64, u32),
}

fn theft() -> impl Strategy<Value = Theft> {
    use Theft::*;
    let to = || 0..3usize;
    let id = || 0..12u64;
    prop_oneof![
        6 => (to(), any::<bool>(), 1..120i128).prop_map(|(t, s, n)| Pay(t, s, n)),
        6 => (to(), 1..2_000i128).prop_map(|(t, n)| Queue(t, n)),
        2 => (to(), 1..2_000i128).prop_map(|(t, n)| QueueAsOwner(t, n)),
        8 => id().prop_map(Open),
        3 => (id(), any::<bool>()).prop_map(|(i, o)| Confirm(i, o)),
        1 => to().prop_map(Trust),
        1 => Just(TakeShieldDown),
        1 => Just(TwoKeysOff),
        2 => id().prop_map(Apply),
        1 => Just(Session),
        1 => Just(Stop),
        1 => Just(Unfreeze),
        2 => (1..50i128).prop_map(OwnerPays),
        6 => clock().prop_map(|(s, l)| Wait(s, l)),
    ]
}

/// Whatever he does, for however long, while nobody looks: whoever wasn't paid
/// by a colder key before gets nothing.
fn quiet_thief(steps: &[Theft]) {
    let v = V2::armed();
    // A session he has stolen as well.
    let hot = Ed::new(9);
    let p = v.session(SessionKey::Ed25519(hot.pk(&v.env)), BUDGET, 90 * DAY);
    v.own(v.cp(), "add_session", (p,)).unwrap();
    raise(&v, 0, 0);
    let friend = Address::generate(&v.env);
    let strangers = [
        v.thief.clone(),
        Address::generate(&v.env),
        Address::generate(&v.env),
    ];
    for s in steps {
        match *s {
            Theft::Pay(t, session, n) => {
                let k = if session { K::S(0, &hot) } else { v.c() };
                assert!(v.pay(k, &strangers[t], n).is_err());
            }
            Theft::Queue(t, n) => {
                let _ = v.queue(v.c(), By::Classical, &strangers[t], n);
            }
            Theft::QueueAsOwner(t, n) => {
                assert!(v.queue(v.c(), By::Owner, &strangers[t], n).is_err());
            }
            Theft::Open(id) => {
                let _ = v.open(id);
            }
            Theft::Confirm(id, owner) => {
                let by = if owner { By::Owner } else { By::Classical };
                let _ = v.own(v.c(), "confirm", (by, id));
            }
            Theft::Trust(t) => {
                let c = Change::Trust(strangers[t].clone());
                assert!(v.propose(v.c(), By::Owner, c.clone()).is_err());
                assert!(v.propose(v.c(), By::Classical, c).is_err());
            }
            Theft::TakeShieldDown => {
                let s = Shield {
                    known_only: false,
                    ..v.client().shield().unwrap()
                };
                assert!(v.propose(v.c(), By::Owner, Change::Shield(s)).is_err());
            }
            Theft::TwoKeysOff => {
                let _ = v.propose(v.c(), By::Owner, Change::TwoKeys(false));
            }
            Theft::Apply(id) => {
                let _ = v.apply(id);
            }
            Theft::Session => {
                let p = v.session(SessionKey::Ed25519(hot.pk(&v.env)), BUDGET, 9 * DAY);
                assert!(v.own(v.c(), "add_session", (p,)).is_err());
            }
            Theft::Stop => {
                let _ = v.own(v.c(), "stop", (By::Classical,));
            }
            Theft::Unfreeze => {
                let _ = v.own(v.c(), "unfreeze", (By::Classical,));
            }
            Theft::OwnerPays(n) => {
                if v.queue(v.p(), By::Owner, &friend, n).is_ok() {
                    v.advance(DAY);
                    let id = v.client().queue().last().map(|i| i.id);
                    id.map(|id| v.open(id));
                }
            }
            Theft::Wait(s, l) => v.clocks(s, l),
        }
        for x in &strangers {
            assert_eq!(v.balance(x), 0, "after {s:?}");
            assert!(!v.client().knows(x));
        }
    }
}

// ---- plans that aren't what they seem ---------------------------------------

#[derive(Clone, Copy, Debug)]
struct Trick {
    /// What the call is about, and what the sub-authorizations allow.
    amount: i128,
    grants: [i128; 2],
    grant_other: Option<i128>,
    out: i128,
    into: i128,
    name_token: bool,
    calls: usize,
    /// What the market does when it counts.
    mode: u8,
    queued: bool,
}

fn trick() -> impl Strategy<Value = Trick> {
    let n = || prop_oneof![3 => 0..60i128, 1 => 0..3_000i128];
    (
        n(),
        [n(), n()],
        proptest::option::weighted(0.3, n()),
        n(),
        n(),
        any::<bool>(),
        1..4usize,
        0..3u8,
        proptest::bool::weighted(0.3),
    )
        .prop_map(
            |(amount, mut grants, grant_other, out, into, name_token, calls, mode, queued)| {
                // Mostly plans that could work, or every one would fail early.
                if grants[1] % 3 != 0 {
                    grants[0] = if mode == 2 { 2 * amount } else { amount };
                }
                let out = if out % 2 == 0 {
                    amount * calls as i128
                } else {
                    out
                };
                Trick {
                    amount,
                    grants,
                    grant_other,
                    out,
                    into,
                    name_token,
                    calls,
                    mode,
                    queued,
                }
            },
        )
}

/// Either nothing happened, or what happened is within what was signed and
/// within the budget.
fn plans_keep_their_word(tricks: &[Trick]) {
    let v = V2::armed();
    raise(&v, 0, 0);
    let env = &v.env;
    let market = env.register(DrillMarket, ());
    let (a, b) = (v.token(), v.w.other_token.clone());
    for t in [&a, &b] {
        let mint = StellarAssetClient::new(env, t);
        mint.mock_all_auths().mint(&market, &FUNDS);
    }
    env.set_auths(&[]);
    // Make the market known, so that plans may run at once.
    let id = v.queued(v.p(), By::Owner, &market, 1);
    v.advance(DAY);
    v.open(id).unwrap();
    let has = |t: &Address| TokenClient::new(env, t).balance(&v.acct);
    let pull = |t: &Address, n: i128| Grant {
        contract: t.clone(),
        func: Symbol::new(env, "transfer"),
        args: (v.acct.clone(), market.clone(), n).into_val(env),
        grants: svec![env],
    };
    let mut worked = 0;
    for t in tricks {
        let mut g = svec![env, pull(&a, t.grants[0])];
        if let Some(n) = t.grant_other {
            g.push_back(pull(&b, n));
        }
        let call = Call {
            contract: market.clone(),
            func: Symbol::new(env, "swap"),
            args: (v.acct.clone(), a.clone(), b.clone(), t.amount).into_val(env),
            grants: g,
        };
        let calls = (0..t.calls).fold(SVec::new(env), |mut l, _| {
            l.push_back(call.clone());
            l
        });
        let mut bounds = svec![
            env,
            Bound {
                asset: a.clone(),
                min_change: -t.out
            }
        ];
        if t.name_token {
            bounds.push_back(Bound {
                asset: b.clone(),
                min_change: t.into,
            });
        }
        let mode = [Mode::Honest, Mode::Keeps, Mode::Greedy][t.mode as usize];
        let turn = |m: Mode| DrillMarketClient::new(env, &market).turn(&m);
        let left = v.client().at_risk_now().get(0).unwrap().per_day;
        let (before_a, before_b) = (has(&a), has(&b));
        let ok = if t.queued {
            turn(Mode::Honest);
            let filed = v.own(v.cp(), "queue_execute", (calls, bounds)).is_ok();
            let item = v.client().queue().last();
            turn(mode);
            v.advance(3 * DAY);
            filed && v.open(item.unwrap().id).is_ok()
        } else {
            turn(mode);
            v.own(v.cp(), "execute", (calls, bounds)).is_ok()
        };
        let (da, db) = (has(&a) - before_a, has(&b) - before_b);
        if ok {
            worked += 1;
            assert!(da >= -t.out, "{t:?}: {da}");
            let least = if t.name_token { t.into } else { i128::MIN };
            assert!(db >= least, "{t:?}: {db}");
            // The other token has no budget, so unless it was named nothing
            // could be granted, and it can't have shrunk.
            assert!(db >= 0, "{t:?}: {db}");
            assert!(t.queued || -da <= left, "{t:?}: {da} of {left}");
        } else {
            assert_eq!((da, db), (0, 0), "{t:?}");
        }
        v.advance(DAY / 3);
        if v.client().queue().len() > 10 {
            v.own(v.p(), "stop", (By::Owner,)).unwrap();
            v.advance(2 * DAY);
        }
    }
    println!("{worked} of {} plans ran", tricks.len());
}

// ---- a stolen agent key, and the breaker ------------------------------------

/// An agent under foreign control pays whom it may, as much as it may.
fn stolen_mandate(steps: &[(usize, i128, u64)]) {
    let v = V2::armed();
    raise(&v, 60, 0);
    let (key, shop) = (Ed::new(60), v.haven.clone());
    let env = &v.env;
    let hash = {
        use soroban_sdk::{xdr::ToXdr, Bytes};
        let mut b = Bytes::from_slice(env, b"QSMK");
        b.append(&v.acct.clone().to_xdr(env));
        b.append(&SessionKey::Ed25519(key.pk(env)).to_xdr(env));
        env.crypto().sha256(&b).to_bytes()
    };
    let p = MandateParams {
        key_hash: hash,
        tag: BytesN::from_array(env, &[7; 32]),
        purpose: BytesN::from_array(env, &[8; 32]),
        payees: svec![env, shop.clone()],
        calls: svec![env],
        limits: svec![
            env,
            quanta_account_v2::Allowance {
                token: v.token(),
                per_day: 30,
                each: 12,
            }
        ],
        ttl_secs: 40 * DAY,
    };
    v.propose(v.cp(), By::Owner, Change::Mandate(p)).unwrap();
    let start = v.balance(&shop);
    let mut paid: Vec<(u64, i128)> = vec![];
    for &(to, n, wait) in steps {
        let to = [&shop, &v.thief, &v.w.sink][to];
        let ok = v.pay(K::M(0, &key), to, n).is_ok();
        if ok {
            assert!(*to == shop && n <= 12);
            // The rest after the first use.
            if let [first] = paid[..] {
                assert!(v.now() - first.0 >= 11);
            }
            paid.push((v.now(), n));
        }
        let today = paid.iter().filter(|p| v.now() - p.0 < DAY);
        // A budget window starts at the first payment in it, so two of them
        // can touch.
        assert!(today.map(|p| p.1).sum::<i128>() <= 2 * 30);
        v.advance(wait);
    }
    let sum: i128 = paid.iter().map(|p| p.1).sum();
    assert_eq!(v.balance(&shop) - start, sum);
    assert_eq!(v.balance(&v.thief), 0);
}

/// With the breaker at P percent, what leaves in one day is less than P
/// percent of the budget plus one payment.
fn breaker(percent: u32, count: u32, steps: &[(i128, u64)]) {
    let v = V2::armed();
    let s = Shield {
        known_only: false,
        trip_percent: percent,
        trip_count: count,
        witness: svec![&v.env],
        landing: false,
        guardian_code: svec![&v.env],
    };
    v.propose(v.cp(), By::Owner, Change::Shield(s)).unwrap();
    let mut tripped_at: Option<u64> = None;
    let mut day = (v.now(), 0i128);
    for &(n, wait) in steps {
        if v.now() - day.0 >= DAY {
            day = (v.now(), 0);
        }
        let ok = v.pay(v.c(), &v.thief, n).is_ok();
        if let Some(t) = tripped_at.filter(|t| v.now() - t < DAY) {
            assert!(!ok, "paid {} s after it tripped", v.now() - t);
        }
        if ok {
            if day.1 == 0 {
                day.0 = v.now();
            }
            assert!(day.1 * 100 < BUDGET * percent as i128);
            day.1 += n;
            if !v.client().breaker().until.reached(&v.env) {
                tripped_at = Some(v.now());
            }
        }
        v.advance(wait);
    }
}

// ---- the queue --------------------------------------------------------------

/// An `M…` address is put together from its parts exactly as SEP-23 says.
fn numbers(id: u64, seed: u8) {
    use soroban_sdk::{
        address_payload::AddressPayload, testutils::MuxedAddress as _, MuxedAddress,
    };
    let v = V2::armed();
    let env = &v.env;
    let key = AddressPayload::AccountIdPublicKeyEd25519(Ed::new(seed).pk(env));
    let base = Address::from_payload(env, key);
    let got = quanta_account_v2::muxed_address(env, &base, id).unwrap();
    assert_eq!(got, MuxedAddress::new(base, id));
    let _ = QueueKind::TransferId(id);
}

fn deep(normal: u32) -> ProptestConfig {
    let cases = std::env::var("PROPTEST_CASES")
        .ok()
        .and_then(|n| n.parse().ok())
        .unwrap_or(normal);
    ProptestConfig {
        cases,
        failure_persistence: None,
        ..ProptestConfig::default()
    }
}

proptest! {
    #![proptest_config(deep(48))]
    #[test]
    fn the_quiet_thief_never_gets_anything(s in prop::collection::vec(theft(), 10..45)) {
        quiet_thief(&s);
    }
    #[test]
    fn a_plan_does_what_was_signed_or_nothing(t in prop::collection::vec(trick(), 4..14)) {
        plans_keep_their_word(&t);
    }
    #[test]
    fn a_stolen_mandate_only_does_its_job(
        s in prop::collection::vec((0..3usize, 1..20i128, prop_oneof![1..20u64, 1..500u64]), 5..40)
    ) {
        stolen_mandate(&s);
    }
    #[test]
    fn the_breaker_bounds_the_damage(
        p in 10..=100u32,
        s in prop::collection::vec((1..40i128, prop_oneof![1..30u64, 1..1_500u64]), 5..40)
    ) {
        breaker(p, 0, &s);
    }
    #[test]
    fn numbered_addresses_are_encoded_right(id in any::<u64>(), seed in any::<u8>()) {
        numbers(id, seed);
    }
}
