//! Every cell of the sufficiency matrix, read from `docs/ARCHITECTURE.md` §2.5 so
//! that the document and the contract can't drift apart.

use quanta_account::{SessionKey, SessionParams};
use quanta_shared::PqAlg;
use quanta_tests::*;
use soroban_sdk::{vec, Address, IntoVal};

const DOC: &str = include_str!("../../../../docs/ARCHITECTURE.md");
const KINDS: [&str; 6] = ["C", "P", "C+P", "S", "S*", "B"];

fn rows() -> Vec<(String, Vec<Vec<String>>)> {
    let table = DOC.split("suite/matrix.rs. -->").nth(1).unwrap();
    let rows: Vec<_> = table
        .lines()
        .skip_while(|l| !l.starts_with("|---"))
        .skip(1)
        .take_while(|l| l.starts_with('|'))
        .map(|l| {
            let mut cells = l.trim_matches('|').split('|').map(str::trim);
            let phase = cells.next().unwrap().to_string();
            let cells = cells
                .map(|c| c.split(',').map(|k| k.trim().to_string()).collect())
                .collect();
            (phase, cells)
        })
        .collect();
    assert_eq!(rows.len(), 5, "matrix not found in docs/ARCHITECTURE.md");
    rows
}

struct Fixture {
    w: World,
    s_ed: Ed,
    s_pq: Pq,
}

fn fixture(phase: &str, from: &str) -> Fixture {
    let (s_ed, s_pq) = (Ed::new(50), Pq::from_seed([51; 32], PqAlg::MlDsa44));
    let w = World::new();
    if phase != "Classical" {
        w.arm(&w.arm_params()).unwrap();
        for key in [
            SessionKey::Ed25519(s_ed.pk(&w.env)),
            SessionKey::MlDsa(s_pq.key_ref(&w.env)),
        ] {
            let p = SessionParams {
                key,
                limits: vec![&w.env, w.limit(CAP)],
                expires_at: w.now() + 10_000,
            };
            w.admin(w.cp(), "add_session", (p,).into_val(&w.env))
                .unwrap();
        }
    }
    let target = if phase == "Lockdown" { from } else { phase };
    if matches!(target, "Hybrid" | "PostQuantum") {
        w.admin(w.cp(), "begin_migration", vec![&w.env]).unwrap();
    }
    if target == "PostQuantum" {
        w.advance(DWELL);
        w.admin(w.cp(), "finalize_migration", vec![&w.env]).unwrap();
    }
    if phase == "Lockdown" {
        w.trip_canary();
        assert!(w.client().sync_canaries());
    }
    Fixture { w, s_ed, s_pq }
}

fn check_row(phase: &str, from: &str, cells: &[Vec<String>]) -> usize {
    let mut n = 0;
    for kind in KINDS {
        for (col, allowed) in cells.iter().enumerate() {
            // Column 1 covers two different requests.
            for variant in 0..if col == 1 { 2 } else { 1 } {
                let f = fixture(phase, from);
                let w = &f.w;
                let by = match kind {
                    "C" => w.c(),
                    "P" => w.p(),
                    "C+P" => w.cp(),
                    "S" => By::S(0, &f.s_ed),
                    "S*" => By::Sp(1, &f.s_pq),
                    _ => By::B(&w.sheet),
                };
                let sink = Address::clone(&w.sink);
                let transfer = |amount: i128| {
                    let args = (w.acct.clone(), sink.clone(), amount).into_val(&w.env);
                    w.ctx(&w.token, "transfer", args)
                };
                let ctx = match (col, variant) {
                    (0, _) => transfer(1),
                    (1, 0) => transfer(CAP + 1),
                    (1, _) => w.ctx(&w.token, "approve", vec![&w.env]),
                    (2, _) => w.ctx(&w.acct, "set_sunset", vec![&w.env]),
                    _ => w.ctx(&w.acct, "breakglass_rotate", vec![&w.env]),
                };
                let got = w.check(by, &vec![&w.env, ctx]);
                let mut want = allowed.iter().any(|k| k == kind);
                if from == "PostQuantum" && phase == "Lockdown" && kind == "C+P" {
                    want = false; // NoClassicalKey, as documented
                }
                assert_eq!(
                    got.is_ok(),
                    want,
                    "{phase} (from {from}), column {col}.{variant}, {kind}: {got:?}"
                );
                n += 1;
            }
        }
    }
    n
}

macro_rules! matrix {
    ($($name:ident: $phase:literal from $from:literal;)+) => {$(
        #[test]
        fn $name() {
            let rows = rows();
            let (_, cells) = rows.iter().find(|(p, _)| p == $phase).unwrap();
            assert_eq!(cells.len(), 4);
            assert_eq!(check_row($phase, $from, cells), KINDS.len() * 5);
        }
    )+};
}

matrix! {
    classical: "Classical" from "";
    armed: "Armed" from "";
    hybrid: "Hybrid" from "";
    post_quantum: "PostQuantum" from "";
    lockdown_from_armed: "Lockdown" from "Armed";
    lockdown_from_hybrid: "Lockdown" from "Hybrid";
    lockdown_from_post_quantum: "Lockdown" from "PostQuantum";
}
