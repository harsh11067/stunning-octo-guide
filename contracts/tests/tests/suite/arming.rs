use crate::{bad_signature, fails, host_trap};
use quanta_account::{
    shared::{ArmParams, Phase, PqAlg, PqSig},
    Lockdown, PqCommitment,
};
use quanta_tests::*;
use soroban_sdk::{testutils::Events as _, vec, Address, Bytes, Env, IntoVal, Val, Vec};

fn arm_args(env: &Env, p: &ArmParams, pop: PqSig) -> Vec<Val> {
    (p.clone(), pop).into_val(env)
}

#[test]
fn arm_stores_everything() {
    let w = World::new();
    let p = w.arm_params();
    w.arm(&p).unwrap();
    let c = w.client().config();
    assert_eq!(c.phase, Phase::Armed);
    assert_eq!(c.classical, Some(w.ed.pk(&w.env)));
    assert_eq!(c.pq, PqCommitment::Key(p.pq));
    assert_eq!(c.breakglass_root, p.breakglass_root);
    assert_eq!(c.canaries, p.canaries);
    assert_eq!(c.classical_sunset, Some(SUNSET));
    assert_eq!(c.allowances.get_unchecked(0).per_period, CAP);
    assert_eq!(c.lockdown, Lockdown::None);
    assert_eq!(w.client().guardians(), Some(p.guardians));
}

#[test]
fn arm_emits_events() {
    let w = World::new();
    w.arm(&w.arm_params()).unwrap();
    let mine = w.env.events().all().filter_by_contract(&w.acct);
    assert_eq!(mine.events().len(), 2); // armed, phase
}

#[test]
fn arm_works_with_every_parameter_set() {
    for alg in [PqAlg::MlDsa44, PqAlg::MlDsa65, PqAlg::MlDsa87] {
        let mut w = World::new();
        w.pq = Pq::from_seed([8; 32], alg);
        w.arm(&w.arm_params()).unwrap();
        w.spend(w.p(), CAP * 5).unwrap();
        w.spend(w.cp(), CAP * 5).unwrap();
    }
}

#[test]
fn pop_from_another_key_is_rejected() {
    let w = World::new();
    let pop = Pq::new(3).pop(&w.env, &w.acct);
    let args = arm_args(&w.env, &w.arm_params(), pop);
    fails!(w.admin(w.c(), "arm", args), PqKeyMismatch);
}

#[test]
fn pop_for_another_account_is_rejected() {
    let w = World::new();
    let pop = w.pq.pop(&w.env, &w.guardians[0].0);
    let args = arm_args(&w.env, &w.arm_params(), pop);
    // A host trap, not one of our own errors: everything up to the signature
    // was accepted. The same call with an honest proof works.
    assert_eq!(w.admin(w.c(), "arm", args).unwrap_err(), Some(host_trap()));
    w.arm(&w.arm_params()).unwrap();
}

#[test]
fn auth_signature_is_not_a_pop() {
    // Right message, but signed under the authorization context.
    let w = World::new();
    let r = w.pq.key_ref(&w.env);
    let m = to_vec(&shared::pop::message(&w.env, &w.acct, r.alg, &r.pk_hash));
    let pop = w.pq.sign(&w.env, &m, shared::AUTH_CONTEXT);
    let args = arm_args(&w.env, &w.arm_params(), pop);
    // A host trap, not one of our own errors: everything up to the signature
    // was accepted. The same call with an honest proof works.
    assert_eq!(w.admin(w.c(), "arm", args).unwrap_err(), Some(host_trap()));
    w.arm(&w.arm_params()).unwrap();
}

#[test]
fn wrong_lengths_are_rejected_for_every_parameter_set() {
    for alg in [PqAlg::MlDsa44, PqAlg::MlDsa65, PqAlg::MlDsa87] {
        let mut w = World::new();
        w.pq = Pq::from_seed([8; 32], alg);
        let good = w.pq.pop(&w.env, &w.acct);
        let shorter = |b: &Bytes| b.slice(..b.len() - 1);
        let longer = |b: &Bytes| {
            let mut b = b.clone();
            b.push_back(0);
            b
        };
        for bad in [
            PqSig {
                pk: shorter(&good.pk),
                sig: good.sig.clone(),
            },
            PqSig {
                pk: longer(&good.pk),
                sig: good.sig.clone(),
            },
            PqSig {
                pk: good.pk.clone(),
                sig: shorter(&good.sig),
            },
            PqSig {
                pk: good.pk.clone(),
                sig: longer(&good.sig),
            },
        ] {
            let args = arm_args(&w.env, &w.arm_params(), bad);
            fails!(w.admin(w.c(), "arm", args), BadPqLength);
        }
    }
}

#[test]
fn arm_twice_is_rejected() {
    let w = World::armed();
    let args = arm_args(&w.env, &w.arm_params(), w.pq.pop(&w.env, &w.acct));
    fails!(w.admin(w.cp(), "arm", args), WrongPhase);
}

#[test]
fn arm_needs_authorization() {
    let w = World::new();
    let args = arm_args(&w.env, &w.arm_params(), w.pq.pop(&w.env, &w.acct));
    assert!(w.call(&[], &w.acct, "arm", args.clone()).is_err());
    let thief = Ed::new(66);
    assert!(w.admin(By::C(&thief), "arm", args).is_err());
}

#[test]
fn arm_rejects_bad_settings() {
    let w = World::new();
    let ok = w.arm_params();
    let edit = |f: &dyn Fn(&mut ArmParams)| {
        let mut p = ok.clone();
        f(&mut p);
        w.arm(&p)
    };
    fails!(edit(&|p| p.classical_sunset = Some(w.now())), InvalidConfig);
    fails!(edit(&|p| p.guardians.threshold = 4), InvalidConfig);
    fails!(edit(&|p| p.guardians.threshold = 0), InvalidConfig);
    fails!(edit(&|p| p.guardians.delay_ledgers = 1), InvalidConfig);
    fails!(
        edit(&|p| p.guardians.members.push_back(w.guardians[0].0.clone())),
        DuplicateGuardian
    );
    fails!(
        edit(&|p| p.guardians.members.push_back(w.acct.clone())),
        InvalidConfig
    );
    fails!(edit(&|p| p.allowances.push_back(w.limit(5))), InvalidConfig);
    fails!(
        edit(&|p| p.allowances = vec![&w.env, w.limit(0)]),
        InvalidConfig
    );
    // Not a canary at all, and one that already tripped.
    fails!(
        edit(&|p| p.canaries = vec![&w.env, w.token.clone()]),
        CanaryNotAlive
    );
    w.trip_canary();
    fails!(edit(&|_| {}), CanaryNotAlive);
}

#[test]
fn migration_happy_path() {
    let w = World::post_quantum();
    let c = w.client().config();
    assert_eq!(c.phase, Phase::PostQuantum);
    assert_eq!(c.classical, None);
    assert!(w.client().quantum_at_risk().is_empty());
    w.spend(w.p(), 500_000).unwrap();
    assert!(w.spend(w.c(), 1).is_err());
    assert!(w.spend(w.cp(), 1).is_err());
}

#[test]
fn finalize_waits_for_the_dwell_time() {
    let w = World::hybrid();
    fails!(
        w.admin(w.cp(), "finalize_migration", vec![&w.env]),
        HybridDwellNotMet
    );
    w.advance(DWELL - 1);
    fails!(
        w.admin(w.cp(), "finalize_migration", vec![&w.env]),
        HybridDwellNotMet
    );
    w.advance(1);
    w.admin(w.cp(), "finalize_migration", vec![&w.env]).unwrap();
}

#[test]
fn phase_never_moves_backwards() {
    let w = World::post_quantum();
    let env = &w.env;
    let args = arm_args(env, &w.arm_params(), w.pq.pop(env, &w.acct));
    fails!(w.admin(w.p(), "arm", args), WrongPhase);
    fails!(w.admin(w.p(), "begin_migration", vec![env]), WrongPhase);
    fails!(w.admin(w.p(), "finalize_migration", vec![env]), WrongPhase);
    let w = World::armed();
    fails!(
        w.admin(w.cp(), "finalize_migration", vec![&w.env]),
        WrongPhase
    );
    let w = World::hybrid();
    fails!(w.admin(w.cp(), "begin_migration", vec![&w.env]), WrongPhase);
}

#[test]
fn rotate_needs_the_current_key_and_a_pop_of_the_new_one() {
    let w = World::post_quantum();
    let new = Pq::new(3);
    let key = new.key_ref(&w.env);
    let good = (key.clone(), new.pop(&w.env, &w.acct)).into_val(&w.env);
    assert!(w
        .admin(By::P(&new), "rotate_pq", Vec::clone(&good))
        .is_err());
    let wrong_pop = (key, w.pq.pop(&w.env, &w.acct)).into_val(&w.env);
    fails!(w.admin(w.p(), "rotate_pq", wrong_pop), PqKeyMismatch);
    w.admin(w.p(), "rotate_pq", good).unwrap();
    assert!(w.spend(w.p(), 1).is_err());
    w.spend(By::P(&new), 1).unwrap();
}

#[test]
fn a_consumed_auth_entry_cannot_be_replayed() {
    let w = World::post_quantum();
    let args: Vec<Val> = (w.acct.clone(), Address::clone(&w.sink), 7i128).into_val(&w.env);
    let e = w.entry(&w.acct, w.p(), &w.token, "transfer", &args);
    w.submit(std::slice::from_ref(&e), &w.token, "transfer", args.clone())
        .unwrap();
    assert!(w.submit(&[e], &w.token, "transfer", args).is_err());
}

#[test]
fn only_our_signing_context_verifies() {
    let w = World::post_quantum();
    let payload = [0x5a; 32];
    let ctxs = vec![&w.env, w.ctx(&w.token, "anything", vec![&w.env])];
    let try_ctx = |c: &[u8]| {
        let sig = quanta_account::QuantaSig::Pq(w.pq.sign(&w.env, &payload, c));
        w.check_raw(&payload, sig.into_val(&w.env), &ctxs)
    };
    assert_eq!(try_ctx(shared::AUTH_CONTEXT), Ok(()));
    for other in [&b""[..], b"nido-mldsa-v1", shared::POP_CONTEXT] {
        assert_eq!(try_ctx(other), Err(bad_signature()));
    }
}

#[test]
fn auth_extends_the_ttl() {
    use soroban_sdk::testutils::storage::Instance as _;
    let w = World::post_quantum();
    w.advance(2_000_000);
    w.spend(w.p(), 1).unwrap();
    let ttl = w
        .env
        .as_contract(&w.acct, || w.env.storage().instance().get_ttl());
    assert!(ttl >= 30 * 17_280, "{ttl}");
}

#[test]
fn every_maximum_is_allowed_and_one_more_is_not() {
    use quanta_account::{MAX_CANARIES, MAX_GUARDIANS, MAX_LIMITS, MIN_RECOVERY_DELAY};
    use soroban_sdk::testutils::Address as _;
    let full = |extra: u32| {
        let w = World::new();
        let mut p = w.arm_params();
        p.guardians.delay_ledgers = MIN_RECOVERY_DELAY;
        p.canaries = vec![&w.env];
        (0..MAX_CANARIES).for_each(|_| {
            p.canaries
                .push_back(register_canary(&w.env, &w.canary_key, &w.token))
        });
        p.allowances = vec![&w.env];
        p.guardians.members = vec![&w.env];
        (0..MAX_LIMITS).for_each(|_| {
            let mut l = w.limit(1);
            l.token = Address::generate(&w.env);
            p.allowances.push_back(l);
        });
        (0..MAX_GUARDIANS).for_each(|_| p.guardians.members.push_back(Address::generate(&w.env)));
        match extra {
            1 => p.canaries.push_back(w.canary.clone()),
            2 => p.allowances.push_back(w.limit(1)),
            3 => p.guardians.members.push_back(Address::generate(&w.env)),
            4 => p.guardians.delay_ledgers -= 1,
            _ => {}
        }
        w.arm(&p)
    };
    full(0).unwrap();
    for extra in 1..=4 {
        fails!(full(extra), InvalidConfig);
    }
}
