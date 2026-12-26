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

/// The most expensive things version 3 does: a plan of several calls, signed by
/// both keys and the verifier.
fn shielded(v: &quanta_tests::v2::V2, note: &mut impl FnMut(&str)) {
    use drill_market::DrillMarket;
    use quanta_account_v2::{flag, Bound, By, Call, Change, Grant, Shield, Witness};
    use quanta_tests::v2::{DAY, FUNDS, K};
    use soroban_sdk::{token::StellarAssetClient, Symbol, Val, Vec};
    let env = &v.env;
    let w = Pq::new(90);
    let s = Shield {
        known_only: true,
        trip_percent: 90,
        trip_count: 50,
        witness: vec![
            env,
            Witness {
                key: w.key_ref(env),
                flags: flag::ALL,
            },
        ],
        landing: true,
        guardian_code: vec![env],
    };
    v.propose(v.cp(), By::Owner, Change::Shield(s)).unwrap();
    v.advance(14 * DAY);
    let id = v.client().pending().last().unwrap().id;
    v.apply(id).unwrap();
    note("apply_pending, shield");
    let market = env.register(quanta_tests::wasm("drill_market").as_slice(), ());
    let _ = DrillMarket;
    StellarAssetClient::new(env, &v.w.other_token)
        .mock_all_auths()
        .mint(&market, &FUNDS);
    env.set_auths(&[]);
    let (a, b) = (v.token(), v.w.other_token.clone());
    let pull = Grant {
        contract: a.clone(),
        func: Symbol::new(env, "transfer"),
        args: (v.acct.clone(), market.clone(), 5i128).into_val(env),
        grants: vec![env],
    };
    let swap = Call {
        contract: market.clone(),
        func: Symbol::new(env, "swap"),
        args: (v.acct.clone(), a.clone(), b.clone(), 5i128).into_val(env),
        grants: vec![env, pull],
    };
    let bound = |asset: &soroban_sdk::Address, min_change: i128| Bound {
        asset: asset.clone(),
        min_change,
    };
    let bounds = vec![env, bound(&a, -20), bound(&b, 20)];
    let calls = vec![env, swap.clone(), swap.clone(), swap.clone(), swap];
    let plan: Vec<Val> = (calls, bounds).into_val(env);
    let k = v.cp();
    let k = K::W(&k, &w, flag::ALL);
    v.own(k, "queue_execute", plan.clone()).unwrap();
    note("queue_execute, C+P-65 and verifier");
    v.advance(DAY);
    let id = v.client().queue().last().unwrap().id;
    v.open(id).unwrap();
    note("execute_queued, 4 swaps");
    v.own(k, "execute", plan).unwrap();
    note("execute, 4 swaps, C+P-65 and verifier");
}

/// The same for v2, whose code is twice the size and whose calls read more.
#[test]
fn every_v2_operation_fits_the_network_limits() {
    use quanta_account_v2::{By, Change};
    use quanta_tests::v2::{DAY, V2};
    let v = V2::from_wasm();
    let mut rows = std::vec::Vec::new();
    let mut note = |name: &str| {
        let r = v.env.cost_estimate().resources();
        rows.push((name.to_string(), r.instructions, r.mem_bytes));
    };
    v.pay(v.c(), &v.thief, 1).unwrap();
    note("v2 spend, C");
    v.pay(v.p(), &v.thief, 1).unwrap();
    note("v2 spend, P-65");
    v.pay(v.cp(), &v.thief, 1).unwrap();
    note("v2 spend, C+P-65");
    for _ in 0..quanta_account_v2::MAX_QUEUE {
        v.queue(v.p(), By::Owner, &v.thief, 1).unwrap();
    }
    note("queue_transfer, 16th item");
    v.advance(DAY / 4);
    v.open(1).unwrap();
    note("execute_queued, full queue");
    v.propose(v.cp(), By::Owner, Change::Haven(v.thief.clone()))
        .unwrap();
    note("propose, C+P");
    v.guarded(&[0, 1], "cancel", (v.by_guardians(&[0, 1]), 2u64))
        .unwrap();
    note("cancel by 2 guardians");
    v.own(v.p(), "stop", (By::Owner,)).unwrap();
    v.advance(3 * DAY);
    shielded(&v, &mut note);
    v.recover(&[0, 1], &Pq::new(3), None).unwrap();
    note("v2 recovery_initiate (2 guardians)");
    let tokens = vec![&v.env, v.token(), v.w.other_token.clone()];
    v.as_helper("sweep_to_haven", (v.by_helper(), tokens))
        .unwrap();
    note("sweep_to_haven, helper, 2 tokens");
    v.own(v.p(), "stop", (By::Owner,)).unwrap();
    note("stop, P-65, full queue");
    v.breakglass(&v.sheet, &Pq::new(4), &Wots::new(6)).unwrap();
    note("v2 breakglass_rotate");
    for (name, cpu, mem) in &rows {
        println!("{name:<42} {cpu:>12} {:>5}% {mem:>11}", cpu * 100 / MAX_CPU);
        assert!(*cpu < MAX_CPU / 2, "{name} uses over half the CPU limit");
        assert!(*mem < MAX_MEM / 2, "{name} uses over half the memory limit");
    }
}
