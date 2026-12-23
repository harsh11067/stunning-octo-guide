use crate::Lockdown;
use quanta_shared::{Phase, PqAlg};
use soroban_sdk::{contractevent, Address, BytesN};

#[contractevent(topics = ["qs", "armed"], data_format = "vec")]
pub struct Armed {
    pub pk_hash: BytesN<32>,
    pub alg: PqAlg,
    pub sunset: Option<u32>,
}

#[contractevent(topics = ["qs", "phase"], data_format = "vec")]
pub struct PhaseChanged {
    pub from: Phase,
    pub to: Phase,
}

#[contractevent(topics = ["qs", "lockdown"], data_format = "single-value")]
pub struct LockedDown {
    pub reason: Lockdown,
}

#[contractevent(topics = ["qs", "lockdown_lifted"], data_format = "vec")]
pub struct LockdownLifted {}

#[contractevent(topics = ["qs", "pq_rotated"], data_format = "single-value")]
pub struct PqRotated {
    pub new_pk_hash: BytesN<32>,
}

#[contractevent(topics = ["qs", "recovery_initiated"], data_format = "vec")]
pub struct RecoveryInitiated {
    pub new_pk_hash: BytesN<32>,
    pub execute_after: u32,
}

#[contractevent(topics = ["qs", "recovery_vetoed"], data_format = "vec")]
pub struct RecoveryVetoed {}

#[contractevent(topics = ["qs", "recovery_executed"], data_format = "single-value")]
pub struct RecoveryExecuted {
    pub new_pk_hash: BytesN<32>,
}

#[contractevent(topics = ["qs", "session_added"], data_format = "vec")]
pub struct SessionAdded {
    pub id: u32,
    pub expires_at: u32,
}

#[contractevent(topics = ["qs", "session_revoked"], data_format = "single-value")]
pub struct SessionRevoked {
    pub id: u32,
}

#[contractevent(topics = ["qs", "breakglass_used"], data_format = "single-value")]
pub struct BreakglassUsed {
    pub new_root: BytesN<32>,
}

#[contractevent(topics = ["qs", "allowance_spent"], data_format = "vec")]
pub struct AllowanceSpent {
    pub token: Address,
    pub amount: i128,
    pub remaining: i128,
}
