use crate::fails;
use quanta_account::{shared::Phase, Lockdown};
use quanta_tests::*;
use soroban_sdk::{contract, contractimpl, vec, Env, IntoVal};

#[test]
fn sync_latches_only_after_a_trip() {
    let w = World::armed();
    assert!(!w.client().sync_canaries());
    assert_eq!(w.client().config().lockdown, Lockdown::None);
    w.trip_canary();
    assert!(w.client().sync_canaries());
    let want = Lockdown::CanaryTripped(w.canary.clone());
    assert_eq!(w.client().config().lockdown, want);
    assert!(w.client().sync_canaries());
}

#[test]
fn classical_signatures_die_with_the_canary_even_without_a_sync() {
    let w = World::armed();
    w.spend(w.c(), 1).unwrap();
    w.trip_canary();
    assert!(w.spend(w.c(), 1).is_err());
    // Not stored yet, because a rejected call can't write, but already visible.
    assert_eq!(w.client().config().lockdown, Lockdown::None);
    assert_eq!(
        w.client().lockdown(),
        Lockdown::CanaryTripped(w.canary.clone())
    );
    w.spend(w.p(), 10_000).unwrap();
}

#[test]
fn sunset_latches_at_its_ledger() {
    let w = World::armed();
    w.advance(SUNSET - 1 - w.now());
    w.spend(w.c(), 1).unwrap();
    w.advance(1);
    assert!(w.spend(w.c(), 1).is_err());
    assert_eq!(w.client().lockdown(), Lockdown::Sunset);
    assert!(w.client().sync_canaries());
    assert_eq!(w.client().config().lockdown, Lockdown::Sunset);
}

#[test]
fn sunset_only_moves_earlier() {
    let w = World::armed();
    let set = |l: u32| w.admin(w.cp(), "set_sunset", (l,).into_val(&w.env));
    fails!(set(SUNSET + 1), SunsetNotMonotone);
    set(SUNSET - 1).unwrap();
    set(SUNSET - 1).unwrap(); // repeating it is harmless
    fails!(set(SUNSET), SunsetNotMonotone);
    set(w.now()).unwrap();
    assert_eq!(w.client().config().lockdown, Lockdown::Sunset);
}

/// Regression: if the PQ key alone could panic, a thief holding only that key
/// could force a lockdown, which then removes the Ed25519 requirement.
#[test]
fn stolen_pq_key_cannot_use_panic_to_take_over() {
    let w = World::armed();
    assert!(w.admin(w.p(), "panic_lockdown", vec![&w.env]).is_err());
    assert!(w.admin(w.c(), "panic_lockdown", vec![&w.env]).is_err());
    w.admin(w.cp(), "panic_lockdown", vec![&w.env]).unwrap();
    assert!(w.spend(w.c(), 1).is_err());
    fails!(
        w.admin(w.p(), "panic_lockdown", vec![&w.env]),
        AlreadyLockedDown
    );
}

#[test]
fn owner_panic_lifts_after_the_delay() {
    let w = World::armed();
    fails!(
        w.admin(w.cp(), "lift_owner_panic", vec![&w.env]),
        NotLockedDown
    );
    w.admin(w.cp(), "panic_lockdown", vec![&w.env]).unwrap();
    fails!(
        w.admin(w.p(), "lift_owner_panic", vec![&w.env]),
        LiftNotReady
    );
    w.advance(DELAY);
    w.admin(w.p(), "lift_owner_panic", vec![&w.env]).unwrap();
    w.spend(w.c(), 1).unwrap();
}

#[test]
fn a_trip_makes_an_owner_panic_permanent() {
    let w = World::armed();
    w.admin(w.cp(), "panic_lockdown", vec![&w.env]).unwrap();
    w.advance(DELAY);
    w.trip_canary();
    fails!(
        w.admin(w.p(), "lift_owner_panic", vec![&w.env]),
        PermanentLockdown
    );
    w.client().sync_canaries();
    assert_eq!(
        w.client().config().lockdown,
        Lockdown::CanaryTripped(w.canary.clone())
    );
}

#[test]
fn permanent_lockdowns_cannot_be_lifted() {
    let w = World::armed();
    w.advance(SUNSET);
    w.client().sync_canaries();
    w.advance(DELAY * 10);
    fails!(
        w.admin(w.p(), "lift_owner_panic", vec![&w.env]),
        PermanentLockdown
    );
}

#[test]
fn a_tripped_canary_cannot_be_unsubscribed() {
    let w = World::armed();
    w.trip_canary();
    let none = (soroban_sdk::Vec::<soroban_sdk::Address>::new(&w.env),);
    w.admin(w.p(), "set_canaries", none.into_val(&w.env))
        .unwrap();
    assert_eq!(
        w.client().config().lockdown,
        Lockdown::CanaryTripped(w.canary.clone())
    );
}

#[test]
fn locked_account_finalizes_with_pq_alone() {
    let w = World::armed();
    w.trip_canary();
    assert!(w.admin(w.c(), "finalize_migration", vec![&w.env]).is_err());
    w.admin(w.p(), "finalize_migration", vec![&w.env]).unwrap();
    assert_eq!(w.client().phase(), Phase::PostQuantum);
    assert_eq!(w.client().config().classical, None);
}

#[test]
fn canaries_do_not_affect_a_classical_phase_account() {
    // There is no PQ key to fall back to, so locking would only brick it.
    let w = World::new();
    w.trip_canary();
    assert!(!w.client().sync_canaries());
    w.spend(w.c(), 1).unwrap();
}

#[contract]
struct FlakyCanary;
#[contractimpl]
impl FlakyCanary {
    pub fn is_tripped(env: Env) -> bool {
        if env.ledger().sequence() > START + 5 {
            panic!("unreadable");
        }
        false
    }
}

/// An unreadable canary blocks Ed25519, but must neither lock the account
/// permanently nor stand in the way of its PQ paths.
#[test]
fn unreadable_canary_fails_closed_without_bricking() {
    let w = World::new();
    let mut p = w.arm_params();
    p.canaries = vec![&w.env, w.env.register(FlakyCanary, ())];
    w.arm(&p).unwrap();
    w.spend(w.c(), 1).unwrap();
    w.advance(10);
    assert!(w.spend(w.c(), 1).is_err());
    assert!(!w.client().sync_canaries());
    w.spend(w.p(), 1).unwrap();
    assert!(w.admin(w.p(), "begin_migration", vec![&w.env]).is_err());
    let good = (vec![&w.env, w.canary.clone()],).into_val(&w.env);
    w.admin(w.cp(), "set_canaries", good).unwrap();
    w.spend(w.c(), 1).unwrap();
}

#[test]
fn the_first_permanent_reason_is_kept() {
    let w = World::armed();
    w.trip_canary();
    assert!(w.client().sync_canaries());
    let first = w.client().config();
    w.advance(SUNSET);
    assert!(w.client().sync_canaries());
    assert_eq!(w.client().config(), first);
}
