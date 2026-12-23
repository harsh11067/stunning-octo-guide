#![no_std]
//! Types and primitives shared by the QuantaSwitch contracts.

pub mod pop;
pub mod types;
pub mod wots;

pub use types::*;

/// FIPS 204 context for account authorization signatures.
pub const AUTH_CONTEXT: &[u8] = b"quantaswitch-v1";
/// FIPS 204 context for proof-of-possession signatures. Distinct from
/// [`AUTH_CONTEXT`] so neither kind can ever be replayed as the other.
pub const POP_CONTEXT: &[u8] = b"quantaswitch-pop-v1";
