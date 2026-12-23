use soroban_sdk::contracterror;

/// Codes are part of the public interface: the SDK maps them by number.
/// An invalid signature is not listed here because it surfaces as the host
/// error `Error(Crypto, InvalidInput)`.
#[contracterror]
#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord)]
#[repr(u32)]
pub enum QuantaError {
    NotArmed = 1,
    WrongPhase = 2,
    InsufficientSignature = 3,
    PqKeyMismatch = 4,
    BadPqLength = 5,
    NoClassicalKey = 6,
    AllowanceExceeded = 7,
    SessionExpired = 8,
    SessionScope = 9,
    SessionCapExceeded = 10,
    HybridDwellNotMet = 11,
    RecoveryNotReady = 12,
    RecoveryNone = 13,
    NotEnoughGuardians = 14,
    DuplicateGuardian = 15,
    BreakGlassScope = 16,
    BreakGlassReused = 17,
    SunsetNotMonotone = 18,
    PermanentLockdown = 19,
    LockedDown = 20,
    InvalidConfig = 21,
    MissingPop = 22,
    CanaryNotAlive = 23,
    SessionNotFound = 24,
    TooManySessions = 25,
    NotGuardian = 26,
    ClassicalGuardian = 27,
    BreakGlassInvalid = 28,
    AlreadyLockedDown = 29,
    NotLockedDown = 30,
    LiftNotReady = 31,
}
