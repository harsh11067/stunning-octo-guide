//! Winternitz one-time signatures over SHA-256 (n = 32, w = 16).
//!
//! 64 message digits plus a 3-digit checksum give 67 hash chains of length 15.
//! Security rests only on SHA-256, independently of the lattice assumptions
//! behind ML-DSA.
//!
//! Step `j` of chain `i`: `F(x) = sha256("QSW" ‖ root_id ‖ i ‖ j ‖ x)`.
//! Root: `sha256("QSR" ‖ root_id ‖ end_0 ‖ … ‖ end_66)`.

use soroban_sdk::{Bytes, BytesN, Env};

pub const CHAINS: usize = 67;
pub const STEPS: u8 = 15;
pub const CHAINS_LEN: usize = CHAINS * 32;

/// Base-16 digits of the message followed by the checksum digits.
pub fn digits(msg: &[u8; 32]) -> [u8; CHAINS] {
    let mut d = [0u8; CHAINS];
    let mut checksum: u32 = 0;
    for (i, b) in msg.iter().enumerate() {
        d[2 * i] = b >> 4;
        d[2 * i + 1] = b & 15;
        checksum += (30 - (b >> 4) - (b & 15)) as u32;
    }
    d[64] = ((checksum >> 8) & 15) as u8;
    d[65] = ((checksum >> 4) & 15) as u8;
    d[66] = (checksum & 15) as u8;
    d
}

/// Recomputes the root that `chains` is a signature for. The caller compares
/// it with the committed root. `None` if the signature has the wrong length.
pub fn recover_root(
    env: &Env,
    msg: &[u8; 32],
    root_id: &BytesN<16>,
    chains: &Bytes,
) -> Option<BytesN<32>> {
    if chains.len() as usize != CHAINS_LEN {
        return None;
    }
    let id = root_id.to_array();
    let mut vals = [0u8; 19 + CHAINS_LEN];
    vals[..3].copy_from_slice(b"QSR");
    vals[3..19].copy_from_slice(&id);
    chains.copy_into_slice(&mut vals[19..]);

    let mut buf = [0u8; 53];
    buf[..3].copy_from_slice(b"QSW");
    buf[3..19].copy_from_slice(&id);
    for (i, d) in digits(msg).into_iter().enumerate() {
        let at = 19 + i * 32;
        buf[19] = i as u8;
        buf[21..].copy_from_slice(&vals[at..at + 32]);
        for j in d..STEPS {
            buf[20] = j;
            let h = env
                .crypto()
                .sha256(&Bytes::from_slice(env, &buf))
                .to_array();
            buf[21..].copy_from_slice(&h);
        }
        vals[at..at + 32].copy_from_slice(&buf[21..]);
    }
    Some(
        env.crypto()
            .sha256(&Bytes::from_slice(env, &vals))
            .to_bytes(),
    )
}
