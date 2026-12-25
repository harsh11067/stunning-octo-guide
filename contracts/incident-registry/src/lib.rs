#![no_std]
//! `incident-registry`: "my account was compromised, and these transactions
//! are disputed", said on chain by the account itself. Reference implementation
//! of `docs/v2/SEP-DRAFT-compromise-attestation.md`.
//!
//! An entry is one party's claim, never a verdict. The registry has no admin.
//! It relies on the account not letting hot keys file: a v2 account refuses to
//! sign any call to another contract with its Ed25519 or session keys.

use soroban_sdk::{
    contract, contracterror, contractevent, contractimpl, contracttype, Address, BytesN, Env,
    String, Symbol, Vec,
};

const LEDGERS: u32 = 17_280;
const MAX_ITEMS: u32 = 16;

#[contracterror]
#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord)]
#[repr(u32)]
pub enum IncidentError {
    NotFound = 1,
    TooMany = 2,
    NotOpen = 3,
    /// Only someone the incident names may answer it, once.
    NotAParty = 4,
    AlreadyAppealed = 5,
    InFuture = 6,
}

#[contracttype]
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
#[repr(u32)]
pub enum IncidentStatus {
    Open = 0,
    Withdrawn = 1,
    Resolved = 2,
}

#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Report {
    /// Which of the account's authorities confirmed it, e.g. `owner_pq`.
    pub authority: Symbol,
    pub compromised_since_ledger: u32,
    pub disputed_txs: Vec<BytesN<32>>,
    /// Who received disputed funds. Not an accusation.
    pub disputed_destinations: Vec<Address>,
    pub evidence_uri: String,
    pub evidence_hash: BytesN<32>,
}

#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Incident {
    pub account: Address,
    pub report: Report,
    pub filed_at_ledger: u32,
    pub status: IncidentStatus,
    pub note: Option<String>,
}

#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Appeal {
    pub party: Address,
    pub statement_uri: String,
    pub statement_hash: BytesN<32>,
}

#[contracttype]
enum Key {
    Count,
    Incident(u64),
    Of(Address),
    /// Incidents naming this transaction. Kept per account, so that nobody can
    /// fill the list for someone else's transaction.
    Disputed(BytesN<32>, Address),
    Appeals(u64),
}

#[contractevent(topics = ["incident", "filed"], data_format = "vec")]
pub struct Filed {
    #[topic]
    pub account: Address,
    pub id: u64,
}
#[contractevent(topics = ["incident", "closed"], data_format = "vec")]
pub struct Closed {
    pub id: u64,
    pub status: IncidentStatus,
}
#[contractevent(topics = ["incident", "appeal"], data_format = "vec")]
pub struct Appealed {
    pub id: u64,
    pub party: Address,
}

#[contract]
pub struct IncidentRegistry;

#[contractimpl]
impl IncidentRegistry {
    pub fn file(env: Env, account: Address, report: Report) -> Result<u64, IncidentError> {
        account.require_auth();
        let now = env.ledger().sequence();
        if report.compromised_since_ledger > now {
            return Err(IncidentError::InFuture);
        }
        if report.disputed_txs.len() > MAX_ITEMS || report.disputed_destinations.len() > MAX_ITEMS {
            return Err(IncidentError::TooMany);
        }
        let s = env.storage().instance();
        let id: u64 = s.get(&Key::Count).unwrap_or(0) + 1;
        s.set(&Key::Count, &id);
        s.extend_ttl(30 * LEDGERS, 120 * LEDGERS);
        for tx in report.disputed_txs.iter() {
            append(&env, Key::Disputed(tx, account.clone()), id);
        }
        append(&env, Key::Of(account.clone()), id);
        let incident = Incident {
            account: account.clone(),
            report,
            filed_at_ledger: now,
            status: IncidentStatus::Open,
            note: None,
        };
        put(&env, Key::Incident(id), &incident);
        Filed { account, id }.publish(&env);
        Ok(id)
    }

    /// The account takes the claim back.
    pub fn withdraw(env: Env, id: u64) -> Result<(), IncidentError> {
        close(&env, id, IncidentStatus::Withdrawn, None)
    }

    /// The account says how it ended.
    pub fn resolve(env: Env, id: u64, note: String) -> Result<(), IncidentError> {
        close(&env, id, IncidentStatus::Resolved, Some(note))
    }

    /// The other side of the story, from someone the incident names.
    pub fn appeal(
        env: Env,
        id: u64,
        party: Address,
        statement_uri: String,
        statement_hash: BytesN<32>,
    ) -> Result<(), IncidentError> {
        party.require_auth();
        let i = Self::incident(env.clone(), id).ok_or(IncidentError::NotFound)?;
        if !i.report.disputed_destinations.contains(&party) {
            return Err(IncidentError::NotAParty);
        }
        let mut all = Self::appeals(env.clone(), id);
        if all.iter().any(|a| a.party == party) {
            return Err(IncidentError::AlreadyAppealed);
        }
        all.push_back(Appeal {
            party: party.clone(),
            statement_uri,
            statement_hash,
        });
        put(&env, Key::Appeals(id), &all);
        Appealed { id, party }.publish(&env);
        Ok(())
    }

    pub fn incident(env: Env, id: u64) -> Option<Incident> {
        env.storage().persistent().get(&Key::Incident(id))
    }
    pub fn incidents_of(env: Env, account: Address) -> Vec<u64> {
        list(&env, &Key::Of(account))
    }
    /// Incidents in which `account` disputes this transaction.
    pub fn disputed(env: Env, tx_hash: BytesN<32>, account: Address) -> Vec<u64> {
        list(&env, &Key::Disputed(tx_hash, account))
    }
    pub fn appeals(env: Env, id: u64) -> Vec<Appeal> {
        env.storage()
            .persistent()
            .get(&Key::Appeals(id))
            .unwrap_or_else(|| Vec::new(&env))
    }
}

fn close(
    env: &Env,
    id: u64,
    status: IncidentStatus,
    note: Option<String>,
) -> Result<(), IncidentError> {
    let mut i = IncidentRegistry::incident(env.clone(), id).ok_or(IncidentError::NotFound)?;
    i.account.require_auth();
    if i.status != IncidentStatus::Open {
        return Err(IncidentError::NotOpen);
    }
    i.status = status;
    i.note = note;
    put(env, Key::Incident(id), &i);
    Closed { id, status }.publish(env);
    Ok(())
}

fn list(env: &Env, key: &Key) -> Vec<u64> {
    env.storage()
        .persistent()
        .get(key)
        .unwrap_or_else(|| Vec::new(env))
}

fn append(env: &Env, key: Key, id: u64) {
    let mut l = list(env, &key);
    l.push_back(id);
    put(env, key, &l);
}

fn put<T: soroban_sdk::IntoVal<Env, soroban_sdk::Val>>(env: &Env, key: Key, v: &T) {
    let s = env.storage().persistent();
    s.set(&key, v);
    s.extend_ttl(&key, 30 * LEDGERS, 120 * LEDGERS);
}
