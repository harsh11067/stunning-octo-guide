#![no_std]
//! `release-registry`: the only contract allowed to change the code that
//! following accounts run (CAP-85).
//!
//! No admin and no upgrades. A tag is written in exactly one place, `activate`,
//! and only for a release the council approved and everyone could watch for the
//! length of the notice. The council's members are v2 accounts that sign with
//! ML-DSA, so there is no Ed25519 key anywhere in the upgrade path.

use quanta_shared::Phase;
use quanta_shared_v2::{ReleaseMeta, Ring, Scheduled, When, DAY, MIN_DAY};
use soroban_sdk::{
    contract, contracterror, contractevent, contractimpl, contracttype, Address, BytesN, Env,
    Executable, String, Vec,
};

const LEDGERS: u32 = 17_280;
const CANARY_DAYS: u64 = 3;
const STABLE_DAYS: u64 = 14;
/// How long code must have run on the canary ring before it may go stable.
const SOAK_DAYS: u64 = 7;
const ROTATION_DAYS: u64 = 30;
const MAX_MEMBERS: u32 = 9;

#[contracterror]
#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord)]
#[repr(u32)]
pub enum RegistryError {
    NotCouncil = 1,
    NotFound = 2,
    WrongStage = 3,
    NotEnoughApprovals = 4,
    NoticeNotOver = 5,
    /// Stable needs the same code to have been active on canary for a week.
    SoakNotMet = 6,
    /// Another release is already waiting on this ring.
    RingBusy = 7,
    Revoked = 8,
    NothingToRollBack = 9,
    NotRollbackSafe = 10,
    InvalidCouncil = 11,
    Duplicate = 12,
    /// A council member that doesn't run approved, post-quantum account code.
    NotPostQuantum = 13,
}

#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Council {
    pub members: Vec<Address>,
    pub threshold: u32,
    /// Enough for a rollback, which only restores code everyone already ran.
    pub emergency: u32,
}

#[contracttype]
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
#[repr(u32)]
pub enum Status {
    Proposed = 0,
    Scheduled = 1,
    Active = 2,
    Superseded = 3,
    Cancelled = 4,
}

#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Release {
    pub id: u32,
    pub ring: Ring,
    pub meta: ReleaseMeta,
    pub status: Status,
    /// Zero until it is scheduled.
    pub activates: When,
}

/// What a ring runs, and what it ran before.
#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct RingState {
    pub wasm: BytesN<32>,
    pub release: Option<u32>,
    pub since: When,
    /// Where a rollback leads. Cleared by one, so there is no going further.
    pub previous: Option<BytesN<32>>,
    pub scheduled: Option<u32>,
}

#[contracttype]
enum Key {
    DaySecs,
    Council,
    NextCouncil,
    Approved,
    Count,
    Ring(Ring),
    Release(u32),
    /// One entry per approver, so that strangers can't crowd an auditor out of
    /// a list.
    Approval(u32, Address),
}

#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Rotation {
    pub council: Council,
    pub ready: When,
}

#[contractevent(topics = ["registry", "proposed"], data_format = "vec")]
pub struct Proposed {
    pub id: u32,
    pub ring: Ring,
    pub version: String,
    pub wasm_hash: BytesN<32>,
}
#[contractevent(topics = ["registry", "approved"], data_format = "vec")]
pub struct Approved {
    pub id: u32,
    pub by: Address,
}
#[contractevent(topics = ["registry", "scheduled"], data_format = "vec")]
pub struct ReleaseScheduled {
    pub id: u32,
    pub ring: Ring,
    pub activates: When,
}
/// CAP-85 emits nothing when a tag changes, so this event is how anyone learns
/// that every follower now runs other code.
#[contractevent(topics = ["registry", "activated"], data_format = "vec")]
pub struct Activated {
    pub ring: Ring,
    pub wasm_hash: BytesN<32>,
    pub release: Option<u32>,
}
#[contractevent(topics = ["registry", "cancelled"], data_format = "single-value")]
pub struct ReleaseCancelled {
    pub id: u32,
}
#[contractevent(topics = ["registry", "revoked"], data_format = "single-value")]
pub struct HashRevoked {
    pub wasm_hash: BytesN<32>,
}

#[soroban_sdk::contractclient(name = "MemberClient")]
#[allow(dead_code)]
trait Member {
    fn phase(env: Env) -> Phase;
}

#[contract]
pub struct ReleaseRegistry;

#[contractimpl]
impl ReleaseRegistry {
    /// Both rings start on `first`, which counts as approved.
    pub fn __constructor(
        env: Env,
        council: Council,
        first: BytesN<32>,
        day_secs: u64,
    ) -> Result<(), RegistryError> {
        if !(MIN_DAY..=DAY).contains(&day_secs) {
            return Err(RegistryError::InvalidCouncil);
        }
        let s = env.storage().instance();
        s.set(&Key::DaySecs, &day_secs);
        s.set(&Key::Approved, &Vec::from_array(&env, [first.clone()]));
        s.set(&Key::Count, &0u32);
        check_council(&env, &council)?;
        s.set(&Key::Council, &council);
        for ring in [Ring::Canary, Ring::Stable] {
            let state = RingState {
                wasm: first.clone(),
                release: None,
                since: When::after(&env, 0),
                previous: None,
                scheduled: None,
            };
            write_tag(&env, ring, state);
        }
        Ok(())
    }

    // ---- the pipeline -----------------------------------------------------

    pub fn propose(
        env: Env,
        ring: Ring,
        meta: ReleaseMeta,
        proposer: Address,
    ) -> Result<u32, RegistryError> {
        if !council(&env).members.contains(&proposer) {
            return Err(RegistryError::NotCouncil);
        }
        proposer.require_auth();
        let s = env.storage().instance();
        let id: u32 = s.get::<_, u32>(&Key::Count).unwrap() + 1;
        s.set(&Key::Count, &id);
        Proposed {
            id,
            ring,
            version: meta.version.clone(),
            wasm_hash: meta.wasm_hash.clone(),
        }
        .publish(&env);
        store(
            &env,
            &Release {
                id,
                ring,
                meta,
                status: Status::Proposed,
                activates: When::PAST,
            },
        );
        Ok(id)
    }

    /// Anyone may approve. Only the council's approvals count towards the
    /// threshold; accounts choose for themselves which auditors they want.
    /// Closed once the release is scheduled, so an account can judge it at any
    /// moment of the notice.
    pub fn approve(env: Env, id: u32, approver: Address) -> Result<(), RegistryError> {
        approver.require_auth();
        at_stage(&env, id, Status::Proposed)?;
        let (key, s) = (
            Key::Approval(id, approver.clone()),
            env.storage().persistent(),
        );
        if s.has(&key) {
            return Err(RegistryError::Duplicate);
        }
        s.set(&key, &());
        s.extend_ttl(&key, 30 * LEDGERS, 120 * LEDGERS);
        Approved { id, by: approver }.publish(&env);
        Ok(())
    }

    /// Permissionless once the council's threshold is met. Starts the notice.
    pub fn schedule(env: Env, id: u32) -> Result<When, RegistryError> {
        let mut r = at_stage(&env, id, Status::Proposed)?;
        let c = council(&env);
        if Self::approvals(env.clone(), id, c.members) < c.threshold {
            return Err(RegistryError::NotEnoughApprovals);
        }
        let mut ring = ring_state(&env, r.ring);
        if ring.scheduled.is_some() {
            return Err(RegistryError::RingBusy);
        }
        if is_revoked(&env, &r.meta.wasm_hash) {
            return Err(RegistryError::Revoked);
        }
        if r.ring == Ring::Stable {
            let canary = ring_state(&env, Ring::Canary);
            let soaked = canary.wasm == r.meta.wasm_hash && canary.since.reached(&env);
            if !soaked {
                return Err(RegistryError::SoakNotMet);
            }
        }
        let activates = When::after(&env, notice(&env, r.ring));
        r.status = Status::Scheduled;
        r.activates = activates.clone();
        ring.scheduled = Some(id);
        set_ring(&env, r.ring, &ring);
        store(&env, &r);
        ReleaseScheduled {
            id,
            ring: r.ring,
            activates: activates.clone(),
        }
        .publish(&env);
        Ok(activates)
    }

    /// Permissionless once the notice is over. Every follower switches in this
    /// one ledger.
    pub fn activate(env: Env, id: u32) -> Result<(), RegistryError> {
        let mut r = at_stage(&env, id, Status::Scheduled)?;
        if !r.activates.reached(&env) {
            return Err(RegistryError::NoticeNotOver);
        }
        if is_revoked(&env, &r.meta.wasm_hash) {
            return Err(RegistryError::Revoked);
        }
        let old = ring_state(&env, r.ring);
        if let Some(mut before) = old.release.and_then(|id| release(&env, id)) {
            before.status = Status::Superseded;
            store(&env, &before);
        }
        r.status = Status::Active;
        store(&env, &r);
        let mut approved = approved(&env);
        if !approved.contains(&r.meta.wasm_hash) {
            approved.push_back(r.meta.wasm_hash.clone());
            env.storage().instance().set(&Key::Approved, &approved);
        }
        let state = RingState {
            wasm: r.meta.wasm_hash,
            release: Some(id),
            // For canary: when this code will have soaked long enough.
            since: When::after(&env, SOAK_DAYS * day(&env)),
            previous: r.meta.rollback_safe.then_some(old.wasm),
            scheduled: None,
        };
        write_tag(&env, r.ring, state);
        Ok(())
    }

    /// Calls a release off at any time before it is active.
    pub fn cancel(env: Env, id: u32, approvers: Vec<Address>) -> Result<(), RegistryError> {
        let c = council(&env);
        require(&c, &approvers, c.emergency)?;
        let mut r = release(&env, id).ok_or(RegistryError::NotFound)?;
        match r.status {
            Status::Proposed => {}
            Status::Scheduled => {
                let mut ring = ring_state(&env, r.ring);
                ring.scheduled = None;
                set_ring(&env, r.ring, &ring);
            }
            _ => return Err(RegistryError::WrongStage),
        }
        r.status = Status::Cancelled;
        store(&env, &r);
        ReleaseCancelled { id }.publish(&env);
        Ok(())
    }

    /// Puts a ring back on the code it ran before, at once and in one step.
    /// This fixes honest bugs. It is no defence against malicious code, which
    /// could have cut an account loose from the ring while it ran.
    pub fn rollback(env: Env, ring: Ring, approvers: Vec<Address>) -> Result<(), RegistryError> {
        let c = council(&env);
        require(&c, &approvers, c.emergency)?;
        let old = ring_state(&env, ring);
        if old.release.is_none() {
            return Err(RegistryError::NothingToRollBack);
        }
        let wasm = old.previous.ok_or(RegistryError::NotRollbackSafe)?;
        if is_revoked(&env, &wasm) {
            return Err(RegistryError::Revoked);
        }
        if let Some(mut r) = old.release.and_then(|id| release(&env, id)) {
            r.status = Status::Superseded;
            store(&env, &r);
        }
        let state = RingState {
            wasm,
            release: None,
            since: When::after(&env, SOAK_DAYS * day(&env)),
            previous: None,
            scheduled: old.scheduled,
        };
        write_tag(&env, ring, state);
        Ok(())
    }

    /// Marks code as unsafe for good. No account can move to it any more, and
    /// no ring can activate it.
    pub fn revoke(
        env: Env,
        hash: BytesN<32>,
        approvers: Vec<Address>,
    ) -> Result<(), RegistryError> {
        let c = council(&env);
        require(&c, &approvers, c.threshold)?;
        env.storage().persistent().set(&hash, &());
        HashRevoked { wasm_hash: hash }.publish(&env);
        Ok(())
    }

    // ---- the council ------------------------------------------------------

    /// The council names its successor. The change is public for a month.
    pub fn rotate_council(
        env: Env,
        new: Council,
        approvers: Vec<Address>,
    ) -> Result<When, RegistryError> {
        let c = council(&env);
        require(&c, &approvers, c.threshold)?;
        check_council(&env, &new)?;
        let ready = When::after(&env, ROTATION_DAYS * day(&env));
        let r = Rotation {
            council: new,
            ready: ready.clone(),
        };
        env.storage().instance().set(&Key::NextCouncil, &r);
        Ok(ready)
    }

    /// Permissionless after the delay.
    pub fn seat_council(env: Env) -> Result<(), RegistryError> {
        let s = env.storage().instance();
        let r: Rotation = s.get(&Key::NextCouncil).ok_or(RegistryError::NotFound)?;
        if !r.ready.reached(&env) {
            return Err(RegistryError::NoticeNotOver);
        }
        check_council(&env, &r.council)?;
        s.set(&Key::Council, &r.council);
        s.remove(&Key::NextCouncil);
        Ok(())
    }

    /// Permissionless. An archived tag would stop every follower at once.
    pub fn keep_alive(env: Env) {
        for ring in [Ring::Canary, Ring::Stable] {
            extend(&env, ring);
        }
    }

    // ---- views ------------------------------------------------------------

    pub fn council(env: Env) -> Council {
        council(&env)
    }
    pub fn next_council(env: Env) -> Option<Rotation> {
        env.storage().instance().get(&Key::NextCouncil)
    }
    pub fn ring(env: Env, ring: Ring) -> RingState {
        ring_state(&env, ring)
    }
    pub fn release(env: Env, id: u32) -> Option<Release> {
        release(&env, id)
    }
    pub fn count(env: Env) -> u32 {
        env.storage().instance().get(&Key::Count).unwrap()
    }
    pub fn day_secs(env: Env) -> u64 {
        day(&env)
    }
    /// The release now waiting out its notice, with all an account needs to
    /// judge it.
    pub fn scheduled(env: Env, ring: Ring) -> Option<Scheduled> {
        let r = release(&env, ring_state(&env, ring).scheduled?)?;
        Some(Scheduled {
            id: r.id,
            revoked: is_revoked(&env, &r.meta.wasm_hash),
            meta: r.meta,
            notice_secs: notice(&env, ring),
            activates: r.activates,
        })
    }
    /// How many of `who` have approved. Naming someone twice doesn't count twice.
    pub fn approvals(env: Env, id: u32, who: Vec<Address>) -> u32 {
        let s = env.storage().persistent();
        who.iter()
            .enumerate()
            .filter(|(i, a)| {
                who.first_index_of(a) == Some(*i as u32) && s.has(&Key::Approval(id, a.clone()))
            })
            .count() as u32
    }
    pub fn is_approved(env: Env, hash: BytesN<32>) -> bool {
        approved(&env).contains(&hash) && !is_revoked(&env, &hash)
    }
    pub fn approved_hashes(env: Env) -> Vec<BytesN<32>> {
        approved(&env)
    }
}

fn day(env: &Env) -> u64 {
    env.storage().instance().get(&Key::DaySecs).unwrap()
}
fn council(env: &Env) -> Council {
    env.storage().instance().get(&Key::Council).unwrap()
}
fn approved(env: &Env) -> Vec<BytesN<32>> {
    env.storage().instance().get(&Key::Approved).unwrap()
}
fn is_revoked(env: &Env, hash: &BytesN<32>) -> bool {
    env.storage().persistent().has(hash)
}
fn ring_state(env: &Env, ring: Ring) -> RingState {
    env.storage().instance().get(&Key::Ring(ring)).unwrap()
}
fn set_ring(env: &Env, ring: Ring, s: &RingState) {
    env.storage().instance().set(&Key::Ring(ring), s);
}
fn release(env: &Env, id: u32) -> Option<Release> {
    env.storage().persistent().get(&Key::Release(id))
}
fn at_stage(env: &Env, id: u32, status: Status) -> Result<Release, RegistryError> {
    let r = release(env, id).ok_or(RegistryError::NotFound)?;
    if r.status != status {
        return Err(RegistryError::WrongStage);
    }
    Ok(r)
}
fn store(env: &Env, r: &Release) {
    let (key, s) = (Key::Release(r.id), env.storage().persistent());
    s.set(&key, r);
    s.extend_ttl(&key, 30 * LEDGERS, 120 * LEDGERS);
    env.storage()
        .instance()
        .extend_ttl(30 * LEDGERS, 120 * LEDGERS);
}

fn notice(env: &Env, ring: Ring) -> u64 {
    day(env)
        * match ring {
            Ring::Canary => CANARY_DAYS,
            Ring::Stable => STABLE_DAYS,
        }
}

/// The one place that decides what followers run.
fn write_tag(env: &Env, ring: Ring, state: RingState) {
    env.executable_refs().set(&ring.tag(env), &state.wasm);
    Activated {
        ring,
        wasm_hash: state.wasm.clone(),
        release: state.release,
    }
    .publish(env);
    set_ring(env, ring, &state);
    extend(env, ring);
}

fn extend(env: &Env, ring: Ring) {
    env.executable_refs()
        .extend_ttl(&ring.tag(env), 30 * LEDGERS, 120 * LEDGERS);
    env.storage()
        .instance()
        .extend_ttl(30 * LEDGERS, 120 * LEDGERS);
}

fn require(c: &Council, approvers: &Vec<Address>, n: u32) -> Result<(), RegistryError> {
    distinct(approvers)?;
    if approvers.len() < n {
        return Err(RegistryError::NotEnoughApprovals);
    }
    for a in approvers.iter() {
        if !c.members.contains(&a) {
            return Err(RegistryError::NotCouncil);
        }
        a.require_auth();
    }
    Ok(())
}

fn distinct(list: &Vec<Address>) -> Result<(), RegistryError> {
    for (i, a) in list.iter().enumerate() {
        if list.first_index_of(&a) != Some(i as u32) {
            return Err(RegistryError::Duplicate);
        }
    }
    Ok(())
}

/// Every member runs account code approved here and has given up Ed25519.
fn check_council(env: &Env, c: &Council) -> Result<(), RegistryError> {
    let n = c.members.len();
    if n > MAX_MEMBERS || c.threshold < 2 || c.threshold > n || c.emergency < 2 {
        return Err(RegistryError::InvalidCouncil);
    }
    if c.emergency > c.threshold {
        return Err(RegistryError::InvalidCouncil);
    }
    distinct(&c.members)?;
    let approved = approved(env);
    for m in c.members.iter() {
        // The hash is checked right before the call it vouches for.
        let known = match m.executable() {
            Some(Executable::Wasm(h)) => approved.contains(&h) && !is_revoked(env, &h),
            _ => false,
        };
        if !known || MemberClient::new(env, &m).phase() != Phase::PostQuantum {
            return Err(RegistryError::NotPostQuantum);
        }
    }
    Ok(())
}
