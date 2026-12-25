//! The message a v2 signature covers. Nonces stop a signature from being used
//! twice; the epoch and the expiry stop one that was never used.

use soroban_sdk::{Bytes, BytesN, Env};

/// FIPS 204 context of v2 authorization signatures. A v1 signature is
/// worthless here, and the other way round.
pub const CONTEXT: &[u8] = b"quantaswitch-v2";
pub const TAG: &[u8; 3] = b"QS2";

/// `sha256("QS2" ‖ payload ‖ be32(epoch) ‖ be64(expires_at))`
pub fn message(env: &Env, payload: &[u8; 32], epoch: u32, expires_at: u64) -> BytesN<32> {
    let mut b = [0u8; 47];
    b[..3].copy_from_slice(TAG);
    b[3..35].copy_from_slice(payload);
    b[35..39].copy_from_slice(&epoch.to_be_bytes());
    b[39..].copy_from_slice(&expires_at.to_be_bytes());
    env.crypto().sha256(&Bytes::from_slice(env, &b)).to_bytes()
}
