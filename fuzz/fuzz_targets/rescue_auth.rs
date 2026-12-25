#![no_main]
//! v2 authorization under bent signatures, bent envelopes and made-up
//! arguments. Whatever `__check_auth` accepts must be a genuine signature, in
//! its epoch and its time, from a key as cold as the call claims.

use libfuzzer_sys::fuzz_target;
use quanta_account_v2::By;
use quanta_tests::v2::{BUDGET, K, V2};
use soroban_sdk::{
    auth::Context,
    vec,
    xdr::{Limits, ReadXdr, ScVal, WriteXdr},
    BytesN, Env, Error, IntoVal, TryFromVal, Val, Vec,
};
use std::cell::RefCell;

const PAYLOAD: [u8; 32] = [0x5a; 32];
const CALLS: [&str; 12] = [
    "queue_transfer",
    "queue_approve",
    "release_early",
    "cancel",
    "stop",
    "bump_epoch",
    "freeze",
    "unfreeze",
    "sweep_to_haven",
    "pin",
    "propose",
    "breakglass_rotate",
];

struct Case {
    v: V2,
    /// Coldness of the key: 1 for Ed25519, 2 for the owner's, 9 for the sheet.
    signatures: std::vec::Vec<(u32, ScVal, std::vec::Vec<u8>)>,
}

impl Case {
    fn new(v: V2) -> Self {
        let keys: [(u32, K); 4] = [(1, v.c()), (2, v.p()), (2, v.cp()), (9, K::B(&v.sheet))];
        let signatures = keys
            .map(|(tier, k)| {
                let s: Val = v.sign(k, &PAYLOAD).into_val(&v.env);
                let s = ScVal::try_from_val(&v.env, &s).unwrap();
                let bytes = s.to_xdr(Limits::none()).unwrap();
                (tier, s, bytes)
            })
            .to_vec();
        Case { v, signatures }
    }
    fn accepts(&self, sig: &ScVal, contexts: &Vec<Context>) -> bool {
        let env: &Env = &self.v.env;
        let Ok(sig) = Val::try_from_val(env, sig) else {
            return false;
        };
        env.try_invoke_contract_check_auth::<Error>(
            &self.v.acct,
            &BytesN::from_array(env, &PAYLOAD),
            sig,
            contexts,
        )
        .is_ok()
    }
}

fn cases() -> [Case; 3] {
    [V2::armed(), V2::hybrid(), V2::post_quantum()].map(|v| {
        let case = Case::new(v);
        let args = (By::Owner,).into_val(&case.v.env);
        let ctx = vec![&case.v.env, case.v.w.ctx(&case.v.acct, "stop", args)];
        // Otherwise a target that refuses everything would look fine.
        assert!(case.accepts(&case.signatures[1].1, &ctx));
        case
    })
}

thread_local!(static STATE: RefCell<(usize, Option<[Case; 3]>)> = const { RefCell::new((0, None)) });

fuzz_target!(|data: &[u8]| {
    let [phase, key, call, who, split, rest @ ..] = data else {
        return;
    };
    let (made_up, edits) = rest.split_at((*split as usize).min(rest.len()));
    STATE.with_borrow_mut(|(runs, all)| {
        if *runs % 500 == 0 {
            *all = Some(cases());
        }
        *runs += 1;
        let case = &all.as_ref().unwrap()[*phase as usize % 3];
        let (v, env) = (&case.v, &case.v.env);
        let (tier, genuine, bytes) = &case.signatures[*key as usize % 4];
        let limits = || Limits {
            depth: 50,
            len: 100_000,
        };

        // The first argument names an authority, or is whatever the fuzzer likes.
        let named: Val = match who % 5 {
            0 => By::Classical.into_val(env),
            1 => By::Owner.into_val(env),
            2 => By::Anyone.into_val(env),
            3 => v.by_helper().into_val(env),
            _ => match ScVal::from_xdr(made_up, limits()) {
                Ok(x) => match Val::try_from_val(env, &x) {
                    Ok(x) => x,
                    Err(_) => return,
                },
                Err(_) => return,
            },
        };
        let by = By::try_from_val(env, &named).ok();
        let (name, ctx) = match *call as usize % (CALLS.len() + 1) {
            i if i < CALLS.len() => (CALLS[i], v.w.ctx(&v.acct, CALLS[i], vec![env, named])),
            _ => ("transfer", v.transfer_ctx(BUDGET + 1)),
        };
        let contexts = vec![env, ctx];

        let mut bent = bytes.clone();
        for e in edits.chunks_exact(3).take(8) {
            let at = u16::from_le_bytes([e[0], e[1]]) as usize % bent.len();
            bent[at] ^= e[2];
        }
        let Ok(sig) = ScVal::from_xdr(&bent, limits()) else {
            return;
        };
        if !case.accepts(&sig, &contexts) {
            return;
        }
        assert!(sig == *genuine, "bent signature accepted for {name}");
        assert_ne!(name, "transfer", "paid more than the budget");
        assert_eq!(*tier == 9, name == "breakglass_rotate", "{name}, key {key}");
        if *tier < 9 {
            match by {
                Some(By::Owner) => assert!(*tier >= 2, "{name}: tier not provided"),
                Some(By::Classical) => {}
                // Anything else is an owner's matter, if it is anything at all.
                _ => assert!(*tier >= 2, "{name}: a hot key in someone's name"),
            }
            if name == "propose" {
                assert!(*tier >= 2, "a hot key configures");
            }
        }
    });
});
