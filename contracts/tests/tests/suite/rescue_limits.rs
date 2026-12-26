//! The exact numbers of v2: every delay, limit and threshold, on both sides of
//! its edge.

use crate::fails2;
use quanta_account_v2::{
    delay_days,
    shared::Phase,
    shared_v2::{can, Cap, GuardianSet, Helper, ReleasePolicy, Ring, Tier, When},
    Approver, By, Change, Config, QuantaError, MAX_BUDGETS, MAX_CANARIES, MAX_GUARDIANS,
    MAX_HELPERS, MAX_PENDING, MAX_TRUSTED,
};
use quanta_tests::{register_canary, v2::*, Ed, Pq, Wots};
use soroban_sdk::{
    address_payload::AddressPayload,
    testutils::{storage::Instance as _, Address as _},
    vec, Address, BytesN, Env, IntoVal,
};

#[test]
fn every_change_waits_as_long_as_the_table_says() {
    let v = V2::armed();
    let env = &v.env;
    let who = v.thief.clone();
    let hash = BytesN::from_array(env, &[1; 32]);
    let slow = [Some(14), Some(7), Some(3)];
    let key = [Some(7), None, None];
    let small = [Some(3), Some(2), Some(1)];
    let table = [
        (Change::Haven(who.clone()), slow),
        (Change::ReleasePolicy(ReleasePolicy::any(env)), slow),
        (Change::Follow(Ring::Stable), slow),
        (Change::UnpinTo(hash.clone()), slow),
        (Change::Canaries(vec![env]), slow),
        (Change::Sunset(1), slow),
        (Change::TwoKeys(false), slow),
        (
            Change::Guardians(guardian_set(&v.w, &[0], 1)),
            [Some(7), None, Some(1)],
        ),
        (Change::OwnerKey(v.pq.key_ref(env)), key),
        (Change::BreakGlass(hash), key),
        (Change::Budget(v.cap(1)), small),
        (Change::Trust(who.clone()), small),
        (Change::Untrust(who), small),
        (Change::Helpers(vec![env]), small),
    ];
    for (change, days) in table {
        assert_eq!(TIERS.map(|t| delay_days(&change, t)), days, "{change:?}");
        for hot in [Tier::Session, Tier::Classical] {
            assert_eq!(delay_days(&change, hot), None);
        }
    }
}

#[test]
fn a_delay_starts_where_its_band_starts() {
    let v = V2::armed();
    let wait = |amount| {
        let id = v.queued(v.p(), By::Owner, &v.thief, amount);
        let q = v.client().queue().last().unwrap();
        assert_eq!(
            q.expires,
            When::after(&v.env, q.ready.secs - v.now() + 7 * DAY)
        );
        v.own(v.p(), "cancel", (By::Owner, id)).unwrap();
        q.ready.secs - v.now()
    };
    assert_eq!(wait(10 * BUDGET), DAY / 4);
    assert_eq!(wait(10 * BUDGET + 1), DAY);
    assert_eq!(wait(FUNDS / 2), DAY);
    assert_eq!(wait(FUNDS / 2 + 1), 3 * DAY);
    // Another token doesn't count.
    v.queued(v.p(), By::Owner, &v.thief, 10 * BUDGET);
    let other = (By::Owner, v.w.other_token.clone(), v.thief.clone(), 1i128);
    v.own(v.p(), "queue_transfer", other).unwrap();
    v.own(
        v.p(),
        "cancel",
        (By::Owner, v.client().queue().first().unwrap().id),
    )
    .unwrap();
    assert_eq!(wait(10 * BUDGET), DAY / 4);
}

#[test]
fn a_freeze_lasts_as_long_as_its_key_is_cold() {
    let days = |freeze: &dyn Fn(&V2)| {
        let v = V2::armed();
        freeze(&v);
        let f = v.client().config().freeze;
        assert_eq!(f.liftable, When::after(&v.env, DAY.div_ceil(24)));
        assert_eq!((f.until.secs - v.now()) % DAY, 0);
        ((f.until.secs - v.now()) / DAY, f.tier)
    };
    assert_eq!(
        days(&|v| {
            v.own(v.c(), "freeze", (By::Classical,)).unwrap();
        }),
        (1, Tier::Classical)
    );
    assert_eq!(
        days(&|v| {
            v.own(v.p(), "freeze", (By::Owner,)).unwrap();
        }),
        (1, Tier::Owner)
    );
    assert_eq!(
        days(&|v| {
            v.guarded(&[1], "freeze", (v.by_guardians(&[1]),)).unwrap();
        }),
        (1, Tier::Classical)
    );
    assert_eq!(
        days(&|v| {
            v.guarded(&[0, 1], "freeze", (v.by_guardians(&[0, 1]),))
                .unwrap();
        }),
        (7, Tier::Guardians)
    );
}

#[test]
fn a_colder_freeze_replaces_a_hotter_one_and_not_the_other_way_round() {
    let v = V2::armed();
    let until = || v.client().config().freeze.until.secs - v.now();
    let quorum = || v.guarded(&[0, 1], "freeze", (v.by_guardians(&[0, 1]),));
    v.own(v.p(), "freeze", (By::Owner,)).unwrap();
    quorum().unwrap();
    assert_eq!(until(), 7 * DAY);
    v.own(v.p(), "freeze", (By::Owner,)).unwrap();
    assert_eq!(until(), 7 * DAY);
    // The same tier may start over.
    v.advance(DAY);
    quorum().unwrap();
    assert_eq!(until(), 7 * DAY);
    // Once it is over, the owner's counts again.
    v.advance(7 * DAY);
    v.own(v.p(), "freeze", (By::Owner,)).unwrap();
    assert_eq!(until(), DAY);
}

/// Three days apart is no fight. A fight closes the account for thirty.
#[test]
fn a_fight_needs_both_sides_within_three_days() {
    for (gap, fight) in [(3 * DAY - 1, true), (3 * DAY, false)] {
        for veto_first in [true, false] {
            let v = V2::post_quantum();
            let guardians = || v.by_guardians(&[0, 1]);
            let veto = || {
                v.recover(&[0, 1], &Pq::new(8), None).unwrap();
                v.own(v.p(), "recovery_veto", ()).unwrap();
            };
            let undo = || {
                let id = v.queued(v.p(), By::Owner, &v.thief, 5);
                v.guarded(&[0, 1], "cancel", (guardians(), id)).unwrap();
            };
            if veto_first {
                veto();
                v.advance(gap);
                undo();
            } else {
                undo();
                v.advance(gap);
                veto();
            }
            let until = v.client().config().contested_until;
            assert_eq!(until != When::PAST, fight, "{gap} {veto_first}");
            if fight {
                assert_eq!(until, When::after(&v.env, 30 * DAY));
                v.advance(30 * DAY - 1);
                fails2!(v.queue(v.p(), By::Owner, &v.thief, 1), Contested);
                v.advance(1);
                v.queue(v.p(), By::Owner, &v.thief, 1).unwrap();
            }
        }
    }
}

/// Whoever lost the key loses everything signed with it, sessions included.
#[test]
fn a_takeover_voids_what_was_signed_before() {
    let v = V2::armed();
    let epochs = |c: Config| (c.classical_epoch, c.owner_epoch);
    v.own(v.p(), "bump_epoch", (By::Owner,)).unwrap();
    let before = epochs(v.client().config());
    assert_eq!(before, (1, 1));
    v.recover(&[0, 1], &Pq::new(8), None).unwrap();
    v.advance(2 * DAY);
    v.anyone("recovery_execute", ()).unwrap();
    assert_eq!(epochs(v.client().config()), (2, 2));
    v.breakglass(&v.sheet, &Pq::new(9), &Wots::new(6)).unwrap();
    assert_eq!(epochs(v.client().config()), (3, 3));
    assert_eq!(v.client().phase(), Phase::PostQuantum);
}

#[test]
fn lists_are_bounded_and_exactly_full_is_fine() {
    let v = V2::armed();
    let env = &v.env;
    let propose = |c| v.propose(v.cp(), By::Owner, c);
    let some = || Address::generate(env);

    let helpers = |n: u32, bits: u32| {
        let mut l = vec![env];
        (0..n).for_each(|_| {
            l.push_back(Helper {
                who: some(),
                can: bits,
            })
        });
        Change::Helpers(l)
    };
    propose(helpers(MAX_HELPERS, can::ALL)).unwrap();
    fails2!(propose(helpers(MAX_HELPERS + 1, can::ALL)), InvalidConfig);
    fails2!(propose(helpers(1, 0)), InvalidConfig);

    let canaries = |n: u32| {
        let mut l = v.client().config().canaries;
        while l.len() < n {
            l.push_back(v.w.canary.clone());
        }
        Change::Canaries(l)
    };
    propose(canaries(MAX_CANARIES)).unwrap();
    fails2!(propose(canaries(MAX_CANARIES + 1)), InvalidConfig);

    let waiting = v.client().pending().len();
    for _ in waiting..MAX_PENDING {
        propose(Change::Trust(some())).unwrap();
    }
    fails2!(propose(Change::Trust(some())), QueueFull);
}

#[test]
fn eight_trusted_addresses_and_eight_budgets() {
    let v = V2::armed();
    let env = &v.env;
    let settle = |c| {
        v.propose(v.cp(), By::Owner, c).unwrap();
        let id = v.client().pending().last().unwrap().id;
        v.advance(3 * DAY);
        v.apply(id).unwrap();
    };
    let first = Address::generate(env);
    settle(Change::Trust(first.clone()));
    for _ in 1..MAX_TRUSTED {
        settle(Change::Trust(Address::generate(env)));
    }
    let one_more = Change::Trust(Address::generate(env));
    fails2!(v.propose(v.cp(), By::Owner, one_more), InvalidConfig);
    settle(Change::Trust(first.clone())); // already there, so it takes no room
    assert_eq!(v.client().config().trusted.len(), MAX_TRUSTED);
    v.propose(v.cp(), By::Owner, Change::Untrust(first.clone()))
        .unwrap();
    assert!(!v.client().config().trusted.contains(&first));

    let budget = |token| Change::Budget(quanta_account_v2::shared_v2::Cap { token, per_day: 7 });
    for n in 1..MAX_BUDGETS {
        settle(budget(Address::generate(env)));
        let b = v.client().budgets().last().unwrap();
        assert_eq!((b.per_day, b.spent), (7, 0));
        assert_eq!(b.resets, When::after(env, DAY));
        assert_eq!(v.client().budgets().len(), n + 1);
    }
    v.propose(v.cp(), By::Owner, budget(Address::generate(env)))
        .unwrap();
    v.advance(3 * DAY);
    let id = v.client().pending().last().unwrap().id;
    fails2!(v.apply(id), InvalidConfig);
}

#[test]
fn ten_guardians_and_a_delay_unless_there_are_none() {
    let v = V2::armed();
    let env = &v.env;
    let set = |n: u32, threshold, delay_days| {
        let mut commitments = vec![env];
        (0..n).for_each(|i| commitments.push_back(BytesN::from_array(env, &[i as u8; 32])));
        Change::Guardians(GuardianSet {
            commitments,
            threshold,
            delay_days,
        })
    };
    let propose = |c| v.propose(v.cp(), By::Owner, c);
    propose(set(MAX_GUARDIANS, MAX_GUARDIANS, 1)).unwrap();
    propose(set(0, 0, 0)).unwrap();
    for bad in [
        set(MAX_GUARDIANS + 1, 1, 1),
        set(2, 3, 1),
        set(2, 0, 1),
        set(0, 1, 1),
        set(2, 1, 0),
    ] {
        fails2!(propose(bad), InvalidConfig);
    }
}

/// A `G...` guardian signs with Ed25519. Once that is broken, a thief could forge
/// the approvals, so they stop counting, also for a recovery that began before.
#[test]
fn ed25519_guardians_stop_counting_once_the_canary_trips() {
    let g = |env: &Env, s: u8| {
        let key = AddressPayload::AccountIdPublicKeyEd25519(Ed::new(s).pk(env));
        Approver {
            guardian: Address::from_payload(env, key),
            salt: salt(env, s as usize),
        }
    };
    let v = V2::build(None, |w, i| {
        let env = &w.env;
        let mut set = guardian_set(w, &[0, 1], 2);
        for a in [g(env, 71), g(env, 72)] {
            set.commitments
                .push_back(commitment(env, &a.guardian, &a.salt));
        }
        i.guardians = set;
    });
    let new = Pq::new(3);
    let (key, pop) = (new.key_ref(&v.env), new.pop(&v.env, &v.acct));
    let classic = vec![&v.env, g(&v.env, 71), g(&v.env, 72)];
    let mixed = vec![&v.env, v.approver(0), g(&v.env, 71)];
    let begin = |list| v.client().try_recovery_initiate(list, &key, &pop, &None);
    let denied = Err(Ok(QuantaError::ClassicalGuardian));
    v.env.mock_all_auths();
    begin(&classic).unwrap().unwrap();
    v.w.trip_canary();
    v.advance(2 * DAY);
    assert_eq!(v.client().try_recovery_execute(), denied);
    assert_eq!(begin(&classic), denied);
    // One forged voice is one too many.
    assert_eq!(begin(&mixed), denied);
    v.env.set_auths(&[]);
    // Guardians that are contracts may use any scheme, and still count.
    v.recover(&[0, 1], &new, None).unwrap();
}

#[test]
fn a_release_policy_has_eight_auditors_at_most_and_never_asks_for_more_than_it_has() {
    let v = V2::armed();
    let policy = |auditors: u32, min_auditors| {
        let mut p = ReleasePolicy::any(&v.env);
        (0..auditors).for_each(|_| p.auditors.push_back(Address::generate(&v.env)));
        p.min_auditors = min_auditors;
        Change::ReleasePolicy(p)
    };
    let propose = |c| v.propose(v.cp(), By::Owner, c);
    propose(policy(8, 8)).unwrap();
    propose(policy(1, 1)).unwrap();
    fails2!(propose(policy(9, 1)), InvalidConfig);
    fails2!(propose(policy(2, 3)), InvalidConfig);
}

#[test]
fn an_account_is_born_with_eight_budgets_at_most() {
    let born = |n: u32| {
        let build = || {
            V2::build(None, |w, i| {
                for _ in 1..n {
                    let token = Address::generate(&w.env);
                    i.budgets.push_back(Cap { token, per_day: 1 });
                }
            })
        };
        let v = std::panic::catch_unwind(std::panic::AssertUnwindSafe(build));
        v.map(|v| v.client().budgets().len()).ok()
    };
    assert_eq!(born(MAX_BUDGETS), Some(MAX_BUDGETS));
    assert_eq!(born(MAX_BUDGETS + 1), None);
}

/// More alarms make an account safer, so they need no waiting. Fewer don't.
#[test]
fn a_canary_is_added_at_once_and_removed_slowly() {
    let v = V2::armed();
    let env = &v.env;
    let (old, new) = (
        v.w.canary.clone(),
        register_canary(env, &Ed::new(30), &v.token()),
    );
    let propose = |list| {
        v.propose(v.cp(), By::Owner, Change::Canaries(list))
            .unwrap()
    };
    let both = vec![env, old, new.clone()];
    propose(both.clone());
    assert_eq!(v.client().config().canaries, both);
    propose(vec![env, new]);
    assert_eq!(v.client().config().canaries, both);
    assert_eq!(v.client().pending().len(), 1);
}

/// The mistake shows when it is made, not two weeks later.
#[test]
fn an_account_without_a_registry_cannot_even_ask_to_follow_one() {
    let v = V2::armed();
    assert_eq!(v.client().config().registry, None);
    let follow = Change::Follow(Ring::Stable);
    fails2!(v.propose(v.cp(), By::Owner, follow), InvalidConfig);
    assert_eq!(v.client().pending().len(), 0);
}

#[test]
fn a_change_stays_open_for_a_week_after_its_delay() {
    let v = V2::armed();
    // The sunset it already has is no later one.
    let same = v.client().config().classical_sunset.unwrap();
    v.propose(v.cp(), By::Owner, Change::Sunset(same)).unwrap();
    assert_eq!(v.client().pending().len(), 0);
    v.propose(v.cp(), By::Owner, Change::Haven(v.thief.clone()))
        .unwrap();
    let p = v.client().pending().last().unwrap();
    assert_eq!(p.ready, When::after(&v.env, 14 * DAY));
    assert_eq!(p.expires, When::after(&v.env, 21 * DAY));
}

#[test]
fn anyone_can_pay_the_rent_of_an_account() {
    let v = V2::armed();
    const DAYS: u32 = 17_280;
    let ttl = || {
        v.env
            .as_contract(&v.acct, || v.env.storage().instance().get_ttl())
    };
    let pay = || {
        v.client().sync_canaries();
        ttl()
    };
    let full = pay();
    assert!(full >= 100 * DAYS, "{full}");
    v.clocks(5, full - 1);
    assert_eq!(ttl(), 1);
    assert_eq!(pay(), full);
}

/// It is a one-time key, so a slow owner must not have to sign twice.
#[test]
fn a_sheet_signature_lasts_a_week() {
    let v = V2::armed();
    let (new, next) = (Pq::new(8), Wots::new(6));
    let args = (
        new.key_ref(&v.env),
        new.pop(&v.env, &v.acct),
        next.root_n(&v.env),
        None::<Change>,
    )
        .into_val(&v.env);
    let ctx = vec![&v.env, v.w.ctx(&v.acct, "breakglass_rotate", args)];
    let at = |secs| {
        let sig = v.sign_as(K::B(&v.sheet), &[1; 32], 0, v.now() + secs);
        v.check_sig(&[1; 32], sig, &ctx)
    };
    // Real days, however fast this account's own clock runs.
    at(7 * 86_400).unwrap();
    assert_eq!(
        at(7 * 86_400 + 1),
        Err(crate::code2(QuantaError::ValidityTooLong).unwrap())
    );
}

/// A policy is stricter only if no part of it gives way.
#[test]
fn one_softer_rule_makes_the_whole_policy_wait() {
    type Edit = fn(&mut ReleasePolicy, &V2);
    let instant = |edit: Edit| {
        let v = V2::build(None, |w, i| {
            i.release_policy = ReleasePolicy {
                min_notice_secs: 100,
                auditors: vec![&w.env, w.sink.clone(), w.canary.clone()],
                min_auditors: 1,
                require_rollback_safe: true,
                max_deny_to_allow: 5,
            }
        });
        let old = v.client().config().release_policy;
        let mut new = old.clone();
        edit(&mut new, &v);
        v.propose(v.cp(), By::Owner, Change::ReleasePolicy(new.clone()))
            .unwrap();
        let waits = v.client().pending().len() == 1;
        let now = v.client().config().release_policy;
        assert_eq!(now, if waits { old } else { new });
        !waits
    };
    let softer: [Edit; 5] = [
        |p, _| p.min_notice_secs = 99,
        |p, _| p.min_auditors = 0,
        |p, v| p.auditors.push_back(v.thief.clone()),
        |p, _| p.require_rollback_safe = false,
        |p, _| p.max_deny_to_allow = 6,
    ];
    assert_eq!(softer.map(instant), [false; 5]);
    let stricter: [Edit; 5] = [
        |_, _| {},
        |p, _| p.min_notice_secs = 101,
        |p, _| p.min_auditors = 2,
        |p, _| p.auditors = p.auditors.slice(1..),
        |p, _| p.max_deny_to_allow = 4,
    ];
    assert_eq!(stricter.map(instant), [true; 5]);
}

/// Waiting money and pending changes must not be archived while they wait.
#[test]
fn what_waits_stays_on_the_ledger() {
    let v = V2::armed();
    v.queued(v.p(), By::Owner, &v.thief, 5);
    v.propose(v.cp(), By::Owner, Change::Trust(v.thief.clone()))
        .unwrap();
    v.recover(&[0, 1], &Pq::new(8), None).unwrap();
    v.env.as_contract(&v.acct, || {
        use soroban_sdk::testutils::storage::Persistent as _;
        for key in ["Queue", "Pending", "Recovery"] {
            let key = (soroban_sdk::Symbol::new(&v.env, key),);
            let ttl = v.env.storage().persistent().get_ttl(&key);
            assert_eq!(ttl, 120 * 17_280, "{key:?}");
        }
    });
}
