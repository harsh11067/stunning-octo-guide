use crate::{code, fails};
use quanta_account::{
    shared::{PqAlg, SpendLimit},
    QuantaError, SessionKey, SessionParams,
};
use quanta_tests::*;
use soroban_sdk::{auth::Context, vec, Address, IntoVal, Vec};

fn transfer(w: &World, token: &Address, amount: i128) -> Context {
    let args = (w.acct.clone(), Address::clone(&w.sink), amount).into_val(&w.env);
    w.ctx(token, "transfer", args)
}

fn deny(w: &World, by: By, ctxs: Vec<Context>, e: QuantaError) {
    assert_eq!(w.check(by, &ctxs).unwrap_err(), code(e).unwrap());
}

fn add(w: &World, key: SessionKey, cap: i128, life: u32) -> u32 {
    let p = SessionParams {
        key,
        limits: vec![&w.env, w.limit(cap)],
        expires_at: w.now() + life,
    };
    w.admin(w.cp(), "add_session", (p,).into_val(&w.env))
        .unwrap();
    w.client().sessions().last().unwrap()
}

#[test]
fn allowance_caps_the_classical_key() {
    let w = World::armed();
    w.spend(w.c(), 600).unwrap();
    assert!(w.spend(w.c(), 401).is_err());
    w.spend(w.c(), 400).unwrap();
    deny(
        &w,
        w.c(),
        vec![&w.env, transfer(&w, &w.token, 1)],
        QuantaError::AllowanceExceeded,
    );
    assert_eq!(w.balance(), 1_000_000 - CAP);
    // The PQ key is not capped.
    w.spend(w.p(), 5_000).unwrap();
}

#[test]
fn allowance_window_resets() {
    let w = World::armed();
    w.spend(w.c(), CAP).unwrap();
    w.advance(PERIOD - 1);
    assert!(w.spend(w.c(), 1).is_err());
    w.advance(1);
    w.spend(w.c(), CAP).unwrap();
}

#[test]
fn one_entry_with_several_transfers_is_charged_in_total() {
    let w = World::armed();
    let ctxs = vec![
        &w.env,
        transfer(&w, &w.token, 600),
        transfer(&w, &w.token, 600),
    ];
    deny(&w, w.c(), ctxs, QuantaError::AllowanceExceeded);
}

/// Regression: a cap that isn't tied to a token lets "1000" mean 1000 of the
/// most valuable token the account holds.
#[test]
fn allowance_only_covers_its_own_token() {
    let w = World::armed();
    assert!(w.spend_token(w.c(), &w.other_token, 1).is_err());
    let ctxs = vec![&w.env, transfer(&w, &w.other_token, 1)];
    deny(&w, w.c(), ctxs, QuantaError::InsufficientSignature);
}

/// Regression: an approval outlives a lockdown, so a capped key can't make one.
#[test]
fn capped_keys_cannot_approve() {
    let w = World::armed();
    let args = (w.acct.clone(), Address::clone(&w.sink), 1i128, 5_000u32).into_val(&w.env);
    let ctxs = vec![&w.env, w.ctx(&w.token, "approve", args)];
    deny(&w, w.c(), ctxs, QuantaError::InsufficientSignature);
}

#[test]
fn malformed_transfers_are_never_treated_as_spends() {
    let w = World::armed();
    let env = &w.env;
    let (me, to) = (w.acct.clone(), w.sink.clone());
    for args in [
        (me.clone(), to.clone(), -5i128).into_val(env),
        (to.clone(), me.clone(), 5i128).into_val(env),
        (me.clone(), to.clone()).into_val(env),
        (me.clone(), to.clone(), 5i128, 1u32).into_val(env),
        (me.clone(), to.clone(), 5u32).into_val(env),
        vec![env],
    ] {
        let ctxs = vec![env, w.ctx(&w.token, "transfer", args)];
        deny(&w, w.c(), ctxs, QuantaError::InsufficientSignature);
    }
    deny(&w, w.c(), vec![env], QuantaError::InsufficientSignature);
    // A self-call named `transfer` is still an admin call.
    let args = (me.clone(), to, 1i128).into_val(env);
    let ctxs = vec![env, w.ctx(&me, "transfer", args)];
    deny(&w, w.p(), ctxs, QuantaError::InsufficientSignature);
}

#[test]
fn an_admin_call_cannot_hide_behind_a_spend() {
    let w = World::armed();
    let admin = w.ctx(&w.acct, "set_sunset", (5_000u32,).into_val(&w.env));
    let ctxs = vec![&w.env, transfer(&w, &w.token, 1), admin];
    deny(&w, w.c(), ctxs.clone(), QuantaError::InsufficientSignature);
    deny(&w, w.p(), ctxs, QuantaError::InsufficientSignature);
}

#[test]
fn session_limits() {
    let w = World::armed();
    let k = Ed::new(50);
    let id = add(&w, SessionKey::Ed25519(k.pk(&w.env)), 100, 200);
    let s = By::S(id, &k);
    w.spend(s, 60).unwrap();
    deny(
        &w,
        s,
        vec![&w.env, transfer(&w, &w.token, 41)],
        QuantaError::SessionCapExceeded,
    );
    w.spend(s, 40).unwrap();
    w.advance(PERIOD);
    w.spend(s, 100).unwrap();
    // The session budget is separate from the classical allowance.
    w.spend(w.c(), CAP).unwrap();
    deny(
        &w,
        s,
        vec![&w.env, transfer(&w, &w.other_token, 1)],
        QuantaError::SessionScope,
    );
    let add_session = w.ctx(&w.acct, "add_session", vec![&w.env]);
    deny(&w, s, vec![&w.env, add_session], QuantaError::SessionScope);
    w.advance(150);
    deny(
        &w,
        s,
        vec![&w.env, transfer(&w, &w.token, 1)],
        QuantaError::SessionExpired,
    );
}

#[test]
fn session_needs_its_own_key_and_can_be_revoked() {
    let w = World::armed();
    let k = Ed::new(50);
    let id = add(&w, SessionKey::Ed25519(k.pk(&w.env)), 100, 200);
    assert!(w.spend(By::S(id, &Ed::new(51)), 1).is_err());
    assert!(w.spend(By::S(id + 1, &k), 1).is_err());
    assert!(w.spend(By::Sp(id, &w.pq), 1).is_err());
    assert!(w
        .admin(w.c(), "revoke_session", (id,).into_val(&w.env))
        .is_err());
    w.admin(w.cp(), "revoke_session", (id,).into_val(&w.env))
        .unwrap();
    deny(
        &w,
        By::S(id, &k),
        vec![&w.env, transfer(&w, &w.token, 1)],
        QuantaError::SessionNotFound,
    );
}

/// Regression: an Ed25519 session must not be able to declare itself
/// quantum-safe. The key type decides.
#[test]
fn only_ml_dsa_sessions_survive_lockdown() {
    let w = World::armed();
    let (ed, pq) = (Ed::new(50), Pq::from_seed([51; 32], PqAlg::MlDsa44));
    let a = add(&w, SessionKey::Ed25519(ed.pk(&w.env)), 100, 5_000);
    let b = add(&w, SessionKey::MlDsa(pq.key_ref(&w.env)), 100, 5_000);
    w.spend(By::S(a, &ed), 1).unwrap();
    w.spend(By::Sp(b, &pq), 1).unwrap();
    w.trip_canary();
    assert!(w.spend(By::S(a, &ed), 1).is_err());
    w.spend(By::Sp(b, &pq), 1).unwrap();
}

#[test]
fn replacing_the_pq_key_ends_all_sessions() {
    let w = World::armed();
    let k = Ed::new(50);
    let id = add(&w, SessionKey::Ed25519(k.pk(&w.env)), 100, 5_000);
    let new = Pq::new(3);
    let args = (new.key_ref(&w.env), new.pop(&w.env, &w.acct)).into_val(&w.env);
    w.admin(w.cp(), "rotate_pq", args).unwrap();
    assert!(w.client().sessions().is_empty());
    assert!(w.spend(By::S(id, &k), 1).is_err());
}

#[test]
fn session_count_and_settings_are_bounded() {
    let w = World::armed();
    let k = Ed::new(50);
    for _ in 0..16 {
        add(&w, SessionKey::Ed25519(k.pk(&w.env)), 1, 5_000);
    }
    let add_raw = |limits: Vec<SpendLimit>, expires_at: u32| {
        let p = SessionParams {
            key: SessionKey::Ed25519(k.pk(&w.env)),
            limits,
            expires_at,
        };
        w.admin(w.cp(), "add_session", (p,).into_val(&w.env))
    };
    let one = vec![&w.env, w.limit(1)];
    fails!(add_raw(one.clone(), w.now() + 5), TooManySessions);
    fails!(add_raw(one, w.now()), InvalidConfig);
    fails!(add_raw(vec![&w.env], w.now() + 5), InvalidConfig);
}

#[test]
fn quantum_at_risk_matches_the_formula() {
    let w = World::armed();
    let opened = w.now();
    let k = Ed::new(50);
    add(&w, SessionKey::Ed25519(k.pk(&w.env)), 100, 120);
    let pq = Pq::from_seed([51; 32], PqAlg::MlDsa44);
    add(&w, SessionKey::MlDsa(pq.key_ref(&w.env)), 77, 120); // not at risk
    w.spend(w.c(), 300).unwrap();
    w.spend(By::S(0, &k), 30).unwrap();

    let r = w.client().quantum_at_risk().get_unchecked(0);
    assert_eq!(r.now, (CAP - 300) + (100 - 30));
    let windows = i128::from((SUNSET - 1 - opened) / PERIOD);
    // The session spans three windows of 50 ledgers: 0-49, 50-99 and 100-119.
    assert_eq!(
        r.until_cutoff,
        Some((CAP - 300) + CAP * windows + (100 - 30) + 2 * 100)
    );

    // What it reports is really the maximum: an attacker can take it, no more.
    w.spend(w.c(), CAP - 300).unwrap();
    w.spend(By::S(0, &k), 70).unwrap();
    assert_eq!(w.client().quantum_at_risk().get_unchecked(0).now, 0);
    assert!(w.spend(w.c(), 1).is_err());
    assert!(w.spend(By::S(0, &k), 1).is_err());

    w.trip_canary();
    assert!(w.client().quantum_at_risk().is_empty());
}

#[test]
fn risk_is_unbounded_without_a_sunset() {
    let w = World::new();
    let mut p = w.arm_params();
    p.classical_sunset = None;
    w.arm(&p).unwrap();
    assert_eq!(
        w.client().quantum_at_risk().get_unchecked(0).until_cutoff,
        None
    );
}

#[test]
fn windows_stay_aligned_after_a_long_silence() {
    let w = World::armed();
    let start = w.client().config().allowances.get(0).unwrap().window_start;
    w.advance(start + 2 * PERIOD + PERIOD / 2 - w.now());
    w.spend(w.c(), CAP).unwrap();
    let a = w.client().config().allowances.get(0).unwrap();
    assert_eq!((a.window_start, a.spent), (start + 2 * PERIOD, CAP));
    // The window ends on the grid, not one period after the first spend.
    w.advance(PERIOD / 2 - 1);
    assert!(w.spend(w.c(), 1).is_err());
    w.advance(1);
    w.spend(w.c(), CAP).unwrap();
}

#[test]
fn burns_count_like_transfers_and_approvals_are_no_spend() {
    let w = World::armed();
    let one = |f: &str, args| vec![&w.env, w.ctx(&w.token, f, args)];
    let burn = |n: i128| one("burn", (w.acct.clone(), n).into_val(&w.env));
    w.check(w.c(), &burn(CAP)).unwrap();
    deny(&w, w.c(), burn(1), QuantaError::AllowanceExceeded);
    let approve = (w.acct.clone(), w.sink.clone(), 1i128, w.now() + 5).into_val(&w.env);
    deny(
        &w,
        w.c(),
        one("approve", approve),
        QuantaError::InsufficientSignature,
    );
}

#[test]
fn a_pq_signature_means_nothing_before_arming() {
    let w = World::new();
    let ctxs = vec![&w.env, transfer(&w, &w.token, 1)];
    deny(&w, w.p(), ctxs.clone(), QuantaError::NotArmed);
    deny(&w, w.cp(), ctxs, QuantaError::NotArmed);
}
