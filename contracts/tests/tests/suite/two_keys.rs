//! Two-key mode: money goes to an unknown address only if two different keys
//! want it. If nobody watches and nobody answers, it stays where it is.

use crate::{code2, fails2, E2};
use quanta_account_v2::{shared_v2::Tier, By, Change, SessionKey};
use quanta_tests::{v2::*, Ed, Pq};
use soroban_sdk::{vec, IntoVal};

fn careful(v: V2) -> V2 {
    let key = match v.client().config().classical {
        Some(_) => v.cp(),
        None => v.p(),
    };
    v.propose(key, By::Owner, Change::TwoKeys(true)).unwrap();
    assert!(
        v.client().config().two_keys,
        "more caution needs no waiting"
    );
    assert_eq!(v.client().pending().len(), 0);
    v
}
fn confirm(v: &V2, k: K, by: By, id: u64) -> quanta_tests::CallResult {
    v.own(k, "confirm", (by, id))
}

/// Nobody freezes, nobody cancels, no watchtower runs, for weeks.
#[test]
fn a_thief_with_the_ed25519_key_gets_nothing_while_everybody_sleeps() {
    let v = careful(V2::armed());
    let before = v.mine();
    let ctx = vec![&v.env, v.transfer_ctx(1)];
    assert_eq!(v.check(v.c(), &ctx).err(), code2(E2::UseQueue));
    let id = v.queued(v.c(), By::Classical, &v.thief, 1);
    for _ in 0..7 {
        v.advance(DAY);
        fails2!(v.open(id), NotConfirmed);
    }
    fails2!(confirm(&v, v.c(), By::Classical, id), NotAllowedForTier);
    v.advance(DAY);
    assert!(v.open(id).is_err(), "it ran out");
    assert_eq!((v.mine(), v.balance(&v.thief)), (before, 0));
}

#[test]
fn a_second_key_lets_it_go_but_not_any_sooner() {
    let v = careful(V2::armed());
    // The owner's own key still pays small amounts at once.
    v.pay(v.p(), &v.thief, 1).unwrap();
    let pairs = [
        (v.c(), By::Classical, v.p(), By::Owner),
        (v.p(), By::Owner, v.c(), By::Classical),
    ];
    for (k, by, k2, by2) in pairs {
        let id = v.queued(k, by.clone(), &v.thief, 5);
        fails2!(confirm(&v, k, by, id), NotAllowedForTier);
        confirm(&v, k2, by2, id).unwrap();
        assert!(v.client().queue().last().unwrap().confirmed);
        fails2!(v.open(id), QueueNotReady);
        v.advance(DAY);
        v.open(id).unwrap();
    }
    assert_eq!(v.balance(&v.thief), 11);
    fails2!(confirm(&v, v.p(), By::Owner, 99), NotFound);
}

#[test]
fn guardians_are_a_second_key_too() {
    let v = careful(V2::armed());
    let id = v.queued(v.p(), By::Owner, &v.thief, 5);
    let by = v.by_guardians(&[0, 1]);
    v.guarded(&[0, 1], "confirm", (by.clone(), id)).unwrap();
    v.advance(DAY);
    v.open(id).unwrap();
    // To vouch for a payment is to agree to it.
    let id = v.queued(v.p(), By::Owner, &v.thief, 5);
    v.guarded(&[0, 1], "release_early", (by, id)).unwrap();
    assert_eq!(v.balance(&v.thief), 10);
}

/// The owner named them long ago, so nobody is asked again.
#[test]
fn addresses_the_owner_knows_need_no_second_key() {
    let v = V2::armed();
    let friend = v.w.sink.clone();
    v.propose(v.cp(), By::Owner, Change::Trust(friend.clone()))
        .unwrap();
    v.advance(3 * DAY);
    v.apply(v.client().pending().last().unwrap().id).unwrap();
    let v = careful(v);
    let haven = v.client().config().haven.unwrap();
    for to in [friend, haven] {
        let id = v.queued(v.c(), By::Classical, &to, 5);
        v.advance(DAY);
        v.open(id).unwrap();
        assert_eq!(v.balance(&to), 5);
    }
}

/// The setting counts when the money leaves, so it also stops a payment that
/// was started before.
#[test]
fn switching_it_on_catches_what_is_already_waiting() {
    let v = V2::armed();
    let id = v.queued(v.c(), By::Classical, &v.thief, 5);
    let v = careful(v);
    v.advance(DAY);
    fails2!(v.open(id), NotConfirmed);
}

/// Whoever holds one key must not be able to argue the second one away quickly.
#[test]
fn one_key_needs_two_weeks_to_get_around_the_other() {
    let v = careful(V2::armed());
    let ways = [
        Change::TwoKeys(false),
        Change::Trust(v.thief.clone()),
        Change::Haven(v.thief.clone()),
        Change::Budget(v.cap(1_000_000)),
        Change::Guardians(v.client().guardians()),
    ];
    for c in ways {
        v.propose(v.cp(), By::Owner, c.clone()).unwrap();
        let p = v.client().pending().last().unwrap();
        assert_eq!(p.ready.secs, v.now() + 14 * DAY, "{c:?}");
    }
    // Guardians and the printed sheet aren't the key that was stolen.
    let args = (v.by_guardians(&[0, 1]), Change::TwoKeys(false));
    v.guarded(&[0, 1], "propose", args).unwrap();
    let p = v.client().pending().last().unwrap();
    assert_eq!((p.tier, p.ready.secs), (Tier::Guardians, v.now() + 7 * DAY));

    v.advance(14 * DAY);
    v.apply(v.client().pending().first().unwrap().id).unwrap();
    assert!(!v.client().config().two_keys);
    // Off again already: saying so changes nothing, and waits for nothing.
    let waiting = v.client().pending().len();
    v.propose(v.cp(), By::Owner, Change::TwoKeys(false))
        .unwrap();
    assert_eq!(v.client().pending().len(), waiting);
}

/// Two keys can't be asked of an account that has one.
#[test]
fn it_never_locks_the_money_in() {
    let alone = || {
        V2::build(None, |_, i| {
            i.guardians.commitments = soroban_sdk::Vec::new(i.guardians.commitments.env());
            i.guardians.threshold = 0;
            i.guardians.delay_days = 0;
        })
    };
    // With an Ed25519 key it works, but that key can't be dropped then.
    let v = careful(alone());
    v.own(v.cp(), "begin_migration", ()).unwrap();
    v.advance(30 * DAY);
    fails2!(v.own(v.cp(), "finalize_migration", ()), InvalidConfig);
    v.propose(v.cp(), By::Owner, Change::TwoKeys(false))
        .unwrap();
    v.advance(14 * DAY);
    v.apply(v.client().pending().first().unwrap().id).unwrap();
    v.own(v.cp(), "finalize_migration", ()).unwrap();
    // Now there is only one key, so it can't be switched on.
    let on = v.propose(v.p(), By::Owner, Change::TwoKeys(true));
    fails2!(on, InvalidConfig);

    let v = careful(V2::post_quantum());
    let mut none = v.client().guardians();
    none.commitments = vec![&v.env];
    none.threshold = 0;
    none.delay_days = 0;
    fails2!(
        v.propose(v.p(), By::Owner, Change::Guardians(none)),
        InvalidConfig
    );
}

/// Agreeing is half of paying, so it takes what paying takes.
#[test]
fn confirming_is_no_mere_protection() {
    let v = V2::hybrid();
    let args = (By::Owner, 1u64).into_val(&v.env);
    let ctx = vec![&v.env, v.w.ctx(&v.acct, "confirm", args)];
    assert_eq!(v.check(v.p(), &ctx).err(), code2(E2::InsufficientSignature));
    v.check(v.cp(), &ctx).unwrap();
}

/// `By::Classical` is what the caller says. A thief with the ML-DSA key alone
/// could else start a payment as the one key and agree to it as the other.
#[test]
fn one_key_cannot_pretend_to_be_two() {
    for v in [V2::armed(), V2::post_quantum()] {
        let v = careful(v);
        let before = v.mine();
        let id = v.queued(v.p(), By::Owner, &v.thief, 5);
        assert!(v.queue(v.p(), By::Classical, &v.thief, 5).is_err());
        assert!(confirm(&v, v.p(), By::Classical, id).is_err());
        let args = (By::Classical, id).into_val(&v.env);
        let ctx = vec![&v.env, v.w.ctx(&v.acct, "confirm", args)];
        assert_eq!(v.check(v.p(), &ctx).err(), code2(E2::InsufficientSignature));
        v.advance(DAY);
        fails2!(v.open(id), NotConfirmed);
        assert_eq!((v.mine(), v.balance(&v.thief)), (before, 0));
    }
    // To protect in the name of a hotter key is fine, and so are both keys.
    let v = careful(V2::armed());
    let id = v.queued(v.p(), By::Owner, &v.thief, 5);
    confirm(&v, v.cp(), By::Classical, id).unwrap();
    let id = v.queued(v.c(), By::Classical, &v.thief, 5);
    v.own(v.p(), "cancel", (By::Classical, id)).unwrap();
}

/// A session is a hot key like the others. The Ed25519 kind falls with Ed25519.
#[test]
fn only_a_post_quantum_session_pays_at_once() {
    let v = V2::armed();
    let (hot, safe) = (Ed::new(41), Pq::new(42));
    for key in [
        SessionKey::Ed25519(hot.pk(&v.env)),
        SessionKey::MlDsa(safe.key_ref(&v.env)),
    ] {
        let p = v.session(key, 50, DAY);
        v.own(v.cp(), "add_session", (p,)).unwrap();
    }
    let (old, new) = (K::S(0, &hot), K::Sp(1, &safe));
    v.pay(K::S(0, &hot), &v.thief, 1).unwrap();
    let v = careful(v);
    let ctx = vec![&v.env, v.transfer_ctx(1)];
    assert_eq!(v.check(old, &ctx).err(), code2(E2::UseQueue));
    v.check(new, &ctx).unwrap();
}
