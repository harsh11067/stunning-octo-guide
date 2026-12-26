//! Adversarial suite for the QuantaSwitch contracts. See `docs/TESTING.md`.
mod arming;
mod breakglass;
mod canary;
mod incident;
mod interop;
mod invariants;
mod lifeboat;
mod limits;
mod lockdown;
mod matrix;
mod oz;
mod recovery;
mod releases;
mod rescue;
mod rescue_invariants;
mod rescue_limits;
mod rescue_scope;
mod shield;
mod shield_invariants;
mod two_keys;
mod wasm;

use quanta_account::QuantaError;
pub use quanta_account_v2::QuantaError as E2;
use soroban_sdk::{
    xdr::{ScErrorCode, ScErrorType},
    Error,
};

pub fn code(e: QuantaError) -> Option<Error> {
    Some(Error::from_contract_error(e as u32))
}

pub fn code2(e: E2) -> Option<Error> {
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

/// The same for a v2 account. A refusal inside `__check_auth` reaches the caller
/// only as a trap, so that form also asks `__check_auth` directly.
#[macro_export]
macro_rules! fails2 {
    ($r:expr, trap $e:ident, $v:expr, $k:expr, $n:expr) => {{
        assert!($r.is_err());
        let ctx = soroban_sdk::vec![&$v.env, $v.transfer_ctx($n)];
        assert_eq!($v.check($k, &ctx).err(), $crate::code2($crate::E2::$e));
    }};
    ($r:expr, $e:ident) => {
        assert_eq!(
            $r.map(|_| ()).unwrap_err(),
            $crate::code2($crate::E2::$e),
            stringify!($e)
        )
    };
}
