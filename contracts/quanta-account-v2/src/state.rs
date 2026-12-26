use crate::Lockdown;
use quanta_shared::{Phase, PqKeyRef, PqSig, WotsSig};
use quanta_shared_v2::{Cap, CodeMode, GuardianSet, Helper, ReleasePolicy, Ring, Tier, When, DAY};
use soroban_sdk::{contracttype, Address, BytesN, Env, Vec};

const LEDGERS: u32 = 17_280;
const TTL_THRESHOLD: u32 = 30 * LEDGERS;
const TTL_TARGET: u32 = 120 * LEDGERS;

#[contracttype]
pub enum Key {
    Config,
    Budgets,
    Guardians,
    LiveSessions,
    NextSession,
    Queue,
    Pending,
    Recovery,
    Session(u32),
    UsedRoot(BytesN<32>),
    /// Earliest next freeze by this address. The account's own address stands
    /// for its Ed25519 key.
    NextFreeze(Address),
}

#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Config {
    pub phase: Phase,
    /// Ed25519 owner key. `None` exactly when the phase is PostQuantum.
    pub classical: Option<BytesN<32>>,
    pub pq: PqKeyRef,
    pub breakglass_root: Option<BytesN<32>>,
    pub canaries: Vec<Address>,
    pub classical_sunset: Option<u32>,
    pub lockdown: Lockdown,
    pub lockdown_since: u32,
    pub hybrid_days: u32,
    /// Earliest end of the Hybrid phase.
    pub hybrid_until: When,
    /// One epoch per kind of key. With a shared one, an Ed25519 thief could
    /// keep bumping it to void every signature of the owner.
    pub classical_epoch: u32,
    pub owner_epoch: u32,
    pub haven: Option<Address>,
    /// Destinations whose queued payments always get the shortest delay.
    pub trusted: Vec<Address>,
    pub helpers: Vec<Helper>,
    pub freeze: Freeze,
    pub contested_until: When,
    /// Both still running: owner and guardians are fighting.
    pub veto_window: When,
    pub override_window: When,
    pub registry: Option<Address>,
    pub code: CodeMode,
    pub release_policy: ReleasePolicy,
    /// Money goes to an address the account doesn't know only if two different
    /// keys want it, and the Ed25519 key alone pays nobody at once.
    pub two_keys: bool,
    pub day_secs: u64,
    pub next_id: u64,
}

impl Config {
    pub fn days(&self, n: u64) -> u64 {
        self.day_secs * n
    }
    pub fn take_id(&mut self) -> u64 {
        self.next_id += 1;
        self.next_id
    }
    pub fn real_time(&self) -> bool {
        self.day_secs >= DAY
    }
}

/// Outflows stop until `until`. Set by a hot key or a helper it is weak
/// (`tier` is Classical) and the owner can lift it.
#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Freeze {
    pub tier: Tier,
    pub until: When,
    pub liftable: When,
}

impl Freeze {
    pub const NONE: Freeze = Freeze {
        tier: Tier::Session,
        until: When::PAST,
        liftable: When::PAST,
    };
}

/// The signature type of `__check_auth`.
#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct QuantaSigV2 {
    pub epoch: u32,
    /// Unix seconds.
    pub expires_at: u64,
    pub inner: QuantaSig,
}

#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum QuantaSig {
    Classical(BytesN<64>),
    Pq(PqSig),
    Hybrid(BytesN<64>, PqSig),
    Session(u32, SessionSig),
    BreakGlass(WotsSig),
}

/// Who asks for a rescue action. `Classical` and `Owner` need this account's
/// own signature, and `__check_auth` makes sure it is at least that cold. The
/// others authorize with their own address.
#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum By {
    Classical,
    Owner,
    Guardians(Vec<Approver>),
    Helper(Address),
    Anyone,
}

/// A guardian stepping forward: the address and the salt behind a commitment.
#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Approver {
    pub guardian: Address,
    pub salt: BytesN<32>,
}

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
    pub limits: Vec<Cap>,
    pub ttl_secs: u64,
}

#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Session {
    pub key: SessionKey,
    pub limits: Vec<Budget>,
    /// Unix seconds.
    pub expires_at: u64,
}

#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Budget {
    pub token: Address,
    pub per_day: i128,
    pub spent: i128,
    pub resets: When,
}

#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum QueueKind {
    Transfer,
    /// Expiration ledger of the allowance.
    Approve(u32),
}

/// A payment waiting in public.
#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Queued {
    pub id: u64,
    pub token: Address,
    pub to: Address,
    pub amount: i128,
    pub kind: QueueKind,
    pub tier: Tier,
    /// A second kind of key has agreed. Only asked for with `two_keys`.
    pub confirmed: bool,
    pub ready: When,
    /// Nobody can execute it after this. An old item must not sleep for years.
    pub expires: When,
}

/// Everything about an account that can be changed after its birth.
#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Change {
    Haven(Address),
    Guardians(GuardianSet),
    Budget(Cap),
    Trust(Address),
    Untrust(Address),
    Canaries(Vec<Address>),
    Sunset(u32),
    /// Install with `propose_key`, which also takes the proof of possession.
    OwnerKey(PqKeyRef),
    BreakGlass(BytesN<32>),
    Helpers(Vec<Helper>),
    ReleasePolicy(ReleasePolicy),
    Follow(Ring),
    UnpinTo(BytesN<32>),
    TwoKeys(bool),
}

#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Pending {
    pub id: u64,
    pub change: Change,
    pub tier: Tier,
    pub ready: When,
    pub expires: When,
}

#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Recovery {
    pub new_pq: PqKeyRef,
    pub new_breakglass_root: Option<BytesN<32>>,
    pub approvals: Vec<Address>,
    pub ready: When,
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

pub fn budgets(env: &Env) -> Vec<Budget> {
    env.storage().instance().get(&Key::Budgets).unwrap()
}

pub fn set_budgets(env: &Env, b: &Vec<Budget>) {
    env.storage().instance().set(&Key::Budgets, b);
}

pub fn guardians(env: &Env) -> GuardianSet {
    env.storage().instance().get(&Key::Guardians).unwrap()
}

pub fn set_guardians(env: &Env, g: &GuardianSet) {
    env.storage().instance().set(&Key::Guardians, g);
}

fn persist<T: soroban_sdk::IntoVal<Env, soroban_sdk::Val>>(env: &Env, key: &Key, v: &T) {
    let s = env.storage().persistent();
    s.set(key, v);
    s.extend_ttl(key, TTL_THRESHOLD, TTL_TARGET);
}

/// Live items only: expired ones are as good as gone.
pub fn queue(env: &Env) -> Vec<Queued> {
    let all: Vec<Queued> = env
        .storage()
        .persistent()
        .get(&Key::Queue)
        .unwrap_or_else(|| Vec::new(env));
    let mut live = Vec::new(env);
    all.iter()
        .filter(|q| !q.expires.reached(env))
        .for_each(|q| live.push_back(q));
    live
}

pub fn set_queue(env: &Env, q: &Vec<Queued>) {
    persist(env, &Key::Queue, q);
}

pub fn pending(env: &Env) -> Vec<Pending> {
    let all: Vec<Pending> = env
        .storage()
        .persistent()
        .get(&Key::Pending)
        .unwrap_or_else(|| Vec::new(env));
    let mut live = Vec::new(env);
    all.iter()
        .filter(|p| !p.expires.reached(env))
        .for_each(|p| live.push_back(p));
    live
}

pub fn set_pending(env: &Env, p: &Vec<Pending>) {
    persist(env, &Key::Pending, p);
}

pub fn recovery(env: &Env) -> Option<Recovery> {
    env.storage().persistent().get(&Key::Recovery)
}

pub fn set_recovery(env: &Env, r: &Recovery) {
    persist(env, &Key::Recovery, r);
}

pub fn clear_recovery(env: &Env) {
    env.storage().persistent().remove(&Key::Recovery);
}

pub fn next_freeze(env: &Env, who: &Address) -> Option<When> {
    env.storage()
        .persistent()
        .get(&Key::NextFreeze(who.clone()))
}

pub fn set_next_freeze(env: &Env, who: &Address, at: &When) {
    persist(env, &Key::NextFreeze(who.clone()), at);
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
    persist(env, &Key::Session(id), s);
}
