#![no_main]
//! The verifier reads a request with two decoders that share no code. Whatever
//! arrives, neither may crash, and they may never read different things. Bent
//! versions of genuine requests get much further than random bytes, so the
//! input says where to bend one.

use libfuzzer_sys::fuzz_target;
use qs_verify::{chain::unbase64, decode, ours, sign::envelope, theirs};
use std::sync::LazyLock;

const NETWORK: [u8; 32] = [7; 32];

static GENUINE: LazyLock<Vec<Vec<u8>>> = LazyLock::new(|| {
    let text = include_str!("../../vectors/witness.json");
    let all: serde_json::Value = serde_json::from_str(text).unwrap();
    let mut out = vec![];
    collect(&all, &mut out);
    assert!(out.len() >= 20, "the vectors have moved");
    out
});

/// Every string in the vectors that is a request.
fn collect(v: &serde_json::Value, out: &mut Vec<Vec<u8>>) {
    match v {
        serde_json::Value::String(s) => {
            if let Ok(raw) = unbase64(s) {
                if ours::entry(&raw, &NETWORK).is_ok() {
                    out.push(raw);
                }
            }
        }
        serde_json::Value::Array(a) => a.iter().for_each(|x| collect(x, out)),
        serde_json::Value::Object(o) => o.values().for_each(|x| collect(x, out)),
        _ => {}
    }
}

fn agree(raw: &[u8]) {
    let (a, b) = (ours::entry(raw, &NETWORK), theirs::entry(raw, &NETWORK));
    if let (Ok(a), Ok(b)) = (&a, &b) {
        assert!(a == b, "two readings of {raw:02x?}");
    }
    if let Ok(e) = decode(raw, &NETWORK) {
        let _ = envelope(&e);
        // What reads the same is the same: nothing may be left over or ignored.
        assert!(decode(&[raw, &[0]].concat(), &NETWORK).is_err());
    }
}

fuzz_target!(|data: &[u8]| {
    agree(data);
    let [which, edits @ ..] = data else { return };
    let mut raw = GENUINE[*which as usize % GENUINE.len()].clone();
    for e in edits.chunks_exact(4).take(8) {
        let at = u16::from_le_bytes([e[0], e[1]]) as usize % raw.len();
        match e[2] % 4 {
            0 => raw[at] = e[3],
            1 => raw[at] ^= 1 << (e[3] % 8),
            2 => raw.truncate(at.max(1)),
            _ => raw.insert(at, e[3]),
        }
    }
    agree(&raw);
});
