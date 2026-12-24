#![no_std]
//! ML-DSA (FIPS 204) signers for OpenZeppelin smart accounts.
//!
//! Implements the `Verifier` interface of `stellar-accounts` 0.8. Register a
//! signer as `Signer::External(this contract, sha256(public key))`: an ML-DSA
//! key is longer than the 256 bytes an account stores per signer, so the account
//! keeps the hash and the key travels with each signature.
//!
//! `sig_data` is `public key ‖ signature`. Its length names the parameter set.

use quanta_shared::{PqAlg, PqSig};
use soroban_sdk::{
    contract, contracterror, contractimpl, panic_with_error, Bytes, BytesN, Env, Vec,
};

/// FIPS 204 context. Differs from the ones `quanta-account` uses, so a key that
/// serves both can't have a signature replayed from one to the other.
pub const OZ_CONTEXT: &[u8] = b"quantaswitch-oz-v1";

#[contracterror]
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
#[repr(u32)]
pub enum VerifierError {
    /// The signed digest is not 32 bytes long.
    InvalidDigest = 1,
    /// `sig_data` has no length that belongs to an ML-DSA parameter set.
    InvalidSignatureLength = 2,
    /// The public key in `sig_data` is not the registered one.
    WrongKey = 3,
}

#[contract]
pub struct MlDsaVerifier;

#[contractimpl]
impl MlDsaVerifier {
    /// `true`, or a trap. It never returns `false`: the host stops the
    /// transaction at an invalid signature.
    pub fn verify(env: Env, hash: Bytes, key_data: BytesN<32>, sig_data: Bytes) -> bool {
        if hash.len() != 32 {
            panic_with_error!(&env, VerifierError::InvalidDigest);
        }
        let Some(alg) = [PqAlg::MlDsa44, PqAlg::MlDsa65, PqAlg::MlDsa87]
            .into_iter()
            .find(|a| a.pk_len() + a.sig_len() == sig_data.len())
        else {
            panic_with_error!(&env, VerifierError::InvalidSignatureLength)
        };
        let signature = PqSig {
            pk: sig_data.slice(..alg.pk_len()),
            sig: sig_data.slice(alg.pk_len()..),
        };
        if env.crypto().sha256(&signature.pk).to_bytes() != key_data {
            panic_with_error!(&env, VerifierError::WrongKey);
        }
        alg.verify(&env, &signature, &hash, OZ_CONTEXT);
        true
    }

    /// A hash has one representation, so it is its own canonical form.
    pub fn canonicalize_key(_env: Env, key_data: BytesN<32>) -> Bytes {
        key_data.into()
    }

    pub fn batch_canonicalize_key(env: Env, key_data: Vec<BytesN<32>>) -> Vec<Bytes> {
        Vec::from_iter(&env, key_data.iter().map(Bytes::from))
    }
}
