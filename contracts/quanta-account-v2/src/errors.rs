use soroban_sdk::contracterror;

/// Codes 1 to 31 mean the same as in v1. An invalid signature is not listed
/// because it surfaces as the host error `Error(Crypto, InvalidInput)`.
#[contracterror]
#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord)]
#[repr(u32)]
pub enum QuantaError {
    WrongPhase = 2,
    InsufficientSignature = 3,
    PqKeyMismatch = 4,
    BadPqLength = 5,
    NoClassicalKey = 6,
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
    LockedDown = 20,
    InvalidConfig = 21,
    CanaryNotAlive = 23,
    SessionNotFound = 24,
    TooManySessions = 25,
    NotGuardian = 26,
    ClassicalGuardian = 27,
    BreakGlassInvalid = 28,
    AlreadyLockedDown = 29,
    /// More than the instant budget: use `queue_transfer` or `queue_approve`.
    UseQueue = 32,
    QueueNotReady = 33,
    /// The action was started by a colder key than the one trying to undo it.
    TierTooLow = 34,
    QueueFull = 35,
    StaleEpoch = 36,
    SignatureExpired = 37,
    ValidityTooLong = 38,
    Frozen = 39,
    FreezeRateLimited = 40,
    NoHaven = 41,
    PendingNotReady = 42,
    /// The call names a colder tier than the signature provides.
    TierNotProvided = 43,
    NotHelper = 44,
    ReleaseNotApproved = 45,
    PolicyNotViolated = 46,
    NotFollowing = 47,
    Contested = 49,
    NotFrozen = 52,
    UnfreezeNotReady = 53,
    /// No such item, or it was not executed in time.
    NotFound = 54,
    NotAllowedForTier = 55,
    /// The account asks for two different keys, and only one has agreed.
    NotConfirmed = 56,
}
