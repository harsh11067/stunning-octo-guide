#![no_main]
//! The property that one-time signatures rest on: to turn a signature of one
//! message into one of another, some hash chain has to be walked backwards.

use libfuzzer_sys::fuzz_target;
use quanta_shared::wots::{digits, recover_root};
use quanta_tests::Wots;
use soroban_sdk::{Bytes, BytesN, Env};

fuzz_target!(|input: ([u8; 32], [u8; 32], u8, u16, u8)| {
    let (a, b, seed, at, flip) = input;
    let (da, db) = (digits(&a), digits(&b));
    if a != b {
        assert!(da.iter().zip(&db).any(|(x, y)| y < x), "b dominates a");
        assert!(db.iter().zip(&da).any(|(x, y)| y < x), "a dominates b");
    }

    let env = Env::default();
    let sheet = Wots::new(seed % 4);
    let id = BytesN::from_array(&env, &sheet.id);
    let mut chains = sheet.raw_sign(&a);
    let root = |msg: &[u8; 32], c: &[u8]| recover_root(&env, msg, &id, &Bytes::from_slice(&env, c));
    let genuine = Some(sheet.root_n(&env));
    assert_eq!(root(&a, &chains), genuine);
    assert_eq!(root(&b, &chains) == genuine, a == b);
    assert_eq!(root(&a, &chains[1..]), None);
    let i = at as usize % chains.len();
    chains[i] ^= flip;
    assert_eq!(root(&a, &chains) == genuine, flip == 0);
});
