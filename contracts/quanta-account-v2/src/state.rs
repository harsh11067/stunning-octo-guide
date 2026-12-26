use crate::Lockdown;
use quanta_shared::{Phase, PqKeyRef, PqSig, WotsSig};
use quanta_shared_v2::{Cap, CodeMode, GuardianSet, Helper, ReleasePolicy, Ring, Tier, When, DAY};
use soroban_sdk::{contracttype, Address, BytesN, Env, Symbol, Val, Vec};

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
    Shield,
    Breaker,
    Probation,
    LiveMandates,
    Mandate(u32),
    /// An address that a colder key has paid before.
    Paid(Address),
    /// The same for an `M…` address: the account and the number.
    PaidId(Address, u64),
    /// The calls behind a queued item.
    Plan(u64),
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
    pub fn hour(&self) -> u64 {
        self.day_secs.div_ceil(24)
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
    /// The id, the key (the account stores only its hash) and its signature.
    Mandate(u32, SessionKey, SessionSig),
    /// Exactly one of the others, and the independent verifier's word on it.
    Witnessed(Vec<QuantaSig>, Seen),
}

/// What the verifier signed: that it read this very request, and which kinds
/// of danger it found in it.
#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Seen {
    pub flags: u32,
    pub sig: PqSig,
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
    /// To the `M…` address made of `to` and this number.
    TransferId(u64),
    /// See `plan`. `token` and `amount` are its largest outflow, `to` is the
    /// first contract it calls.
    Execute,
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
// Every variant is a few handles; a box would only cost bytes of code.
#[allow(clippy::large_enum_variant)]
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
    Shield(Shield),
    Mandate(MandateParams),
}

/// What the account itself insists on, whoever signs. Without a shield it
/// behaves exactly like version 2.
#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Shield {
    /// Pays at once only where it has paid before, and calls other contracts
    /// only through `execute`.
    pub known_only: bool,
    /// Freezes once this share of a day's budget has left. 0: never.
    pub trip_percent: u32,
    /// Freezes at this many payments within an hour. 0: never.
    pub trip_count: u32,
    /// At most one.
    pub witness: Vec<Witness>,
    /// A recovery first brings the money to the haven, and the new key is on
    /// probation.
    pub landing: bool,
    /// The code each contract guardian is expected to run.
    pub guardian_code: Vec<GuardianCode>,
}

/// A second program, built separately, that has to read a request too.
#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Witness {
    pub key: PqKeyRef,
    /// The dangers it has to be asked about: see `flag`.
    pub flags: u32,
}

#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct GuardianCode {
    pub commitment: BytesN<32>,
    pub wasm: BytesN<32>,
}

/// Bits of [`Witness::flags`] and [`Seen::flags`].
pub mod flag {
    /// Money for an address this account has never paid.
    pub const NEW_PAYEE: u32 = 1;
    /// More than the instant budget, so it goes to the queue.
    pub const LARGE: u32 = 2;
    pub const APPROVE: u32 = 4;
    /// Calls to other contracts.
    pub const CALLS: u32 = 8;
    /// Changes who controls the account, or how.
    pub const SETTINGS: u32 = 16;
    /// Changes the program the account runs.
    pub const CODE: u32 = 32;
    pub const ALL: u32 = 63;
}

/// The self-tripping freeze. Kept apart from [`Config`], because a call that
/// loaded the configuration before `__check_auth` ran would undo it.
#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Breaker {
    pub payments: u32,
    pub resets: When,
    pub until: When,
    pub liftable: When,
}

impl Breaker {
    pub const NONE: Breaker = Breaker {
        payments: 0,
        resets: When::PAST,
        until: When::PAST,
        liftable: When::PAST,
    };
}

/// One call to make, and what it may do in this account's name further down.
#[contracttype]
#[derive(Clone)]
pub struct Call {
    pub contract: Address,
    pub func: Symbol,
    pub args: Vec<Val>,
    pub grants: Vec<Grant>,
}

#[contracttype]
#[derive(Clone)]
pub struct Grant {
    pub contract: Address,
    pub func: Symbol,
    pub args: Vec<Val>,
    pub grants: Vec<Grant>,
}

/// `after - before >= min_change`, checked on the real balance. Negative: what
/// may leave at most. Positive: what has to arrive.
#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Bound {
    pub asset: Address,
    pub min_change: i128,
}

#[contracttype]
#[derive(Clone)]
pub struct Plan {
    pub calls: Vec<Call>,
    pub bounds: Vec<Bound>,
}

/// A key for an agent, with a purpose. Or a trap that looks like one.
#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct MandateParams {
    /// `sha256("QSMK" ‖ xdr(account) ‖ xdr(key))`: what key it is stays hidden
    /// until it is used.
    pub key_hash: BytesN<32>,
    /// Random, or `sha256("QSHK" ‖ xdr(account) ‖ key_hash ‖ secret)`. Nobody
    /// but the owner can tell which.
    pub tag: BytesN<32>,
    /// Hash of the purpose in words.
    pub purpose: BytesN<32>,
    /// Empty: anyone, within `limits`.
    pub payees: Vec<Address>,
    /// What it may call through `execute`.
    pub calls: Vec<Allowed>,
    pub limits: Vec<Allowance>,
    pub ttl_secs: u64,
}

#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Allowed {
    pub contract: Address,
    pub func: Symbol,
}

#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Allowance {
    pub token: Address,
    pub per_day: i128,
    /// The most in one payment.
    pub each: i128,
}

#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Mandate {
    pub key_hash: BytesN<32>,
    pub tag: BytesN<32>,
    pub purpose: BytesN<32>,
    pub payees: Vec<Address>,
    pub calls: Vec<Allowed>,
    pub limits: Vec<Budget>,
    /// The most in one payment, in the order of `limits`.
    pub each: Vec<i128>,
    /// Unix seconds.
    pub expires_at: u64,
    pub used: bool,
    /// End of the pause after the first use.
    pub rested: When,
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

/// Ends every session and every mandate.
pub fn clear_sessions(env: &Env) {
    env.storage().instance().remove(&Key::LiveSessions);
    env.storage().instance().remove(&Key::LiveMandates);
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

pub fn shield(env: &Env) -> Option<Shield> {
    env.storage().instance().get(&Key::Shield)
}

pub fn set_shield(env: &Env, s: &Shield) {
    env.storage().instance().set(&Key::Shield, s);
}

pub fn breaker(env: &Env) -> Breaker {
    let b: Option<Breaker> = env.storage().instance().get(&Key::Breaker);
    b.unwrap_or(Breaker::NONE)
}

pub fn set_breaker(env: &Env, b: &Breaker) {
    env.storage().instance().set(&Key::Breaker, b);
}

pub fn probation(env: &Env) -> Option<When> {
    let w: Option<When> = env.storage().instance().get(&Key::Probation);
    w.filter(|w| !w.reached(env))
}

pub fn set_probation(env: &Env, until: Option<When>) {
    let s = env.storage().instance();
    match until {
        Some(w) => s.set(&Key::Probation, &w),
        None => s.remove(&Key::Probation),
    }
}

pub fn paid(env: &Env, who: &Address) -> bool {
    env.storage().persistent().has(&Key::Paid(who.clone()))
}

pub fn set_paid(env: &Env, who: &Address) {
    persist(env, &Key::Paid(who.clone()), &());
}

pub fn paid_id(env: &Env, who: &Address, id: u64) -> bool {
    env.storage()
        .persistent()
        .has(&Key::PaidId(who.clone(), id))
}

pub fn set_paid_id(env: &Env, who: &Address, id: u64) {
    persist(env, &Key::PaidId(who.clone(), id), &());
}

pub fn forget_paid(env: &Env, who: &Address) {
    env.storage().persistent().remove(&Key::Paid(who.clone()));
}

pub fn plan(env: &Env, id: u64) -> Option<Plan> {
    env.storage().persistent().get(&Key::Plan(id))
}

pub fn set_plan(env: &Env, id: u64, p: &Plan) {
    persist(env, &Key::Plan(id), p);
}

pub fn drop_plan(env: &Env, id: u64) {
    env.storage().persistent().remove(&Key::Plan(id));
}

/// Like [`live_sessions`].
pub fn live_mandates(env: &Env) -> Vec<u32> {
    env.storage()
        .instance()
        .get(&Key::LiveMandates)
        .unwrap_or_else(|| Vec::new(env))
}

pub fn set_live_mandates(env: &Env, ids: &Vec<u32>) {
    env.storage().instance().set(&Key::LiveMandates, ids);
}

pub fn mandate(env: &Env, id: u32) -> Option<Mandate> {
    if !live_mandates(env).contains(id) {
        return None;
    }
    env.storage().persistent().get(&Key::Mandate(id))
}

pub fn set_mandate(env: &Env, id: u32, m: &Mandate) {
    persist(env, &Key::Mandate(id), m);
}

pub fn drop_mandate(env: &Env, id: u32) {
    let mut live = live_mandates(env);
    if let Some(at) = live.first_index_of(id) {
        live.remove(at);
        set_live_mandates(env, &live);
    }
    env.storage().persistent().remove(&Key::Mandate(id));
}
