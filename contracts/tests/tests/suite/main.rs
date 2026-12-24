//! Adversarial suite for the QuantaSwitch contracts. See `tests.md`.
mod arming;
mod breakglass;
mod canary;
mod interop;
mod invariants;
mod limits;
mod lockdown;
mod matrix;
mod oz;
mod recovery;
mod wasm;

use quanta_account::QuantaError;
use soroban_sdk::{
    xdr::{ScErrorCode, ScErrorType},
    Error,
};

pub fn code(e: QuantaError) -> Option<Error> {
    Some(Error::from_contract_error(e as u32))
}

/// What the host reports for a signature that does not verify.
pub fn bad_signature() -> Error {
    Error::from_type_and_code(ScErrorType::Crypto, ScErrorCode::InvalidInput)
}

/// The same, seen through a contract call: the caller only learns of a trap.
pub fn host_trap() -> Error {
    Error::from_type_and_code(ScErrorType::Context, ScErrorCode::InvalidAction)
}

/// Asserts a call failed with exactly this contract error.
#[macro_export]
macro_rules! fails {
    ($r:expr, $e:ident) => {
        assert_eq!(
            $r.unwrap_err(),
            $crate::code(quanta_account::QuantaError::$e),
            stringify!($e)
        )
    };
}
