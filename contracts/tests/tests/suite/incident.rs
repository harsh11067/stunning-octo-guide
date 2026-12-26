//! The incident registry: claims by the account itself, and answers to them.

use incident_registry::{
    IncidentError, IncidentRegistry, IncidentRegistryClient, IncidentStatus, Report,
};
use quanta_tests::v2::*;
use soroban_sdk::{
    testutils::{
        storage::{Instance as _, Persistent as _},
        Address as _,
    },
    vec, Address, BytesN, IntoVal, String, Symbol,
};

fn report(v: &V2) -> Report {
    let env = &v.env;
    Report {
        authority: Symbol::new(env, "owner_pq"),
        compromised_since_ledger: v.w.now() - 10,
        disputed_txs: vec![env, BytesN::from_array(env, &[4; 32])],
        disputed_destinations: vec![env, v.thief.clone()],
        evidence_uri: String::from_str(env, "https://example.invalid/report"),
        evidence_hash: BytesN::from_array(env, &[5; 32]),
    }
}

#[test]
fn only_a_cold_key_can_dispute() {
    let v = V2::armed();
    let id = v.env.register(IncidentRegistry, ());
    let r = IncidentRegistryClient::new(&v.env, &id);
    let args = (v.acct.clone(), report(&v)).into_val(&v.env);
    // The thief holds the Ed25519 key, and mustn't get to speak.
    assert!(v.call(v.c(), &id, "file", args).is_err());
    let args = (v.acct.clone(), report(&v)).into_val(&v.env);
    v.call(v.p(), &id, "file", args).unwrap();
    let tx = BytesN::from_array(&v.env, &[4; 32]);
    assert_eq!(r.disputed(&tx, &v.acct), vec![&v.env, 1]);
    assert_eq!(r.disputed(&tx, &v.thief).len(), 0);
    assert_eq!(r.incidents_of(&v.acct), vec![&v.env, 1]);
    assert_eq!(r.incident(&1).unwrap().status, IncidentStatus::Open);
    assert!(v
        .call(v.c(), &id, "withdraw", (1u64,).into_val(&v.env))
        .is_err());
    v.call(v.p(), &id, "withdraw", (1u64,).into_val(&v.env))
        .unwrap();
    assert_eq!(r.incident(&1).unwrap().status, IncidentStatus::Withdrawn);
}

#[test]
fn the_accused_get_one_answer() {
    let v = V2::armed();
    v.env.mock_all_auths();
    let r = IncidentRegistryClient::new(&v.env, &v.env.register(IncidentRegistry, ()));
    r.file(&v.acct, &report(&v));
    let say = |who: &Address| {
        let h = BytesN::from_array(&v.env, &[6; 32]);
        let uri = String::from_str(&v.env, "https://example.invalid/answer");
        r.try_appeal(&1, who, &uri, &h).map_err(|e| e.unwrap())
    };
    assert_eq!(
        say(&Address::generate(&v.env)),
        Err(IncidentError::NotAParty)
    );
    say(&v.thief).unwrap().unwrap();
    assert_eq!(say(&v.thief), Err(IncidentError::AlreadyAppealed));
    assert_eq!(r.appeals(&1).len(), 1);
    r.resolve(&1, &String::from_str(&v.env, "returned"));
    assert_eq!(r.try_withdraw(&1), Err(Ok(IncidentError::NotOpen)));
    assert_eq!(r.try_withdraw(&2), Err(Ok(IncidentError::NotFound)));
}

#[test]
fn reports_are_bounded_and_not_from_the_future() {
    let v = V2::armed();
    v.env.mock_all_auths();
    let r = IncidentRegistryClient::new(&v.env, &v.env.register(IncidentRegistry, ()));
    let mut x = report(&v);
    x.compromised_since_ledger = v.w.now() + 1;
    assert_eq!(r.try_file(&v.acct, &x), Err(Ok(IncidentError::InFuture)));
    let mut x = report(&v);
    (0..16).for_each(|_| x.disputed_destinations.push_back(v.thief.clone()));
    assert_eq!(r.try_file(&v.acct, &x), Err(Ok(IncidentError::TooMany)));
    let mut x = report(&v);
    (0..16).for_each(|_| {
        x.disputed_txs
            .push_back(BytesN::from_array(&v.env, &[4; 32]))
    });
    assert_eq!(r.try_file(&v.acct, &x), Err(Ok(IncidentError::TooMany)));
    // Sixteen of each, and a theft in this very ledger, are fine.
    x.disputed_txs.pop_back();
    (0..15).for_each(|_| x.disputed_destinations.push_back(v.thief.clone()));
    x.compromised_since_ledger = v.w.now();
    r.file(&v.acct, &x);
}

/// A report has to outlive the argument about it, and a busy registry
/// shouldn't pay for rent it doesn't need yet.
#[test]
fn reports_are_kept_for_months() {
    let v = V2::armed();
    v.env.mock_all_auths();
    let id = v.env.register(IncidentRegistry, ());
    let r = IncidentRegistryClient::new(&v.env, &id);
    let ttl = || {
        v.env.as_contract(&id, || {
            let s = v.env.storage();
            let key = (Symbol::new(&v.env, "Of"), v.acct.clone());
            let one = s.persistent().get_ttl(&key);
            (s.instance().get_ttl(), one)
        })
    };
    const DAYS: u32 = 17_280;
    let pass = |n: u32| v.clocks(n as u64 * 5, n);
    r.file(&v.acct, &report(&v));
    assert_eq!(ttl(), (120 * DAYS, 120 * DAYS));
    pass(89 * DAYS);
    r.file(&v.acct, &report(&v));
    assert_eq!(ttl(), (31 * DAYS, 31 * DAYS), "too early to pay again");
    pass(2 * DAYS);
    r.file(&v.acct, &report(&v));
    assert_eq!(ttl(), (120 * DAYS, 120 * DAYS));
}
