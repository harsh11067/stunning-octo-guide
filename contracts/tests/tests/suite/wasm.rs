//! Tests that need the compiled contracts: the factory, and what each
//! authorization mode costs.

use quanta_account::{
    shared::{Genesis, InitConfig, Phase, PqAlg, PqSig},
    QuantaAccountClient, SessionKey, SessionParams,
};
use quanta_tests::*;
use soroban_sdk::{contractclient, vec, Address, BytesN, Env, IntoVal};

#[contractclient(name = "FactoryClient")]
#[allow(dead_code)]
trait Factory {
    fn deploy(env: Env, salt: BytesN<32>, init: InitConfig, pop: Option<PqSig>) -> Address;
    fn predict(env: Env, salt: BytesN<32>, init: InitConfig) -> Address;
    fn count(env: Env) -> u32;
    fn account_wasm(env: Env) -> BytesN<32>;
}

fn factory(w: &World) -> FactoryClient<'_> {
    let hash = w
        .env
        .deployer()
        .upload_contract_wasm(wasm("quanta_account").as_slice());
    let id = w
        .env
        .register(wasm("quanta_factory").as_slice(), (hash.clone(),));
    let f = FactoryClient::new(&w.env, &id);
    assert_eq!(f.account_wasm(), hash);
    f
}

#[test]
fn factory_deploys_an_armed_account_at_the_predicted_address() {
    let w = World::from_wasm();
    let f = factory(&w);
    let salt = BytesN::from_array(&w.env, &[1; 32]);
    let init = InitConfig {
        classical: w.ed.pk(&w.env),
        genesis: Genesis::Armed(w.arm_params()),
    };
    let predicted = f.predict(&salt, &init);
    let pop = Some(w.pq.pop(&w.env, &predicted));
    assert_eq!(f.deploy(&salt, &init, &pop), predicted);
    assert_eq!(f.count(), 1);
    assert_eq!(
        QuantaAccountClient::new(&w.env, &predicted).phase(),
        Phase::Armed
    );
    assert!(f.try_deploy(&salt, &init, &pop).is_err());
    assert_eq!(f.count(), 1);
}

/// Regression: with `address = f(salt)` an attacker could deploy a victim's
/// address first, with the attacker's own guardians.
#[test]
fn factory_address_commits_to_the_whole_configuration() {
    let w = World::from_wasm();
    let f = factory(&w);
    let salt = BytesN::from_array(&w.env, &[1; 32]);
    let init = |threshold| {
        let mut p = w.arm_params();
        p.guardians.threshold = threshold;
        InitConfig {
            classical: w.ed.pk(&w.env),
            genesis: Genesis::Armed(p),
        }
    };
    let victim = f.predict(&salt, &init(2));
    assert_ne!(victim, f.predict(&salt, &init(1)));
    // The victim's published proof doesn't fit the attacker's variant either.
    let pop = Some(w.pq.pop(&w.env, &victim));
    assert!(f.try_deploy(&salt, &init(1), &pop).is_err());
    assert!(f.try_deploy(&salt, &init(2), &None).is_err());
    assert_eq!(f.deploy(&salt, &init(2), &pop), victim);
}

/// Network limits read from testnet on 2026-12-23 (`stellar network settings`).
const MAX_CPU: i64 = 400_000_000;
const MAX_MEM: i64 = 41_943_040;

#[test]
fn every_operation_fits_the_network_limits() {
    let mut w = World::from_wasm();
    let mut rows = std::vec::Vec::new();
    let mut note = |w: &World, name: &str| {
        let r = w.env.cost_estimate().resources();
        rows.push((name.to_string(), r.instructions, r.mem_bytes));
    };
    w.spend(w.c(), 1).unwrap();
    note(&w, "spend, Classical phase");
    w.arm(&w.arm_params()).unwrap();
    note(&w, "arm (ML-DSA-65 PoP)");
    w.spend(w.c(), 1).unwrap();
    note(&w, "spend, Armed, C (reads canary)");
    let k = Ed::new(50);
    let p = SessionParams {
        key: SessionKey::Ed25519(k.pk(&w.env)),
        limits: vec![&w.env, w.limit(CAP)],
        expires_at: w.now() + 5_000,
    };
    w.admin(w.cp(), "add_session", (p,).into_val(&w.env))
        .unwrap();
    note(&w, "add_session, C+P");
    w.spend(By::S(0, &k), 1).unwrap();
    note(&w, "spend, session (reads canary)");
    w.spend(w.p(), 1).unwrap();
    note(&w, "spend, P-65");
    w.spend(w.cp(), 1).unwrap();
    note(&w, "spend, C+P-65");
    w.recover(&[0, 1], &Pq::new(3), None).unwrap();
    note(&w, "recovery_initiate (2 Ed25519 guardians)");
    w.admin(w.cp(), "recovery_veto", vec![&w.env]).unwrap();
    note(&w, "recovery_veto, C+P");
    let next = Wots::new(6);
    for (alg, name) in [(PqAlg::MlDsa44, "44"), (PqAlg::MlDsa87, "87")] {
        let new = Pq::from_seed([9; 32], alg);
        let args = (new.key_ref(&w.env), new.pop(&w.env, &w.acct)).into_val(&w.env);
        w.admin(w.cp(), "rotate_pq", args).unwrap();
        w.pq = new;
        w.spend(w.p(), 1).unwrap();
        note(&w, &format!("spend, P-{name}"));
    }
    let new = Pq::new(4);
    let args = (
        new.key_ref(&w.env),
        next.root_n(&w.env),
        new.pop(&w.env, &w.acct),
    );
    w.admin(By::B(&w.sheet), "breakglass_rotate", args.into_val(&w.env))
        .unwrap();
    note(&w, "breakglass_rotate (WOTS + PoP)");
    w.trip_canary();
    note(&w, "canary trip");
    w.client().sync_canaries();
    note(&w, "sync_canaries (latches)");

    println!(
        "{:<42} {:>12} {:>6} {:>11}",
        "operation", "cpu", "% max", "memory"
    );
    for (name, cpu, mem) in &rows {
        println!("{name:<42} {cpu:>12} {:>5}% {mem:>11}", cpu * 100 / MAX_CPU);
        assert!(*cpu < MAX_CPU / 2, "{name} uses over half the CPU limit");
        assert!(*mem < MAX_MEM / 2, "{name} uses over half the memory limit");
    }
}
