#![no_main]
//! The OpenZeppelin verifier and the canary, with signatures bent, cut, padded
//! or made up. Only the genuine one may pass.

use libfuzzer_sys::fuzz_target;
use mldsa_verifier::{MlDsaVerifier, MlDsaVerifierClient, OZ_CONTEXT};
use quanta_tests::{sha256, shared::PqAlg, to_vec, Pq, World};
use soroban_sdk::{testutils::Address as _, Address, Bytes, BytesN};
use std::cell::RefCell;

const DIGEST: [u8; 32] = [0x5a; 32];

struct Case {
    world: World,
    verifier: Address,
    claimant: Address,
    /// Key hash, then `public key ‖ signature`, for each parameter set.
    signed: [([u8; 32], std::vec::Vec<u8>); 3],
    trip: std::vec::Vec<u8>,
}

impl Case {
    fn new() -> Self {
        let world = World::new();
        let env = &world.env;
        let signed = [PqAlg::MlDsa44, PqAlg::MlDsa65, PqAlg::MlDsa87].map(|alg| {
            let k = Pq::from_seed([9; 32], alg);
            (
                sha256(&[&k.pk]),
                [k.pk.clone(), k.raw_sign(&DIGEST, OZ_CONTEXT)].concat(),
            )
        });
        let claimant = Address::generate(env);
        let msg = to_vec(&world.canary().message_for(&claimant));
        let trip = world.canary_key.sign(env, &msg).to_array().to_vec();
        Case {
            verifier: env.register(MlDsaVerifier, ()),
            claimant,
            signed,
            trip,
            world,
        }
    }
}

thread_local!(static STATE: RefCell<(usize, Option<Case>)> = const { RefCell::new((0, None)) });

/// Applies the edits, then cuts or pads.
fn bend(genuine: &[u8], resize: u8, edits: &[u8]) -> std::vec::Vec<u8> {
    let mut out = genuine.to_vec();
    for e in edits.chunks_exact(3).take(8) {
        let at = u16::from_le_bytes([e[0], e[1]]) as usize % out.len();
        out[at] ^= e[2];
    }
    match resize {
        1..=100 => out.truncate(out.len() - (resize as usize).min(out.len())),
        101..=200 => out.resize(out.len() + resize as usize - 100, resize),
        _ => {}
    }
    out
}

fuzz_target!(|data: &[u8]| {
    let [kind, resize, edits @ ..] = data else {
        return;
    };
    STATE.with_borrow_mut(|(runs, case)| {
        if *runs % 1_000 == 0 {
            *case = Some(Case::new());
        }
        *runs += 1;
        let case = case.as_ref().unwrap();
        let env = &case.world.env;
        if kind % 4 == 3 {
            let sig = bend(&case.trip, 0, edits);
            // The genuine one would trip the canary and end the case.
            if sig != case.trip {
                let sig = BytesN::<64>::from_array(env, &sig.try_into().unwrap());
                assert!(case.world.canary().try_trip(&case.claimant, &sig).is_err());
                assert!(!case.world.canary().is_tripped());
            }
            return;
        }
        let (key, genuine) = &case.signed[*kind as usize % 4];
        let sig = if kind & 0x80 != 0 {
            edits.to_vec()
        } else {
            bend(genuine, *resize, edits)
        };
        let accepted = MlDsaVerifierClient::new(env, &case.verifier)
            .try_verify(
                &Bytes::from_slice(env, &DIGEST),
                &BytesN::from_array(env, key),
                &Bytes::from_slice(env, &sig),
            )
            .is_ok();
        assert_eq!(accepted, sig == *genuine);
    });
});
