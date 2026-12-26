use crate::{Change, Lockdown, QueueKind};
use quanta_shared::Phase;
use quanta_shared_v2::{CodeMode, Tier, When};
use soroban_sdk::{contractevent, Address, BytesN};

#[contractevent(topics = ["qs2", "born"], data_format = "vec")]
pub struct Born {
    pub phase: Phase,
    pub pk_hash: BytesN<32>,
    pub haven: Option<Address>,
}

#[contractevent(topics = ["qs2", "phase"], data_format = "vec")]
pub struct PhaseChanged {
    pub from: Phase,
    pub to: Phase,
}

#[contractevent(topics = ["qs2", "lockdown"], data_format = "single-value")]
pub struct LockedDown {
    pub reason: Lockdown,
}

#[contractevent(topics = ["qs2", "spent"], data_format = "vec")]
pub struct Spent {
    pub token: Address,
    pub amount: i128,
    pub remaining: i128,
}

#[contractevent(topics = ["qs2", "queued"], data_format = "vec")]
pub struct QueuedUp {
    pub id: u64,
    pub token: Address,
    pub to: Address,
    pub amount: i128,
    pub kind: QueueKind,
    pub tier: Tier,
    pub ready: When,
}

#[contractevent(topics = ["qs2", "queue_executed"], data_format = "vec")]
pub struct QueueExecuted {
    pub id: u64,
    /// Released by the guardians before its delay had passed.
    pub early: bool,
}

/// A queued payment or a pending change was called off.
#[contractevent(topics = ["qs2", "cancelled"], data_format = "vec")]
pub struct Cancelled {
    pub id: u64,
    pub by: Tier,
}

/// A second kind of key agreed to a queued payment.
#[contractevent(topics = ["qs2", "confirmed"], data_format = "vec")]
pub struct Confirmed {
    pub id: u64,
    pub by: Tier,
}

#[contractevent(topics = ["qs2", "pending"], data_format = "vec")]
pub struct ChangePending {
    pub id: u64,
    pub change: Change,
    pub tier: Tier,
    pub ready: When,
}

/// `id` is `None` for a change that only tightens and so took effect at once.
#[contractevent(topics = ["qs2", "changed"], data_format = "vec")]
pub struct Changed {
    pub id: Option<u64>,
    pub change: Change,
}

#[contractevent(topics = ["qs2", "swept"], data_format = "vec")]
pub struct Swept {
    pub token: Address,
    pub to: Address,
    pub amount: i128,
    /// `false`: the token refused the transfer, so the balance is still here.
    pub ok: bool,
}

#[contractevent(topics = ["qs2", "epoch"], data_format = "vec")]
pub struct EpochBumped {
    pub classical: u32,
    pub owner: u32,
}

#[contractevent(topics = ["qs2", "frozen"], data_format = "vec")]
pub struct Frozen {
    pub by: Tier,
    pub until: When,
    /// The helper or guardian who asked, if it wasn't the account itself.
    pub who: Option<Address>,
}

#[contractevent(topics = ["qs2", "unfrozen"], data_format = "single-value")]
pub struct Unfrozen {
    pub by: Tier,
}

#[contractevent(topics = ["qs2", "contested"], data_format = "single-value")]
pub struct Contested {
    pub until: When,
}

#[contractevent(topics = ["qs2", "code"], data_format = "vec")]
pub struct CodeChanged {
    pub mode: CodeMode,
    /// Set when the account pinned itself because a release broke its policy.
    pub refused_release: Option<u32>,
}

#[contractevent(topics = ["qs2", "owner_key"], data_format = "single-value")]
pub struct OwnerKeyChanged {
    pub new_pk_hash: BytesN<32>,
}

#[contractevent(topics = ["qs2", "recovery_initiated"], data_format = "vec")]
pub struct RecoveryInitiated {
    pub new_pk_hash: BytesN<32>,
    pub ready: When,
}

#[contractevent(topics = ["qs2", "recovery_vetoed"], data_format = "vec")]
pub struct RecoveryVetoed {}

#[contractevent(topics = ["qs2", "session_added"], data_format = "vec")]
pub struct SessionAdded {
    pub id: u32,
    pub expires_at: u64,
}

#[contractevent(topics = ["qs2", "session_revoked"], data_format = "single-value")]
pub struct SessionRevoked {
    pub id: u32,
}

#[contractevent(topics = ["qs2", "breakglass_used"], data_format = "single-value")]
pub struct BreakglassUsed {
    pub new_root: BytesN<32>,
}

/// The account froze itself.
#[contractevent(topics = ["qs3", "breaker"], data_format = "vec")]
pub struct BreakerTripped {
    /// The token whose budget ran low. `None`: too many payments.
    pub token: Option<Address>,
    pub until: When,
}

/// Somebody used a planted key. The id says which one, and so where it leaked.
#[contractevent(topics = ["qs3", "tripwire"], data_format = "vec")]
pub struct TripwireHit {
    pub mandate: u32,
    pub until: When,
}

/// What really changed, per asset.
#[contractevent(topics = ["qs3", "executed"], data_format = "single-value")]
pub struct Executed {
    pub changes: soroban_sdk::Vec<crate::Bound>,
}

/// From now on this address can be paid at once.
#[contractevent(topics = ["qs3", "known"], data_format = "vec")]
pub struct NowKnown {
    pub who: Address,
    /// Set for an `M…` address: only this number behind `who`.
    pub number: Option<u64>,
}

#[contractevent(topics = ["qs3", "mandate"], data_format = "vec")]
pub struct MandateGiven {
    pub id: u32,
    pub purpose: BytesN<32>,
    pub expires_at: u64,
}

#[contractevent(topics = ["qs3", "mandate_used"], data_format = "single-value")]
pub struct MandateUsed {
    pub id: u32,
}

#[contractevent(topics = ["qs3", "probation"], data_format = "single-value")]
pub struct OnProbation {
    pub until: When,
}
