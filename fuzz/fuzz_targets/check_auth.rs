#![no_main]
//! Bends genuine signatures of every kind, in every phase. `__check_auth` may
//! accept a signature only if it is exactly the one the key made.

use libfuzzer_sys::fuzz_target;
use quanta_tests::{By, World, CAP};
use soroban_sdk::{
    auth::Context,
    vec,
    xdr::{Limits, ReadXdr, ScVal, WriteXdr},
    BytesN, Env, Error, IntoVal, TryFromVal, Val, Vec,
};
use std::cell::RefCell;

const PAYLOAD: [u8; 32] = [0x5a; 32];

struct Case {
    world: World,
    signatures: std::vec::Vec<(ScVal, std::vec::Vec<u8>)>,
    contexts: std::vec::Vec<Vec<Context>>,
}

impl Case {
    fn new(world: World) -> Self {
        let env: &Env = &world.env;
        let signatures = [
            world.c(),
            world.p(),
            world.cp(),
            By::S(0, &world.ed),
            By::Sp(0, &world.pq),
            By::B(&world.sheet),
        ]
        .map(|by| {
            let v: Val = by.sign(env, &PAYLOAD).into_val(env);
            let v = ScVal::try_from_val(env, &v).unwrap();
            let bytes = v.to_xdr(Limits::none()).unwrap();
            (v, bytes)
        })
        .to_vec();
        let pay = |amount: i128| (world.acct.clone(), world.sink.clone(), amount).into_val(env);
        let contexts = vec![
            env,
            world.ctx(&world.token, "transfer", pay(1)),
            world.ctx(&world.token, "transfer", pay(CAP + 1)),
            world.ctx(&world.acct, "rotate_pq", vec![env]),
            world.ctx(&world.acct, "finalize_migration", vec![env]),
            world.ctx(&world.acct, "breakglass_rotate", vec![env]),
        ]
        .iter()
        .map(|c| vec![env, c])
        .collect();
        Case {
            world,
            signatures,
            contexts,
        }
    }

    fn accepts(&self, signature: &ScVal, contexts: &Vec<Context>) -> bool {
        let env = &self.world.env;
        let Ok(sig) = Val::try_from_val(env, signature) else {
            return false;
        };
        env.try_invoke_contract_check_auth::<Error>(
            &self.world.acct,
            &BytesN::from_array(env, &PAYLOAD),
            sig,
            contexts,
        )
        .is_ok()
    }
}

fn cases() -> [Case; 4] {
    [
        World::new(),
        World::armed(),
        World::hybrid(),
        World::post_quantum(),
    ]
    .map(|w| {
        let case = Case::new(w);
        // Otherwise a target that refuses everything would look fine.
        let genuine = [0, 1, 2, 1][case.world.client().phase() as usize];
        assert!(case.accepts(&case.signatures[genuine].0, &case.contexts[0]));
        case
    })
}

thread_local!(static STATE: RefCell<(usize, Option<[Case; 4]>)> = const { RefCell::new((0, None)) });

fuzz_target!(|data: &[u8]| {
    let [phase, kind, context, edits @ ..] = data else {
        return;
    };
    STATE.with_borrow_mut(|(runs, cases_)| {
        // A host keeps every object it ever made, so it is replaced now and then.
        if *runs % 1_000 == 0 {
            *cases_ = Some(cases());
        }
        *runs += 1;
        let case = &cases_.as_ref().unwrap()[*phase as usize % 4];
        let contexts = &case.contexts[*context as usize % case.contexts.len()];
        // Half of the inputs are a signature of the fuzzer's own making.
        if kind & 0x80 != 0 {
            if let Ok(v) = ScVal::from_xdr(
                edits,
                Limits {
                    depth: 50,
                    len: 100_000,
                },
            ) {
                assert!(
                    !case.accepts(&v, contexts),
                    "made-up signature accepted: {v:?}"
                );
            }
            return;
        }
        let (genuine, bytes) = &case.signatures[*kind as usize % case.signatures.len()];
        let mut bytes = bytes.clone();
        for e in edits.chunks_exact(3).take(8) {
            let at = u16::from_le_bytes([e[0], e[1]]) as usize % bytes.len();
            bytes[at] ^= e[2];
        }
        let Ok(bent) = ScVal::from_xdr(
            &bytes,
            Limits {
                depth: 50,
                len: 100_000,
            },
        ) else {
            return;
        };
        let accepted = case.accepts(&bent, contexts);
        assert!(
            !accepted || bent == *genuine,
            "bent signature accepted, kind {kind}, phase {phase}"
        );
    });
});
