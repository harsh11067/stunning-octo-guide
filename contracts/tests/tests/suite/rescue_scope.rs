//! What a signature of each key covers: calls that only look like payments, and
//! calls that name a key that didn't sign.

use quanta_account_v2::{By, Change, QuantaSig, QuantaSigV2, SessionKey};
use quanta_tests::{v2::*, Pq};
use soroban_sdk::{auth::Context, vec, Error, IntoVal, Vec};

macro_rules! refused {
    ($r:expr, $e:ident) => {
        assert_eq!($r, Err(crate::code2(crate::E2::$e).unwrap()))
    };
}

fn on_self<A: IntoVal<soroban_sdk::Env, Vec<soroban_sdk::Val>>>(
    v: &V2,
    func: &str,
    args: A,
) -> Vec<Context> {
    vec![&v.env, v.w.ctx(&v.acct, func, args.into_val(&v.env))]
}

/// A session may only pay, so whatever isn't plainly a payment is out of scope.
/// A negative amount would even fill the budget up again.
#[test]
fn a_session_signs_nothing_that_only_looks_like_a_payment() {
    let v = V2::armed();
    let key = Pq::new(9);
    let p = v.session(SessionKey::MlDsa(key.key_ref(&v.env)), 30, 500);
    v.own(v.cp(), "add_session", (p,)).unwrap();
    let (me, to) = (v.acct.clone(), v.thief.clone());
    let odd: [Vec<soroban_sdk::Val>; 3] = [
        (me.clone(), to.clone(), -5i128).into_val(&v.env),
        (me, to.clone(), 5i128, 0u32).into_val(&v.env),
        (to.clone(), to, 5i128).into_val(&v.env),
    ];
    let pay = |args| vec![&v.env, v.w.ctx(&v.token(), "transfer", args)];
    for args in odd {
        refused!(v.check(K::Sp(0, &key), &pay(args.clone())), SessionScope);
        refused!(v.check(v.c(), &pay(args)), InsufficientSignature);
    }
    v.check(K::Sp(0, &key), &vec![&v.env, v.transfer_ctx(5)])
        .unwrap();
}

/// Naming the hot key's tier doesn't open the settings to the hot key.
#[test]
fn the_ed25519_key_changes_no_setting_not_even_a_stricter_one() {
    let v = V2::armed();
    let stricter = Change::Budget(v.cap(1));
    let ctx = on_self(&v, "propose", (By::Classical, stricter));
    refused!(v.check(v.c(), &ctx), InsufficientSignature);
}

#[test]
fn the_owner_alone_can_end_a_session_and_the_ed25519_key_cannot() {
    let v = V2::armed();
    let ctx = on_self(&v, "revoke_session", (0u32,));
    v.check(v.p(), &ctx).unwrap();
    refused!(v.check(v.c(), &ctx), TierNotProvided);
}

/// While both keys are asked for, one of them can protect but not pay, and
/// filling the queue is paying.
#[test]
fn during_the_hybrid_phase_one_key_protects_but_does_not_queue() {
    let v = V2::hybrid();
    let pay = (By::Owner, v.token(), v.thief.clone(), 5i128);
    let queue = on_self(&v, "queue_transfer", pay);
    refused!(v.check(v.p(), &queue), InsufficientSignature);
    v.check(v.cp(), &queue).unwrap();
    v.check(v.p(), &on_self(&v, "cancel", (By::Owner, 1u64)))
        .unwrap();
}

/// Either length alone is enough to refuse, before anything is hashed.
#[test]
fn a_key_or_a_signature_of_the_wrong_length_is_refused_first() {
    let v = V2::armed();
    let ctx = vec![&v.env, v.transfer_ctx(1)];
    let cut = |key: bool| {
        let QuantaSigV2 {
            epoch,
            expires_at,
            inner,
        } = v.sign(v.p(), &[1; 32]);
        let QuantaSig::Pq(mut p) = inner else {
            unreachable!()
        };
        if key {
            p.pk.pop_back();
        } else {
            p.sig.pop_back();
        }
        let inner = QuantaSig::Pq(p);
        let sig = QuantaSigV2 {
            epoch,
            expires_at,
            inner,
        };
        v.check_sig(&[1; 32], sig, &ctx)
    };
    let wrong: Result<(), Error> = Err(crate::code2(crate::E2::BadPqLength).unwrap());
    assert_eq!(cut(true), wrong);
    assert_eq!(cut(false), wrong);
}
