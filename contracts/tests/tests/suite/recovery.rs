use crate::fails;
use quanta_account::{
    shared::{Guardians, Phase},
    Lockdown,
};
use quanta_tests::*;
use soroban_sdk::{address_payload::AddressPayload, vec, Address, IntoVal, Vec};

fn exec(w: &World) -> CallResult {
    w.call(&[], &w.acct, "recovery_execute", vec![&w.env])
}

#[test]
fn threshold_membership_and_duplicates() {
    let w = World::armed();
    let new = Pq::new(3);
    fails!(w.recover(&[0], &new, None), NotEnoughGuardians);
    fails!(w.recover(&[0, 0], &new, None), DuplicateGuardian);
    w.recover(&[0, 2], &new, None).unwrap();
    let r = w.client().recovery().unwrap();
    assert_eq!(r.new_pq, new.key_ref(&w.env));
    assert_eq!(r.execute_after, w.now() + DELAY);
}

#[test]
fn approvals_need_the_guardians_own_signatures() {
    let w = World::armed();
    let new = Pq::new(3);
    let (g0, g1) = (&w.guardians[0], &w.guardians[1]);
    let args: Vec<_> = (
        new.key_ref(&w.env),
        None::<soroban_sdk::BytesN<32>>,
        new.pop(&w.env, &w.acct),
        vec![&w.env, g0.0.clone(), g1.0.clone()],
    )
        .into_val(&w.env);
    let one = [(&g0.0, By::C(&g0.1))];
    assert!(w
        .call(&one, &w.acct, "recovery_initiate", args.clone())
        .is_err());
    let forged = [(&g0.0, By::C(&g0.1)), (&g1.0, By::C(&g0.1))];
    assert!(w.call(&forged, &w.acct, "recovery_initiate", args).is_err());
}

#[test]
fn outsiders_are_rejected() {
    let w = World::armed();
    let new = Pq::new(3);
    let args = (
        new.key_ref(&w.env),
        None::<soroban_sdk::BytesN<32>>,
        new.pop(&w.env, &w.acct),
        vec![&w.env, w.guardians[0].0.clone(), w.sink.clone()],
    )
        .into_val(&w.env);
    w.env.mock_all_auths();
    let r = w.env.try_invoke_contract::<(), soroban_sdk::Error>(
        &w.acct,
        &soroban_sdk::Symbol::new(&w.env, "recovery_initiate"),
        args,
    );
    assert_eq!(
        r.unwrap_err().ok(),
        crate::code(quanta_account::QuantaError::NotGuardian)
    );
}

#[test]
fn execute_is_permissionless_after_the_delay() {
    let w = World::armed();
    let new = Pq::new(3);
    fails!(exec(&w), RecoveryNone);
    w.recover(&[0, 1], &new, None).unwrap();
    w.advance(DELAY - 1);
    fails!(exec(&w), RecoveryNotReady);
    w.advance(1);
    exec(&w).unwrap();
    // Old keys are gone, all of them. The new one has full control.
    assert_eq!(w.client().phase(), Phase::PostQuantum);
    assert!(w.spend(w.c(), 1).is_err());
    assert!(w.spend(w.p(), 1).is_err());
    w.spend(By::P(&new), 1).unwrap();
    w.admin(
        By::P(&new),
        "set_guardians",
        (w.guardian_set(1),).into_val(&w.env),
    )
    .unwrap();
    fails!(exec(&w), RecoveryNone);
}

#[test]
fn owner_can_veto() {
    let w = World::armed();
    w.recover(&[0, 1], &Pq::new(3), None).unwrap();
    assert!(w.admin(w.c(), "recovery_veto", vec![&w.env]).is_err());
    // A thief with only the PQ key can't block the guardians either.
    assert!(w.admin(w.p(), "recovery_veto", vec![&w.env]).is_err());
    w.admin(w.cp(), "recovery_veto", vec![&w.env]).unwrap();
    w.advance(DELAY);
    fails!(exec(&w), RecoveryNone);
    fails!(w.admin(w.cp(), "recovery_veto", vec![&w.env]), RecoveryNone);

    let w = World::post_quantum();
    w.recover(&[0, 1], &Pq::new(3), None).unwrap();
    w.admin(w.p(), "recovery_veto", vec![&w.env]).unwrap();
    assert_eq!(w.client().recovery(), None);
}

#[test]
fn changing_guardians_cancels_a_pending_recovery() {
    let w = World::armed();
    w.recover(&[0, 1], &Pq::new(3), None).unwrap();
    w.admin(
        w.cp(),
        "set_guardians",
        (w.guardian_set(3),).into_val(&w.env),
    )
    .unwrap();
    w.advance(DELAY);
    fails!(exec(&w), RecoveryNone);
}

#[test]
fn recovery_can_replace_the_breakglass_sheet() {
    let w = World::armed();
    let (new, sheet) = (Pq::new(3), Wots::new(6));
    w.recover(&[0, 1], &new, Some(sheet.root_n(&w.env)))
        .unwrap();
    w.advance(DELAY);
    exec(&w).unwrap();
    assert_eq!(
        w.client().config().breakglass_root,
        Some(sheet.root_n(&w.env))
    );
}

#[test]
fn guardian_panic_needs_the_threshold_and_is_permanent() {
    let w = World::armed();
    let panic = |ids: &[usize]| {
        let mut list = Vec::new(&w.env);
        ids.iter()
            .for_each(|i| list.push_back(w.guardians[*i].0.clone()));
        let auths: std::vec::Vec<_> = ids
            .iter()
            .map(|i| (&w.guardians[*i].0, By::C(&w.guardians[*i].1)))
            .collect();
        w.call(&auths, &w.acct, "guardian_panic", (list,).into_val(&w.env))
    };
    fails!(panic(&[1]), NotEnoughGuardians);
    panic(&[1, 2]).unwrap();
    assert_eq!(w.client().config().lockdown, Lockdown::GuardianPanic);
    assert!(w.spend(w.c(), 1).is_err());
    w.advance(DELAY);
    fails!(
        w.admin(w.p(), "lift_owner_panic", vec![&w.env]),
        PermanentLockdown
    );
    fails!(panic(&[1, 2]), AlreadyLockedDown);
}

#[test]
fn without_guardians_recovery_is_off() {
    let w = World::new();
    let mut p = w.arm_params();
    p.guardians = Guardians {
        members: Vec::new(&w.env),
        threshold: 0,
        delay_ledgers: DELAY,
    };
    w.arm(&p).unwrap();
    fails!(w.recover(&[], &Pq::new(3), None), NotEnoughGuardians);
}

/// Regression: a `G...` guardian signs with Ed25519. After Q-Day an attacker
/// could forge the threshold and recover the account to a key of their own.
#[test]
fn ed25519_guardians_stop_counting_after_the_canary_trips() {
    let w = World::new();
    let g = |s: u8| -> Address {
        Address::from_payload(
            &w.env,
            AddressPayload::AccountIdPublicKeyEd25519(Ed::new(s).pk(&w.env)),
        )
    };
    let members = vec![&w.env, g(71), g(72)];
    let mut p = w.arm_params();
    p.guardians.members = members.clone();
    w.arm(&p).unwrap();
    let new = Pq::new(3);
    let (key, pop) = (new.key_ref(&w.env), new.pop(&w.env, &w.acct));

    // Even perfectly valid Ed25519 approvals fail once the canary trips, both
    // for a new request and for one that was already pending.
    w.env.mock_all_auths();
    w.client().recovery_initiate(&key, &None, &pop, &members);
    w.trip_canary();
    let denied = Err(Ok(quanta_account::QuantaError::ClassicalGuardian));
    w.advance(DELAY);
    assert_eq!(w.client().try_recovery_execute(), denied);
    assert_eq!(
        w.client()
            .try_recovery_initiate(&key, &None, &pop, &members),
        denied
    );
}
