//! Proof of possession: a PQ key is only ever installed together with a
//! signature made by it, so an account can't commit to a key nobody holds.

use crate::{PqAlg, PqSig, POP_CONTEXT};
use soroban_sdk::{xdr::ToXdr, Address, Bytes, BytesN, Env};

pub const POP_TAG: &[u8] = b"QS-POP/v1";

/// `"QS-POP/v1" ‖ network_id ‖ xdr(account) ‖ be32(alg) ‖ pk_hash`
pub fn message(env: &Env, account: &Address, alg: PqAlg, pk_hash: &BytesN<32>) -> Bytes {
    let mut m = Bytes::from_slice(env, POP_TAG);
    m.append(&env.ledger().network_id().into());
    m.append(&account.clone().to_xdr(env));
    m.extend_from_array(&(alg as u32).to_be_bytes());
    m.append(&pk_hash.clone().into());
    m
}

pub fn verify(env: &Env, account: &Address, alg: PqAlg, pk_hash: &BytesN<32>, p: &PqSig) {
    alg.verify(env, p, &message(env, account, alg, pk_hash), POP_CONTEXT);
}
