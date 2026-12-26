//! v2 against attackers who hold a key: the queue, freezes, pending changes,
//! the tier ladder and the haven.

use crate::{bad_signature, fails2};
use quanta_account_v2::{
    delay_days,
    shared::Phase,
    shared_v2::{can, Cap, CodeMode, GuardianSet, Helper, InitV2, Ring, Tier, When},
    By, Change, Gap, Lockdown, QuantaAccountV2, QuantaAccountV2Args, QueueKind, SessionKey,
    MAX_QUEUE, MAX_SESSIONS,
};
use quanta_tests::{v2::*, Ed, Pq, World, Wots};
use soroban_sdk::{
    testutils::{Address as _, Events as _},
    token::TokenClient,
    vec, IntoVal,
};

fn error(e: quanta_account_v2::QuantaError) -> soroban_sdk::Error {
    crate::code2(e).unwrap()
}

/// Shows a balance and lets nobody have it.
mod stuck {
    use soroban_sdk::{contract, contractimpl, Address, Env};
    #[contract]
    pub struct StuckToken;
    #[contractimpl]
    impl StuckToken {
        pub fn balance(_env: Env, _id: Address) -> i128 {
            5
        }
        pub fn transfer(_env: Env, _from: Address, _to: Address, _amount: i128) {
            panic!("frozen by the issuer")
        }
    }
}

// ---- the instant budget -----------------------------------------------------

#[test]
fn no_single_key_can_take_more_than_the_budget() {
    let v = V2::armed();
    let sessions = {
        let p = v.session(SessionKey::Ed25519(Ed::new(9).pk(&v.env)), 1_000, 500);
        v.own(v.cp(), "add_session", (p,)).unwrap();
        Ed::new(9)
    };
    for k in [v.c(), v.p(), v.cp(), K::S(0, &sessions)] {
        fails2!(v.pay(k, &v.thief, BUDGET + 1), trap UseQueue, v, k, BUDGET + 1);
    }
    v.pay(v.c(), &v.thief, 40).unwrap();
    v.pay(v.p(), &v.thief, 30).unwrap();
    v.pay(K::S(0, &sessions), &v.thief, 30).unwrap();
    // The three share one budget.
    assert!(v.pay(v.cp(), &v.thief, 1).is_err());
    assert_eq!(v.client().at_risk_now().get(0).unwrap().per_day, 0);
    v.advance(DAY);
    assert_eq!(v.client().at_risk_now().get(0).unwrap().per_day, BUDGET);
    v.pay(v.c(), &v.thief, BUDGET).unwrap();
    assert_eq!(v.balance(&v.thief), 2 * BUDGET);
}

#[test]
fn a_token_without_a_budget_only_leaves_through_the_queue() {
    let v = V2::armed();
    let args = (v.acct.clone(), v.thief.clone(), 1i128).into_val(&v.env);
    assert!(v.call(v.p(), &v.w.other_token, "transfer", args).is_err());
    let args = (By::Owner, v.w.other_token.clone(), v.thief.clone(), 1i128);
    v.own(v.p(), "queue_transfer", args).unwrap();
    v.advance(DAY / 4);
    fails2!(v.open(1), QueueNotReady); // no budget, so nothing counts as small
    v.advance(DAY);
    v.open(1).unwrap();
}

#[test]
fn approvals_count_as_money_spent_and_need_the_owner() {
    let v = V2::armed();
    let args = |n: i128| (v.acct.clone(), v.thief.clone(), n, v.w.now() + 1_000).into_val(&v.env);
    assert!(v.call(v.c(), &v.w.token, "approve", args(1)).is_err());
    assert!(v
        .call(v.p(), &v.w.token, "approve", args(BUDGET + 1))
        .is_err());
    v.call(v.p(), &v.w.token, "approve", args(60)).unwrap();
    assert!(v.pay(v.c(), &v.thief, 41).is_err());
    // Taking an approval back costs nothing.
    v.call(v.p(), &v.w.token, "approve", args(0)).unwrap();
    let q = |by, k| {
        let a = (by, v.token(), v.thief.clone(), 500i128, v.w.now() + 9_000);
        v.own(k, "queue_approve", a)
    };
    fails2!(q(By::Classical, v.c()), NotAllowedForTier);
    q(By::Owner, v.p()).unwrap();
    assert!(matches!(
        v.client().queue().get(0).unwrap().kind,
        QueueKind::Approve(_)
    ));
    v.advance(DAY / 4);
    v.open(1).unwrap();
    let t = TokenClient::new(&v.env, &v.w.token);
    assert_eq!(t.allowance(&v.acct, &v.thief), 500);
}

// ---- the queue --------------------------------------------------------------

#[test]
fn queued_payments_wait_then_anyone_can_execute_them_once() {
    let v = V2::armed();
    let id = v.queued(v.p(), By::Owner, &v.thief, 500);
    fails2!(v.open(id), QueueNotReady);
    v.advance(DAY / 4 - 1);
    fails2!(v.open(id), QueueNotReady);
    v.advance(1);
    v.open(id).unwrap();
    assert_eq!(v.balance(&v.thief), 500);
    fails2!(v.open(id), NotFound);
}

/// A band per payment would let a thief split one theft into many small ones.
#[test]
fn splitting_a_payment_does_not_shorten_the_delay() {
    let v = V2::armed();
    let start = v.now();
    let mut ready = std::vec![];
    for _ in 0..3 {
        v.queued(v.c(), By::Classical, &v.thief, 10 * BUDGET);
        ready.push(v.client().queue().last().unwrap().ready.secs - start);
    }
    assert_eq!(ready, [DAY / 4, DAY, DAY]);
    v.queued(v.c(), By::Classical, &v.thief, FUNDS / 2);
    assert_eq!(
        v.client().queue().last().unwrap().ready.secs - start,
        3 * DAY
    );
}

#[test]
fn both_clocks_must_have_passed() {
    for (secs, ledgers, ok) in [
        (DAY, 0, false),
        (0, 1_000, false),
        (DAY / 4, 24, false),
        (DAY / 4, 25, true),
        (DAY / 4 - 1, 5_000, false),
    ] {
        let v = V2::armed();
        let id = v.queued(v.p(), By::Owner, &v.thief, 500);
        v.clocks(secs, ledgers);
        assert_eq!(v.open(id).is_ok(), ok, "{secs} s, {ledgers} ledgers");
    }
}

#[test]
fn a_forgotten_item_expires() {
    let v = V2::armed();
    let id = v.queued(v.p(), By::Owner, &v.thief, 500);
    v.advance(DAY / 4 + 7 * DAY);
    assert_eq!(v.client().queue().len(), 0);
    fails2!(v.open(id), NotFound);
}

#[test]
fn the_queue_is_bounded_and_cannot_lock_the_owner_out() {
    let v = V2::armed();
    for _ in 0..MAX_QUEUE {
        v.queue(v.c(), By::Classical, &v.thief, 1).unwrap();
    }
    fails2!(v.queue(v.p(), By::Owner, &v.thief, 1), QueueFull);
    // One call clears all of it.
    v.own(v.p(), "stop", (By::Owner,)).unwrap();
    assert_eq!(v.client().queue().len(), 0);
}

#[test]
fn queue_rejects_nonsense() {
    let v = V2::armed();
    for n in [0, -5] {
        fails2!(v.queue(v.p(), By::Owner, &v.thief, n), InvalidConfig);
    }
    fails2!(v.queue(v.p(), By::Owner, &v.acct, 5), InvalidConfig);
    for by in [By::Anyone, v.by_helper(), v.by_guardians(&[0, 1])] {
        fails2!(v.queue(v.cp(), by, &v.thief, 5), NotAllowedForTier);
    }
}

#[test]
fn a_trusted_destination_gets_the_short_delay() {
    let v = V2::armed();
    v.propose(v.cp(), By::Owner, Change::Trust(v.thief.clone()))
        .unwrap();
    fails2!(v.apply(1), PendingNotReady);
    v.advance(3 * DAY);
    v.apply(1).unwrap();
    v.queued(v.p(), By::Owner, &v.thief, FUNDS);
    let q = v.client().queue().get(0).unwrap();
    assert_eq!(q.ready.secs, v.now() + DAY / 4);
}

#[test]
fn so_does_the_haven() {
    let v = V2::armed();
    v.queued(v.c(), By::Classical, &v.haven, FUNDS);
    let q = v.client().queue().get(0).unwrap();
    assert_eq!(q.ready.secs, v.now() + DAY / 4);
}

// ---- the ladder -------------------------------------------------------------

/// The heist: a phished Ed25519 key against an owner who wakes up in time.
#[test]
fn the_owner_calls_off_a_theft() {
    let v = V2::armed();
    let id = v.queued(v.c(), By::Classical, &v.thief, FUNDS);
    v.advance(2 * DAY);
    v.own(v.p(), "cancel", (By::Owner, id)).unwrap();
    v.advance(9 * DAY);
    fails2!(v.open(id), NotFound);
    assert_eq!(v.mine(), FUNDS);
}

#[test]
fn a_hot_key_cannot_undo_what_a_cold_one_started() {
    let v = V2::armed();
    let id = v.queued(v.p(), By::Owner, &v.thief, 500);
    fails2!(v.own(v.c(), "cancel", (By::Classical, id)), TierTooLow);
    // Nor by naming a tier its signature doesn't have.
    assert!(v.own(v.c(), "cancel", (By::Owner, id)).is_err());
    assert!(v.own(v.c(), "stop", (By::Owner,)).is_err());
    v.own(v.c(), "stop", (By::Classical,)).unwrap();
    assert_eq!(v.client().queue().len(), 1, "stop spares the owner's items");
    v.guarded(&[0, 1], "cancel", (v.by_guardians(&[0, 1]), id))
        .unwrap();
}

/// An early release by the owner's key would hand whoever stole it a way round
/// the queue.
#[test]
fn only_the_guardians_can_skip_the_wait() {
    let v = V2::armed();
    let id = v.queued(v.p(), By::Owner, &v.thief, FUNDS);
    for (k, by) in [
        (v.c(), By::Classical),
        (v.p(), By::Owner),
        (v.cp(), By::Owner),
    ] {
        assert!(v.own(k, "release_early", (by, id)).is_err());
    }
    fails2!(
        v.own(v.cp(), "release_early", (By::Owner, id)),
        NotAllowedForTier
    );
    fails2!(
        v.guarded(&[0], "release_early", (v.by_guardians(&[0]), id)),
        NotEnoughGuardians
    );
    v.guarded(&[0, 2], "release_early", (v.by_guardians(&[0, 2]), id))
        .unwrap();
    assert_eq!(v.balance(&v.thief), FUNDS);
}

#[test]
fn guardians_stay_hidden_until_they_act() {
    let v = V2::armed();
    let id = v.queued(v.p(), By::Owner, &v.thief, 500);
    let mut wrong = v.approvers(&[0, 1]);
    let mut a = wrong.get(1).unwrap();
    a.salt = salt(&v.env, 9);
    wrong.set(1, a);
    fails2!(
        v.guarded(&[0, 1], "cancel", (By::Guardians(wrong), id)),
        NotGuardian
    );
    fails2!(
        v.guarded(&[0], "cancel", (v.by_guardians(&[0, 0]), id)),
        DuplicateGuardian
    );
    // Knowing both salts is not enough, the guardians must sign.
    assert!(v
        .guarded(&[0], "cancel", (v.by_guardians(&[0, 1]), id))
        .is_err());
    assert!(v.anyone("cancel", (v.by_guardians(&[0, 1]), id)).is_err());
}

// ---- freezes ----------------------------------------------------------------

#[test]
fn a_freeze_stops_every_outflow_and_ends_by_itself() {
    let v = V2::armed();
    let id = v.queued(v.p(), By::Owner, &v.thief, 500);
    v.guarded(&[1], "freeze", (v.by_guardians(&[1]),)).unwrap();
    v.advance(DAY / 2);
    for k in [v.c(), v.p(), v.cp()] {
        let ctx = vec![&v.env, v.transfer_ctx(1)];
        assert_eq!(v.check(k, &ctx), Err(error(crate::E2::Frozen)));
    }
    fails2!(v.open(id), Frozen);
    fails2!(v.queue(v.p(), By::Owner, &v.thief, 1), Frozen);
    assert_eq!(v.client().at_risk_now().len(), 0);
    v.advance(DAY / 2);
    v.pay(v.c(), &v.thief, 1).unwrap();
    v.open(id).unwrap();
}

#[test]
fn weak_freezes_are_rationed() {
    let v = V2::armed();
    let freeze = || v.own(v.c(), "freeze", (By::Classical,));
    freeze().unwrap();
    fails2!(freeze(), Frozen);
    v.advance(DAY);
    fails2!(freeze(), FreezeRateLimited);
    // Another caller has its own ration.
    v.as_helper("freeze", (v.by_helper(),)).unwrap();
    v.advance(6 * DAY);
    freeze().unwrap();
}

#[test]
fn unfreezing_takes_a_key_as_cold_as_the_freeze() {
    let v = V2::armed();
    let unfreeze = |k, by| v.own(k, "unfreeze", (by,));
    fails2!(unfreeze(v.p(), By::Owner), NotFrozen);
    v.own(v.c(), "freeze", (By::Classical,)).unwrap();
    fails2!(unfreeze(v.c(), By::Classical), NotAllowedForTier);
    fails2!(unfreeze(v.p(), By::Owner), UnfreezeNotReady);
    v.advance(DAY / 24 + 1);
    unfreeze(v.p(), By::Owner).unwrap();
    let both = || v.by_guardians(&[0, 1]);
    v.guarded(&[0, 1], "freeze", (both(),)).unwrap();
    // The owner's freeze can't replace the longer one.
    v.own(v.p(), "freeze", (By::Owner,)).unwrap();
    v.advance(2 * DAY);
    fails2!(unfreeze(v.p(), By::Owner), TierTooLow);
    fails2!(v.open(1), Frozen);
    v.guarded(&[0, 1], "unfreeze", (both(),)).unwrap();
}

#[test]
fn stop_undoes_everything_at_once() {
    let v = V2::armed();
    let key = Ed::new(9);
    let p = v.session(SessionKey::Ed25519(key.pk(&v.env)), 50, 5_000);
    v.own(v.cp(), "add_session", (p,)).unwrap();
    v.queued(v.c(), By::Classical, &v.thief, 500);
    v.queued(v.p(), By::Owner, &v.thief, 500);
    v.propose(v.cp(), By::Owner, Change::Haven(v.thief.clone()))
        .unwrap();
    v.own(v.p(), "stop", (By::Owner,)).unwrap();
    let c = v.client();
    assert!(c.queue().is_empty() && c.pending().is_empty() && c.sessions().is_empty());
    let cfg = c.config();
    assert_eq!((cfg.classical_epoch, cfg.owner_epoch), (1, 1));
    v.advance(DAY / 2);
    let ctx = vec![&v.env, v.transfer_ctx(1)];
    assert_eq!(v.check(v.p(), &ctx), Err(error(crate::E2::Frozen)));
    // Saying it twice does no harm, not even with the rationed key.
    v.own(v.c(), "stop", (By::Classical,)).unwrap();
    v.own(v.c(), "stop", (By::Classical,)).unwrap();
}

// ---- signatures -------------------------------------------------------------

#[test]
fn a_phished_signature_dies_with_its_epoch() {
    let v = V2::armed();
    let args = (v.acct.clone(), v.thief.clone(), 50i128).into_val(&v.env);
    let phished = v.entry(v.p(), &v.w.token, "transfer", &args);
    v.own(v.p(), "bump_epoch", (By::Owner,)).unwrap();
    let r = v.w.submit(&[phished], &v.w.token, "transfer", args);
    assert!(r.is_err());
    let ctx = vec![&v.env, v.transfer_ctx(50)];
    let old = v.sign_as(v.p(), &[1; 32], 0, v.now() + 60);
    assert_eq!(
        v.check_sig(&[1; 32], old, &ctx),
        Err(error(crate::E2::StaleEpoch))
    );
}

/// With one shared epoch, whoever stole the Ed25519 key could keep the owner
/// from ever getting a signature through.
#[test]
fn a_hot_key_cannot_void_the_owners_signatures() {
    let v = V2::armed();
    let ctx = vec![&v.env, v.transfer_ctx(50)];
    let mine = v.sign(v.p(), &[1; 32]);
    v.own(v.c(), "bump_epoch", (By::Classical,)).unwrap();
    v.check_sig(&[1; 32], mine, &ctx).unwrap();
    assert!(v.own(v.c(), "bump_epoch", (By::Owner,)).is_err());
}

#[test]
fn signatures_expire_and_cannot_be_made_to_last() {
    let v = V2::armed();
    let pay = vec![&v.env, v.transfer_ctx(1)];
    let args = (By::Owner,).into_val(&v.env);
    let own = vec![&v.env, v.w.ctx(&v.acct, "freeze", args)];
    let at = |k, ctx, t: i64| {
        let s = v.sign_as(k, &[1; 32], 0, (v.now() as i64 + t) as u64);
        v.check_sig(&[1; 32], s, ctx)
    };
    for k in [v.c(), v.p(), v.cp()] {
        assert_eq!(at(k, &pay, -1), Err(error(crate::E2::SignatureExpired)));
        assert_eq!(at(k, &pay, 121), Err(error(crate::E2::ValidityTooLong)));
        assert_eq!(at(k, &pay, 86_400), Err(error(crate::E2::ValidityTooLong)));
        at(k, &pay, 0).unwrap();
        at(k, &pay, 120).unwrap();
    }
    at(v.p(), &own, 900).unwrap();
    assert_eq!(at(v.p(), &own, 901), Err(error(crate::E2::ValidityTooLong)));
}

#[test]
fn epoch_and_expiry_are_part_of_what_is_signed() {
    let v = V2::armed();
    let ctx = vec![&v.env, v.transfer_ctx(1)];
    for k in [v.c(), v.p(), v.cp()] {
        let mut s = v.sign_as(k, &[1; 32], 0, v.now() + 10);
        s.expires_at += 1;
        assert_eq!(v.check_sig(&[1; 32], s, &ctx), Err(bad_signature()));
        let mut s = v.sign_as(k, &[1; 32], 7, v.now() + 10);
        s.epoch = 0;
        assert_eq!(v.check_sig(&[1; 32], s, &ctx), Err(bad_signature()));
    }
}

// ---- pending changes --------------------------------------------------------

#[test]
fn tightening_is_instant_and_loosening_waits() {
    let v = V2::armed();
    let c = v.client();
    let propose = |ch| v.propose(v.cp(), By::Owner, ch).unwrap();
    propose(Change::Budget(v.cap(40)));
    assert_eq!(c.budgets().get(0).unwrap().per_day, 40);
    propose(Change::Budget(v.cap(41)));
    assert_eq!(c.budgets().get(0).unwrap().per_day, 40);
    v.advance(3 * DAY - 1);
    fails2!(v.apply(1), PendingNotReady);
    v.advance(1);
    v.apply(1).unwrap();
    assert_eq!(c.budgets().get(0).unwrap().per_day, 41);
    propose(Change::Budget(v.cap(0)));
    assert!(v.pay(v.c(), &v.thief, 1).is_err());

    propose(Change::Sunset(900_000));
    assert_eq!(c.config().classical_sunset, Some(900_000));
    fails2!(
        v.propose(v.cp(), By::Owner, Change::Sunset(900_001)),
        SunsetNotMonotone
    );
    // Taking powers from a helper is instant, giving some isn't.
    let helper = |can| {
        let who = v.helper.clone();
        Change::Helpers(vec![&v.env, Helper { who, can }])
    };
    propose(helper(can::FREEZE));
    propose(helper(can::SWEEP));
    assert_eq!(c.config().helpers.get(0).unwrap().can, can::FREEZE);
    fails2!(v.as_helper("pin", (v.by_helper(),)), NotHelper);
}

#[test]
fn budget_changes_do_not_reset_what_was_spent_today() {
    let v = V2::armed();
    v.pay(v.c(), &v.thief, 60).unwrap();
    v.propose(v.cp(), By::Owner, Change::Budget(v.cap(70)))
        .unwrap();
    assert!(v.pay(v.c(), &v.thief, 11).is_err());
    v.pay(v.c(), &v.thief, 10).unwrap();
}

/// Someone with the owner's key, or both keys, tries to reroute the rescue.
#[test]
fn a_thief_with_the_owners_keys_cannot_quietly_reconfigure() {
    let v = V2::armed();
    let new = Pq::new(66);
    let mine = GuardianSet {
        commitments: vec![&v.env, commitment(&v.env, &v.thief, &salt(&v.env, 0))],
        threshold: 1,
        delay_days: 1,
    };
    let before = v.client().config();
    for change in [
        Change::Haven(v.thief.clone()),
        Change::Guardians(mine),
        Change::BreakGlass(Wots::new(66).root_n(&v.env)),
        Change::Canaries(vec![&v.env]),
        Change::Budget(v.cap(FUNDS)),
    ] {
        v.propose(v.cp(), By::Owner, change).unwrap();
    }
    let args = (By::Owner, new.key_ref(&v.env), new.pop(&v.env, &v.acct));
    v.own(v.cp(), "propose_key", args).unwrap();
    v.advance(3 * DAY - 1);
    for p in v.client().pending().iter() {
        fails2!(v.apply(p.id), PendingNotReady);
    }
    let after = v.client().config();
    assert_eq!(
        (
            before.haven,
            before.pq,
            before.canaries,
            before.breakglass_root
        ),
        (after.haven, after.pq, after.canaries, after.breakglass_root)
    );
    // Two guardians throw all of it out.
    v.guarded(&[1, 2], "stop", (v.by_guardians(&[1, 2]),))
        .unwrap();
    assert!(v.client().pending().is_empty());
}

#[test]
fn the_ed25519_key_configures_nothing() {
    let v = V2::armed();
    let tighter = Change::Budget(v.cap(1));
    assert!(v.propose(v.c(), By::Classical, tighter.clone()).is_err());
    fails2!(
        v.propose(v.cp(), By::Classical, tighter.clone()),
        NotAllowedForTier
    );
    assert!(v.propose(v.p(), By::Owner, tighter).is_err());
}

#[test]
fn delays_shrink_as_keys_get_colder() {
    let v = V2::armed();
    let env = &v.env;
    for c in [
        Change::Haven(v.thief.clone()),
        Change::Budget(v.cap(1)),
        Change::Trust(v.thief.clone()),
        Change::Canaries(vec![env]),
        Change::Helpers(vec![env]),
    ] {
        let d: std::vec::Vec<_> = TIERS.iter().map(|t| delay_days(&c, *t).unwrap()).collect();
        assert!(d[0] > d[1] && d[1] > d[2], "{d:?}");
        assert_eq!(delay_days(&c, Tier::Classical), None);
        assert_eq!(delay_days(&c, Tier::Session), None);
    }
    let g = Change::Guardians(guardian_set(&v.w, &[0], 1));
    assert_eq!(delay_days(&g, Tier::Guardians), None);
    fails2!(
        v.guarded(&[0, 1], "propose", (v.by_guardians(&[0, 1]), g)),
        NotAllowedForTier
    );
}

#[test]
fn a_new_owner_key_takes_over_after_its_delay() {
    let v = V2::armed();
    let new = Pq::new(8);
    let pop = new.pop(&v.env, &v.acct);
    let args = |pop| (By::Owner, new.key_ref(&v.env), pop);
    // Without the proof there's no telling whether anybody holds the key.
    let wrong = new.pop(&v.env, &v.haven);
    assert!(v.own(v.cp(), "propose_key", args(wrong)).is_err());
    let bare = Change::OwnerKey(new.key_ref(&v.env));
    fails2!(v.propose(v.cp(), By::Owner, bare), PqKeyMismatch);
    v.own(v.cp(), "propose_key", args(pop)).unwrap();
    v.advance(7 * DAY);
    v.apply(1).unwrap();
    assert!(v.pay(v.p(), &v.thief, 1).is_err());
    v.pay(K::P(&new), &v.thief, 1).unwrap();
}

#[test]
fn bad_changes_are_refused_when_proposed() {
    let v = V2::armed();
    let env = &v.env;
    let set = |t| guardian_set(&v.w, &[0, 1], t);
    let mut twice = set(1);
    twice
        .commitments
        .push_back(twice.commitments.get(0).unwrap());
    let mut hasty = set(1);
    hasty.delay_days = 0;
    let bad = |c| v.propose(v.cp(), By::Owner, c);
    fails2!(bad(Change::Haven(v.acct.clone())), InvalidConfig);
    fails2!(bad(Change::Trust(v.acct.clone())), InvalidConfig);
    fails2!(bad(Change::Guardians(set(3))), InvalidConfig);
    fails2!(bad(Change::Guardians(set(0))), InvalidConfig);
    fails2!(bad(Change::Guardians(hasty)), InvalidConfig);
    fails2!(bad(Change::Guardians(twice)), DuplicateGuardian);
    fails2!(bad(Change::Budget(v.cap(-1))), InvalidConfig);
    fails2!(
        bad(Change::BreakGlass(v.sheet.root_n(env))),
        BreakGlassReused
    );
    let h = Helper {
        who: v.helper.clone(),
        can: 8,
    };
    fails2!(bad(Change::Helpers(vec![env, h])), InvalidConfig);
}

// ---- the haven --------------------------------------------------------------

#[test]
fn a_helper_can_only_move_money_to_safety() {
    let v = V2::armed();
    let tokens = || vec![&v.env, v.token(), v.w.other_token.clone()];
    fails2!(
        v.as_other(
            &v.thief,
            "sweep_to_haven",
            (By::Helper(v.thief.clone()), tokens())
        ),
        NotHelper
    );
    v.as_helper("sweep_to_haven", (v.by_helper(), tokens()))
        .unwrap();
    assert_eq!((v.mine(), v.balance(&v.haven)), (0, FUNDS));
    let other = TokenClient::new(&v.env, &v.w.other_token);
    assert_eq!(other.balance(&v.haven), FUNDS);
    // It doesn't void signatures, or a faulty bot could lock the owner out.
    assert_eq!(v.client().config().owner_epoch, 0);
    for f in ["cancel", "release_early"] {
        fails2!(v.as_helper(f, (v.by_helper(), 1u64)), NotAllowedForTier);
    }
    for f in ["stop", "bump_epoch", "unfreeze", "lock_classical"] {
        fails2!(v.as_helper(f, (v.by_helper(),)), NotAllowedForTier);
    }
}

#[test]
fn strangers_can_sweep_only_what_the_guardians_froze() {
    let v = V2::armed();
    let sweep = || v.anyone("sweep_to_haven", (By::Anyone, vec![&v.env, v.token()]));
    fails2!(sweep(), NotAllowedForTier);
    v.own(v.c(), "freeze", (By::Classical,)).unwrap();
    fails2!(sweep(), NotAllowedForTier);
    v.guarded(&[0, 1], "freeze", (v.by_guardians(&[0, 1]),))
        .unwrap();
    sweep().unwrap();
    assert_eq!(v.balance(&v.haven), FUNDS);
}

#[test]
fn a_thief_who_sweeps_saves_the_money() {
    let v = V2::armed();
    let args = (By::Classical, vec![&v.env, v.token()]);
    v.own(v.c(), "sweep_to_haven", args).unwrap();
    assert_eq!(v.balance(&v.haven), FUNDS);
    let v = V2::build(None, |_, i| i.haven = None);
    let args = (By::Owner, vec![&v.env, v.token()]);
    fails2!(v.own(v.p(), "sweep_to_haven", args), NoHaven);
}

/// A token that refuses the transfer keeps nobody else's money back.
#[test]
fn a_sweep_takes_eight_tokens_at_most() {
    let v = V2::armed();
    let mut list = vec![&v.env];
    (0..8).for_each(|_| list.push_back(v.token()));
    v.as_helper("sweep_to_haven", (v.by_helper(), list.clone()))
        .unwrap();
    // The first took everything, so there is nothing to say about the others.
    let said = v.env.events().all().filter_by_contract(&v.acct);
    assert_eq!(said.events().len(), 1);
    list.push_back(v.token());
    fails2!(
        v.as_helper("sweep_to_haven", (v.by_helper(), list)),
        InvalidConfig
    );
}

#[test]
fn one_bad_token_does_not_stop_a_sweep() {
    let v = V2::armed();
    let not_a_token = v.w.canary.clone();
    let args = (By::Owner, vec![&v.env, not_a_token, v.token()]);
    // An address without `balance` is a mistake by the caller, and shows.
    assert!(v.own(v.p(), "sweep_to_haven", args).is_err());
    let stuck = v.env.register(stuck::StuckToken, ());
    let args = (By::Owner, vec![&v.env, stuck, v.token()]);
    v.own(v.p(), "sweep_to_haven", args).unwrap();
    assert_eq!(v.balance(&v.haven), FUNDS);
}

// ---- owner against guardians ------------------------------------------------

#[test]
fn when_owner_and_guardians_fight_only_the_haven_is_open() {
    let v = V2::post_quantum();
    // A thief holds the owner's key, or the guardians turned. Either way:
    let id = v.queued(v.p(), By::Owner, &v.thief, FUNDS);
    v.guarded(&[0, 1], "cancel", (v.by_guardians(&[0, 1]), id))
        .unwrap();
    v.recover(&[0, 1], &Pq::new(8), None).unwrap();
    assert!(v.client().config().contested_until == When::PAST);
    v.own(v.p(), "recovery_veto", ()).unwrap();
    assert!(v.client().config().contested_until != When::PAST);

    v.advance(8 * DAY);
    fails2!(v.queue(v.p(), By::Owner, &v.thief, 1), Contested);
    assert!(v.pay(v.p(), &v.thief, 1).is_err());
    let haven = Change::Haven(v.thief.clone());
    fails2!(v.propose(v.p(), By::Owner, haven), Contested);
    v.anyone("sweep_to_haven", (By::Anyone, vec![&v.env, v.token()]))
        .unwrap();
    assert_eq!(v.balance(&v.haven), FUNDS);

    // The coldest key settles it.
    let (new, next) = (Pq::new(9), Wots::new(6));
    v.breakglass(&v.sheet, &new, &next).unwrap();
    assert!(v.client().config().contested_until == When::PAST);
    v.queue(K::P(&new), By::Owner, &v.thief, 1).unwrap();
    assert!(v.breakglass(&v.sheet, &new, &Wots::new(7)).is_err());
}

/// The guardians help against a stolen Ed25519 key, and the owner tidies up.
/// Neither means that owner and guardians disagree.
#[test]
fn only_undoing_the_owner_counts_as_a_fight() {
    for stop in [false, true] {
        let v = V2::armed();
        v.recover(&[0, 1], &Pq::new(8), None).unwrap();
        v.own(v.cp(), "recovery_veto", ()).unwrap();
        let peace = || assert!(v.client().config().contested_until == When::PAST, "{stop}");
        let guardians = v.by_guardians(&[0, 1]);

        let mine = v.queued(v.p(), By::Owner, &v.thief, 5);
        if stop {
            v.own(v.p(), "stop", (By::Owner,)).unwrap();
            assert_eq!(v.client().config().freeze.tier, Tier::Owner);
            v.advance(DAY);
        } else {
            v.own(v.p(), "cancel", (By::Owner, mine)).unwrap();
        }
        peace();

        let theirs = v.queued(v.c(), By::Classical, &v.thief, 5);
        if stop {
            v.guarded(&[0, 1], "stop", (guardians,)).unwrap();
        } else {
            v.guarded(&[0, 1], "cancel", (guardians, theirs)).unwrap();
        }
        peace();
    }
}

/// `stop` calls off everything at once, and that includes what the owner started.
#[test]
fn guardians_who_stop_the_owner_make_it_a_fight() {
    let v = V2::armed();
    v.recover(&[0, 1], &Pq::new(8), None).unwrap();
    v.own(v.cp(), "recovery_veto", ()).unwrap();
    v.queued(v.p(), By::Owner, &v.thief, 5);
    assert!(v.client().config().contested_until == When::PAST);
    v.guarded(&[0, 1], "stop", (v.by_guardians(&[0, 1]),))
        .unwrap();
    assert!(v.client().config().contested_until != When::PAST);
}

/// The stolen key may freeze too, but only as weakly as it could without `stop`.
#[test]
fn stop_with_the_hot_key_freezes_once_a_week() {
    let v = V2::armed();
    v.own(v.c(), "stop", (By::Classical,)).unwrap();
    assert_eq!(v.client().config().freeze.tier, Tier::Classical);
    v.advance(DAY);
    v.own(v.c(), "stop", (By::Classical,)).unwrap();
    v.pay(v.p(), &v.thief, 1).unwrap();
}

#[test]
fn a_veto_alone_is_not_a_fight() {
    let v = V2::post_quantum();
    v.recover(&[0, 1], &Pq::new(8), None).unwrap();
    v.own(v.p(), "recovery_veto", ()).unwrap();
    assert!(v.client().config().contested_until == When::PAST);
    v.advance(3 * DAY);
    let id = v.queued(v.p(), By::Owner, &v.thief, 5);
    v.guarded(&[0, 1], "cancel", (v.by_guardians(&[0, 1]), id))
        .unwrap();
    assert!(
        v.client().config().contested_until == When::PAST,
        "too long ago"
    );
}

#[test]
fn recovery_waits_then_throws_the_thief_out() {
    let v = V2::armed();
    let new = Pq::new(8);
    fails2!(v.recover(&[0], &new, None), NotEnoughGuardians);
    v.recover(&[0, 2], &new, None).unwrap();
    v.queued(v.cp(), By::Owner, &v.thief, FUNDS);
    fails2!(v.anyone("recovery_execute", ()), RecoveryNotReady);
    v.advance(2 * DAY);
    v.anyone("recovery_execute", ()).unwrap();
    let c = v.client();
    assert_eq!(c.phase(), Phase::PostQuantum);
    assert!(c.queue().is_empty());
    assert!(v.pay(v.p(), &v.thief, 1).is_err());
    v.pay(K::P(&new), &v.thief, 1).unwrap();
    fails2!(v.anyone("recovery_execute", ()), RecoveryNone);
}

#[test]
fn breakglass_is_one_time_and_survives_an_epoch_attack() {
    let v = V2::armed();
    let (new, next) = (Pq::new(8), Wots::new(6));
    let args = (
        new.key_ref(&v.env),
        new.pop(&v.env, &v.acct),
        next.root_n(&v.env),
        Some(Change::Haven(v.w.sink.clone())),
    )
        .into_val(&v.env);
    // Signed once, on paper, long before it lands.
    let e = v.entry(K::B(&v.sheet), &v.acct, "breakglass_rotate", &args);
    v.own(v.p(), "bump_epoch", (By::Owner,)).unwrap();
    v.w.submit(&[e], &v.acct, "breakglass_rotate", args)
        .unwrap();
    let p = v.client().pending();
    assert_eq!(p.len(), 1);
    assert_eq!(p.get(0).unwrap().ready.secs, v.now() + 3 * DAY);
    assert!(v.breakglass(&v.sheet, &new, &Wots::new(7)).is_err());
    let back = (
        new.key_ref(&v.env),
        new.pop(&v.env, &v.acct),
        v.sheet.root_n(&v.env),
        None::<Change>,
    );
    fails2!(
        v.own(K::B(&next), "breakglass_rotate", back),
        BreakGlassReused
    );
    // Nothing but break-glass may call it, and break-glass calls nothing else.
    let ctx = vec![&v.env, v.transfer_ctx(1)];
    assert_eq!(
        v.check(K::B(&next), &ctx),
        Err(error(crate::E2::BreakGlassScope))
    );
}

// ---- lockdown and migration -------------------------------------------------

#[test]
fn the_canary_ends_the_ed25519_key_and_ed25519_guardians() {
    let v = V2::armed();
    v.w.trip_canary();
    assert!(matches!(v.client().lockdown(), Lockdown::CanaryTripped(_)));
    let ctx = vec![&v.env, v.transfer_ctx(1)];
    assert_eq!(v.check(v.c(), &ctx), Err(error(crate::E2::LockedDown)));
    // The owner needs only the new key from here on.
    v.own(v.p(), "finalize_migration", ()).unwrap();
    assert_eq!(v.client().phase(), Phase::PostQuantum);
    v.pay(v.p(), &v.thief, 1).unwrap();
}

/// Without anybody's signature, and the answer says what is now true.
#[test]
fn anyone_can_have_the_account_notice_the_canary() {
    let v = V2::armed();
    assert!(!v.client().sync_canaries());
    assert_eq!(v.client().config().lockdown, Lockdown::None);
    v.w.trip_canary();
    assert!(v.client().sync_canaries());
    let locked = v.client().config().lockdown;
    assert_eq!(locked, Lockdown::CanaryTripped(v.w.canary.clone()));
    assert!(
        v.client().sync_canaries(),
        "still, and nothing new to store"
    );
}

#[test]
fn migration_keeps_its_dwell_time() {
    let v = V2::hybrid();
    let ctx = vec![&v.env, v.transfer_ctx(1)];
    for k in [v.c(), v.p()] {
        assert_eq!(
            v.check(k, &ctx),
            Err(error(crate::E2::InsufficientSignature))
        );
    }
    // The owner's key alone can still protect the account.
    v.own(v.p(), "freeze", (By::Owner,)).unwrap();
    assert!(v.queue(v.p(), By::Owner, &v.thief, 5).is_err());
    fails2!(v.own(v.cp(), "finalize_migration", ()), HybridDwellNotMet);
    v.advance(2 * DAY);
    v.own(v.cp(), "finalize_migration", ()).unwrap();
    let ctx = vec![&v.env, v.transfer_ctx(1)];
    for k in [v.c(), v.cp()] {
        assert_eq!(v.check(k, &ctx), Err(error(crate::E2::NoClassicalKey)));
    }
}

#[test]
fn guardians_can_declare_the_ed25519_key_stolen() {
    let v = V2::armed();
    v.guarded(&[0, 1], "lock_classical", (v.by_guardians(&[0, 1]),))
        .unwrap();
    assert_eq!(v.client().lockdown(), Lockdown::GuardianPanic);
    assert!(v.pay(v.c(), &v.thief, 1).is_err());
    fails2!(
        v.own(v.p(), "lock_classical", (By::Owner,)),
        AlreadyLockedDown
    );
}

#[test]
fn sessions_are_narrow_and_mortal() {
    let v = V2::armed();
    let key = Pq::new(9);
    let p = v.session(SessionKey::MlDsa(key.key_ref(&v.env)), 30, 500);
    assert!(v.own(v.p(), "add_session", (p.clone(),)).is_err());
    v.own(v.cp(), "add_session", (p,)).unwrap();
    let s = K::Sp(0, &key);
    v.pay(s, &v.thief, 30).unwrap();
    let public = v.client().session(&0).unwrap();
    assert_eq!(public.expires_at, v.now() + 500);
    assert!(v.client().session(&1).is_none());
    let ctx = |c| vec![&v.env, c];
    assert_eq!(
        v.check(s, &ctx(v.transfer_ctx(1))),
        Err(error(crate::E2::SessionCapExceeded))
    );
    let args = (By::Classical,).into_val(&v.env);
    assert_eq!(
        v.check(s, &ctx(v.w.ctx(&v.acct, "freeze", args))),
        Err(error(crate::E2::SessionScope))
    );
    v.clocks(500, 0);
    assert_eq!(
        v.check(s, &ctx(v.transfer_ctx(1))),
        Err(error(crate::E2::SessionExpired))
    );
    v.own(v.cp(), "revoke_session", (0u32,)).unwrap();
    assert_eq!(
        v.check(s, &ctx(v.transfer_ctx(1))),
        Err(error(crate::E2::SessionNotFound))
    );
}

#[test]
fn a_session_has_a_cap_an_end_and_a_place() {
    let v = V2::armed();
    let key = SessionKey::Ed25519(Ed::new(9).pk(&v.env));
    let add = |ttl_secs, limited: bool| {
        let mut p = v.session(key.clone(), 1, ttl_secs);
        if !limited {
            p.limits = vec![&v.env];
        }
        v.own(v.cp(), "add_session", (p,))
    };
    const YEAR: u64 = 365 * 86_400;
    fails2!(add(0, true), InvalidConfig);
    fails2!(add(YEAR + 1, true), InvalidConfig);
    fails2!(add(500, false), InvalidConfig);
    add(YEAR, true).unwrap();
    for _ in 1..MAX_SESSIONS {
        add(500, true).unwrap();
    }
    fails2!(add(500, true), TooManySessions);
    v.own(v.cp(), "revoke_session", (3u32,)).unwrap();
    add(500, true).unwrap();
    assert!(!v.client().sessions().contains(3));
}

// ---- birth and stage --------------------------------------------------------

#[test]
fn stages_say_what_is_missing() {
    let v = V2::armed();
    let s = v.client().security_stage();
    assert_eq!(s.stage, 1);
    assert_eq!(
        s.missing,
        vec![&v.env, Gap::PostQuantum, Gap::RealTime],
        "a demo clock can't reach stage 2"
    );
    let v = V2::build(None, |_, i| {
        i.classical = None;
        i.day_secs = 86_400;
    });
    let s = v.client().security_stage();
    assert_eq!((s.stage, s.missing.len()), (2, 0));
    let v = V2::build(None, |_, i| {
        i.breakglass_root = None;
        i.classical_sunset = None;
    });
    let s = v.client().security_stage();
    assert_eq!(s.stage, 0);
    assert_eq!(s.missing, vec![&v.env, Gap::BreakGlass, Gap::Sunset]);
}

/// An account that follows a registry is strong only if it gets time and a
/// second opinion before new code reaches it.
#[test]
fn following_releases_blindly_costs_the_second_stage() {
    let stage = |notice, auditors: u32| {
        let v = V2::build(None, |w, i| {
            i.classical = None;
            i.day_secs = 86_400;
            i.registry = Some(w.sink.clone());
            i.code = CodeMode::Following(Ring::Stable);
            i.release_policy.min_notice_secs = notice;
            i.release_policy.auditors = vec![&w.env, w.sink.clone()];
            i.release_policy.min_auditors = auditors;
        });
        let s = v.client().security_stage();
        assert_eq!(s.missing.contains(Gap::ReleasePolicy), s.stage == 1);
        s.stage
    };
    const NOTICE: u64 = 14 * 86_400;
    assert_eq!(stage(NOTICE, 1), 2);
    assert_eq!(stage(NOTICE - 1, 1), 1);
    assert_eq!(stage(NOTICE, 0), 1);
}

#[test]
#[should_panic]
fn a_clock_that_runs_too_fast_is_refused() {
    V2::build(None, |_, i| i.day_secs = 9);
}

/// Each rule alone is enough to refuse, and its limit itself is allowed.
#[test]
fn a_broken_setup_never_becomes_an_account() {
    type Tweak = fn(&World, &mut InitV2);
    let deploys = |tweak: Tweak| {
        std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
            V2::build(None, tweak);
        }))
        .is_ok()
    };
    assert!(deploys(|_, i| i.day_secs = 10));
    assert!(!deploys(|_, i| i.day_secs = 86_401));
    assert!(!deploys(|w, i| i.classical_sunset = Some(w.now())));
    assert!(deploys(|w, i| i.classical_sunset = Some(w.now() + 1)));
    assert!(!deploys(|_, i| i.code = CodeMode::Following(Ring::Stable)));

    // Its own haven would be no haven.
    let v = V2::armed();
    let at = soroban_sdk::Address::generate(&v.env);
    let mut i = init(&v.w, &v.pq);
    i.haven = Some(at.clone());
    let pop = v.pq.pop(&v.env, &at);
    let own = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
        let args = QuantaAccountV2Args::__constructor(&i, &pop);
        v.env.register_at(&at, QuantaAccountV2, args)
    }));
    assert!(own.is_err());
}

#[test]
#[should_panic]
fn two_budgets_for_one_token_are_refused() {
    V2::build(None, |_, i| {
        let c: Cap = i.budgets.get(0).unwrap();
        i.budgets.push_back(c);
    });
}
