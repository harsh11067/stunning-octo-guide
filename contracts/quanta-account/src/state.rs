use crate::{limits::Allowance, Lockdown};
use quanta_shared::{Guardians, Phase, PqKeyRef, PqSig, SpendLimit, WotsSig};
use soroban_sdk::{contracttype, Address, BytesN, Env, Vec};

const DAY: u32 = 17_280;
const TTL_THRESHOLD: u32 = 30 * DAY;
const TTL_TARGET: u32 = 120 * DAY;

#[contracttype]
pub enum Key {
    Config,
    Guardians,
    LiveSessions,
    NextSession,
    Recovery,
    Session(u32),
    UsedRoot(BytesN<32>),
}

#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum PqCommitment {
    None,
    Key(PqKeyRef),
}

#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Config {
    pub phase: Phase,
    /// Ed25519 owner key. `None` exactly when the phase is PostQuantum.
    pub classical: Option<BytesN<32>>,
    pub pq: PqCommitment,
    pub breakglass_root: Option<BytesN<32>>,
    pub canaries: Vec<Address>,
    pub classical_sunset: Option<u32>,
    pub allowances: Vec<Allowance>,
    pub min_hybrid_ledgers: u32,
    pub hybrid_since: Option<u32>,
    pub lockdown: Lockdown,
    pub lockdown_since: u32,
}

impl Config {
    pub fn classical(env: &Env, key: BytesN<32>) -> Self {
        Config {
            phase: Phase::Classical,
            classical: Some(key),
            pq: PqCommitment::None,
            breakglass_root: None,
            canaries: Vec::new(env),
            classical_sunset: None,
            allowances: Vec::new(env),
            min_hybrid_ledgers: 0,
            hybrid_since: None,
            lockdown: Lockdown::None,
            lockdown_since: 0,
        }
    }
}

/// The signature type of `__check_auth`.
#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum QuantaSig {
    Classical(BytesN<64>),
    Pq(PqSig),
    Hybrid(BytesN<64>, PqSig),
    Session(u32, SessionSig),
    BreakGlass(WotsSig),
}

/// Whether a session is quantum-vulnerable follows from its key type. It is not
/// a flag someone could set wrongly.
#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum SessionKey {
    Ed25519(BytesN<32>),
    MlDsa(PqKeyRef),
}

#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum SessionSig {
    Ed25519(BytesN<64>),
    MlDsa(PqSig),
}

#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct SessionParams {
    pub key: SessionKey,
    pub limits: Vec<SpendLimit>,
    pub expires_at: u32,
}

#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Session {
    pub key: SessionKey,
    pub limits: Vec<Allowance>,
    pub expires_at: u32,
}

#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct RecoveryRequest {
    pub new_pq: PqKeyRef,
    pub new_breakglass_root: Option<BytesN<32>>,
    pub approvals: Vec<Address>,
    pub execute_after: u32,
}

pub fn load(env: &Env) -> Config {
    env.storage().instance().get(&Key::Config).unwrap()
}

pub fn save(env: &Env, cfg: &Config) {
    env.storage().instance().set(&Key::Config, cfg);
}

pub fn extend_ttl(env: &Env) {
    env.storage()
        .instance()
        .extend_ttl(TTL_THRESHOLD, TTL_TARGET);
}

pub fn guardians(env: &Env) -> Option<Guardians> {
    env.storage().instance().get(&Key::Guardians)
}

pub fn recovery(env: &Env) -> Option<RecoveryRequest> {
    env.storage().persistent().get(&Key::Recovery)
}

pub fn set_recovery(env: &Env, r: &RecoveryRequest) {
    env.storage().persistent().set(&Key::Recovery, r);
    env.storage()
        .persistent()
        .extend_ttl(&Key::Recovery, TTL_THRESHOLD, TTL_TARGET);
}

pub fn clear_recovery(env: &Env) {
    env.storage().persistent().remove(&Key::Recovery);
}

/// Ids of sessions that may sign. A stored session outside this list is dead.
pub fn live_sessions(env: &Env) -> Vec<u32> {
    env.storage()
        .instance()
        .get(&Key::LiveSessions)
        .unwrap_or_else(|| Vec::new(env))
}

pub fn set_live_sessions(env: &Env, ids: &Vec<u32>) {
    env.storage().instance().set(&Key::LiveSessions, ids);
}

pub fn clear_sessions(env: &Env) {
    env.storage().instance().remove(&Key::LiveSessions);
}

pub fn next_session_id(env: &Env) -> u32 {
    let s = env.storage().instance();
    let id: u32 = s.get(&Key::NextSession).unwrap_or(0);
    s.set(&Key::NextSession, &(id + 1));
    id
}

pub fn session(env: &Env, id: u32) -> Option<Session> {
    if !live_sessions(env).contains(id) {
        return None;
    }
    env.storage().persistent().get(&Key::Session(id))
}

pub fn set_session(env: &Env, id: u32, s: &Session) {
    let key = Key::Session(id);
    env.storage().persistent().set(&key, s);
    env.storage()
        .persistent()
        .extend_ttl(&key, TTL_THRESHOLD, TTL_TARGET);
}
