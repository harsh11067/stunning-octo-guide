#![no_std]
//! Types shared by the v2 contracts: the account, its factory and the release
//! registry. Kept apart from `quanta-shared` so that v1 still builds to the
//! exact bytes that are deployed.

pub mod envelope;

use quanta_shared::PqKeyRef;
use soroban_sdk::{contracttype, Address, BytesN, Env, String, Vec};

/// A real day. Every v2 delay is a number of days, and an account or registry
/// is born with the length of its day, so a demo can run on a fast clock
/// without a second code path. A fast clock can't reach Stage 2.
pub const DAY: u64 = 86_400;
pub const MIN_DAY: u64 = 10;

/// A moment on both clocks. Ledgers can close within the same second
/// (CAP-88), so a delay counted only in ledgers can shrink; a delay counted
/// only in seconds trusts a single close time. Both must have passed.
#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct When {
    pub secs: u64,
    pub ledger: u32,
}

impl When {
    /// A moment that has always passed. Stands for "no deadline is running".
    pub const PAST: When = When { secs: 0, ledger: 0 };

    /// One ledger per ten seconds is half the usual pace, so the ledger count
    /// only matters when the seconds clock jumps.
    pub fn after(env: &Env, secs: u64) -> Self {
        let l = env.ledger();
        let ledgers = u32::try_from(secs.div_ceil(10)).unwrap_or(u32::MAX);
        When {
            secs: l.timestamp().saturating_add(secs),
            ledger: l.sequence().saturating_add(ledgers),
        }
    }

    pub fn reached(&self, env: &Env) -> bool {
        env.ledger().timestamp() >= self.secs && env.ledger().sequence() >= self.ledger
    }
}

/// How cold a key is. A colder key can undo what a hotter one started.
#[contracttype]
#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord)]
#[repr(u32)]
pub enum Tier {
    Session = 0,
    Classical = 1,
    Owner = 2,
    Guardians = 3,
    BreakGlass = 4,
}

/// Release rings: `Canary` gets new code first, `Stable` after a soak.
#[contracttype]
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
#[repr(u32)]
pub enum Ring {
    Canary = 0,
    Stable = 1,
}

impl Ring {
    /// The CAP-85 tag of this ring.
    pub fn tag(self, env: &Env) -> String {
        String::from_str(
            env,
            match self {
                Ring::Canary => "quanta-account/canary",
                Ring::Stable => "quanta-account/stable",
            },
        )
    }
}

#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum CodeMode {
    /// Runs a fixed Wasm. Only the account itself can change it.
    Pinned,
    /// Runs whatever the release registry has activated for a ring.
    Following(Ring),
}

/// What an account demands of a release before it lets the code in.
#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ReleasePolicy {
    pub min_notice_secs: u64,
    pub auditors: Vec<Address>,
    /// How many of `auditors` must have approved.
    pub min_auditors: u32,
    pub require_rollback_safe: bool,
    /// Most decisions the replay report may show turning from "no" to "yes".
    pub max_deny_to_allow: u32,
}

impl ReleasePolicy {
    /// Accepts any release that isn't revoked.
    pub fn any(env: &Env) -> Self {
        ReleasePolicy {
            min_notice_secs: 0,
            auditors: Vec::new(env),
            min_auditors: 0,
            require_rollback_safe: false,
            max_deny_to_allow: u32::MAX,
        }
    }
}

/// The evidence published with a release.
#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ReleaseMeta {
    pub version: String,
    pub wasm_hash: BytesN<32>,
    pub git_commit: BytesN<20>,
    /// Digest of the CI build attestation (SEP-55).
    pub attestation: BytesN<32>,
    /// Hash an independent rebuild arrived at (SEP-58).
    pub rebuild_hash: BytesN<32>,
    /// Hash of the interface diff against the previous release (SEP-48).
    pub spec_diff_hash: BytesN<32>,
    /// Hash of the Differential Authorization Replay report.
    pub dar_report_hash: BytesN<32>,
    /// Decisions that turned from "no" to "yes" in that report.
    pub deny_to_allow: u32,
    /// The previous release can read what this one writes.
    pub rollback_safe: bool,
    pub notes_uri: String,
}

/// A release that is waiting out its notice period.
#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Scheduled {
    pub id: u32,
    pub meta: ReleaseMeta,
    pub notice_secs: u64,
    pub activates: When,
    pub revoked: bool,
}

/// What accounts ask the registry.
#[soroban_sdk::contractclient(name = "RegistryClient")]
#[allow(dead_code)]
pub trait Registry {
    fn scheduled(env: Env, ring: Ring) -> Option<Scheduled>;
    fn is_approved(env: Env, hash: BytesN<32>) -> bool;
    /// How many of `who` have approved release `id`.
    fn approvals(env: Env, id: u32, who: Vec<Address>) -> u32;
}

/// Guardians, stored only as `sha256("QSG" ‖ xdr(address) ‖ salt)`. An attacker
/// can't bribe or phish people they can't find. A salt of zeros makes a
/// guardian public.
#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct GuardianSet {
    pub commitments: Vec<BytesN<32>>,
    pub threshold: u32,
    /// The owner's window to veto a recovery.
    pub delay_days: u32,
}

/// Up to `per_day` of `token` may leave at once. The rest waits in the queue.
#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Cap {
    pub token: Address,
    pub per_day: i128,
}

/// A bot with powers that can't lose money: see [`can`].
#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Helper {
    pub who: Address,
    pub can: u32,
}

/// Bits of [`Helper::can`].
pub mod can {
    pub const FREEZE: u32 = 1;
    pub const SWEEP: u32 = 2;
    pub const PIN: u32 = 4;
    pub const ALL: u32 = FREEZE | SWEEP | PIN;
}

/// Constructor input of a v2 account.
#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct InitV2 {
    /// `Some`: born Armed. `None`: born PostQuantum, without any Ed25519 key.
    pub classical: Option<BytesN<32>>,
    pub pq: PqKeyRef,
    pub breakglass_root: Option<BytesN<32>>,
    pub canaries: Vec<Address>,
    pub classical_sunset: Option<u32>,
    pub budgets: Vec<Cap>,
    pub guardians: GuardianSet,
    /// Where money goes when in doubt.
    pub haven: Option<Address>,
    pub helpers: Vec<Helper>,
    pub registry: Option<Address>,
    pub code: CodeMode,
    pub release_policy: ReleasePolicy,
    pub hybrid_days: u32,
    /// Length of this account's day in seconds. 86,400 for real accounts.
    pub day_secs: u64,
}
