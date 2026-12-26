//! What the chain says, as told by at least two operators who don't know of
//! each other. One of them may lie or be hacked; then they disagree, and the
//! program stops.

use crate::{
    theirs,
    value::{Address, Val},
};
use std::{collections::BTreeMap, time::Duration};
use stellar_xdr as x;
use x::{ReadXdr, WriteXdr};

type R<T> = Result<T, String>;

/// Something that answers for ledger entries. Tests bring their own.
pub trait Source {
    fn name(&self) -> &str;
    /// The entry for each key, or `None` where there is none.
    fn entries(&self, keys: &[Vec<u8>]) -> R<Vec<Option<Vec<u8>>>>;
}

pub struct Rpc {
    url: String,
    agent: ureq::Agent,
}

impl Rpc {
    pub fn new(url: &str) -> Self {
        let agent = ureq::Agent::config_builder()
            .timeout_global(Some(Duration::from_secs(15)))
            .build()
            .into();
        Rpc {
            url: url.into(),
            agent,
        }
    }
    pub fn latest(&self) -> R<u64> {
        let r = self.ask("getLatestLedger", serde_json::json!({}))?;
        r["sequence"].as_u64().ok_or("no ledger".into())
    }
    fn ask(&self, method: &str, params: serde_json::Value) -> R<serde_json::Value> {
        let body = serde_json::json!({
            "jsonrpc": "2.0", "id": 1, "method": method, "params": params,
        });
        let mut r = self
            .agent
            .post(&self.url)
            .send_json(&body)
            .map_err(|e| format!("{}: {e}", self.url))?;
        let r: serde_json::Value = r.body_mut().read_json().map_err(|e| e.to_string())?;
        match r.get("result") {
            Some(v) => Ok(v.clone()),
            None => Err(format!("{}: {}", self.url, r["error"])),
        }
    }
}

impl Source for Rpc {
    fn name(&self) -> &str {
        &self.url
    }
    fn entries(&self, keys: &[Vec<u8>]) -> R<Vec<Option<Vec<u8>>>> {
        let text: Vec<String> = keys.iter().map(|k| base64(k)).collect();
        let r = self.ask("getLedgerEntries", serde_json::json!({ "keys": text }))?;
        let list = r["entries"].as_array().cloned().unwrap_or_default();
        text.iter()
            .map(|k| {
                let hit = list.iter().find(|e| e["key"].as_str() == Some(k));
                match hit.map(|e| e["xdr"].as_str()) {
                    None => Ok(None),
                    Some(Some(b)) => unbase64(b).map(Some),
                    Some(None) => Err(format!("{}: an entry without data", self.url)),
                }
            })
            .collect()
    }
}

const B64: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

pub fn base64(b: &[u8]) -> String {
    b.chunks(3)
        .flat_map(|c| {
            let n = c.iter().fold(0u32, |a, x| a << 8 | *x as u32) << (8 * (3 - c.len()));
            (0..4).map(move |i| match i <= c.len() {
                true => B64[(n >> (18 - 6 * i)) as usize & 63] as char,
                false => '=',
            })
        })
        .collect()
}

pub fn unbase64(s: &str) -> R<Vec<u8>> {
    let s = s.trim().trim_end_matches('=');
    let (mut acc, mut bits, mut out) = (0u32, 0, Vec::with_capacity(s.len() * 3 / 4));
    for c in s.bytes().filter(|c| !c.is_ascii_whitespace()) {
        let v = B64.iter().position(|x| *x == c).ok_or("not base64")? as u32;
        acc = (acc << 6 | v) & 0xffffff;
        bits += 6;
        if bits >= 8 {
            bits -= 8;
            out.push((acc >> bits) as u8);
        }
    }
    Ok(out)
}

// ---- agreement --------------------------------------------------------------

pub struct Chain {
    sources: Vec<Box<dyn Source>>,
}

impl Chain {
    /// `alone` accepts a single operator. Then the answers are only as honest
    /// as that one.
    pub fn new(sources: Vec<Box<dyn Source>>, alone: bool) -> R<Self> {
        let mut hosts: Vec<&str> = sources
            .iter()
            .map(|s| s.name().split('/').nth(2).unwrap_or(s.name()))
            .collect();
        hosts.sort();
        hosts.dedup();
        if hosts.len() != sources.len() {
            return Err("the same operator twice is still one operator".into());
        }
        if hosts.len() < 2 && !(alone && hosts.len() == 1) {
            return Err("this needs two operators (--rpc A --rpc B)".into());
        }
        Ok(Chain { sources })
    }

    /// Every operator has to say the same. A few tries, because one can be a
    /// ledger ahead of the other.
    fn read(&self, keys: &[x::LedgerKey]) -> R<Vec<Option<x::LedgerEntryData>>> {
        let keys: Vec<Vec<u8>> = keys
            .iter()
            .map(|k| k.to_xdr(x::Limits::none()).map_err(|e| e.to_string()))
            .collect::<R<_>>()?;
        for attempt in 0..4 {
            if attempt > 0 {
                std::thread::sleep(Duration::from_millis(1_500));
            }
            let answers = self
                .sources
                .iter()
                .map(|s| s.entries(&keys))
                .collect::<R<Vec<_>>>()?;
            if answers.windows(2).all(|w| w[0] == w[1]) {
                return answers[0]
                    .iter()
                    .map(|e| match e {
                        None => Ok(None),
                        Some(b) => {
                            let l = x::Limits {
                                depth: 200,
                                len: b.len(),
                            };
                            let e = x::LedgerEntryData::from_xdr(b, l);
                            e.map(Some).map_err(|e| e.to_string())
                        }
                    })
                    .collect();
            }
        }
        let names: Vec<&str> = self.sources.iter().map(|s| s.name()).collect();
        Err(format!(
            "{} tell different stories about the chain. Don't sign anything",
            names.join(" and ")
        ))
    }
}

fn contract_key(id: &[u8; 32], key: x::ScVal) -> x::LedgerKey {
    x::LedgerKey::ContractData(x::LedgerKeyContractData {
        contract: x::ScAddress::Contract(x::ContractId(x::Hash(*id))),
        key,
        durability: x::ContractDataDurability::Persistent,
    })
}

fn symbol(s: &str) -> x::ScVal {
    x::ScVal::Symbol(x::ScSymbol(s.try_into().unwrap()))
}

fn keyed(items: Vec<x::ScVal>) -> x::ScVal {
    x::ScVal::Vec(Some(x::ScVec(items.try_into().unwrap())))
}

fn sc_address(a: &Address) -> R<x::ScVal> {
    Ok(x::ScVal::Address(match a {
        Address::Account(k) => x::ScAddress::Account(x::AccountId(
            x::PublicKey::PublicKeyTypeEd25519(x::Uint256(*k)),
        )),
        Address::Contract(k) => x::ScAddress::Contract(x::ContractId(x::Hash(*k))),
        _ => return Err("a numbered address is no key".into()),
    }))
}

// ---- what is read -----------------------------------------------------------

#[derive(Clone, Debug, Default)]
pub struct Account {
    /// SHA-256 of the owner's ML-DSA key.
    pub owner: Vec<u8>,
    pub haven: Option<Address>,
    pub trusted: Vec<Address>,
    /// The verifier's key and the dangers it is asked about.
    pub witness: Option<(Vec<u8>, u32)>,
    pub known_only: bool,
    pub queue: Vec<Val>,
    /// The calls behind queued items that are more than a payment.
    pub plans: BTreeMap<u64, Val>,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Token {
    /// `XLM`, or code and issuer. Only the network's own asset contract can
    /// be believed about its name.
    pub name: String,
    pub decimals: u32,
}

fn storage(e: Option<x::LedgerEntryData>) -> Option<(x::ContractExecutable, Vec<(Val, Val)>)> {
    let Some(x::LedgerEntryData::ContractData(d)) = e else {
        return None;
    };
    let x::ScVal::ContractInstance(i) = d.val else {
        return None;
    };
    // An entry in a form we don't know can't be one that we need.
    let s = i.storage.map(|m| {
        m.iter()
            .filter_map(|e| Some((theirs::val(&e.key).ok()?, theirs::val(&e.val).ok()?)))
            .collect()
    });
    Some((i.executable, s.unwrap_or_default()))
}

fn persistent(e: Option<x::LedgerEntryData>) -> R<Option<Val>> {
    match e {
        None => Ok(None),
        Some(x::LedgerEntryData::ContractData(d)) => theirs::val(&d.val).map(Some),
        Some(_) => Err("the chain sent something else than was asked for".into()),
    }
}

fn at<'a>(s: &'a [(Val, Val)], key: &str) -> Option<&'a Val> {
    s.iter()
        .find(|(k, _)| k.variant() == Some((key, &[])) || k.symbol() == Some(key))
        .map(|(_, v)| v)
}

impl Chain {
    pub fn account(&self, id: &Address) -> R<Account> {
        let Address::Contract(id) = id else {
            return Err("this is about an ordinary account, not a QuantaSwitch one".into());
        };
        let mut entries = self.read(&[
            contract_key(id, x::ScVal::LedgerKeyContractInstance),
            contract_key(id, keyed(vec![symbol("Queue")])),
        ])?;
        let queue = match persistent(entries.pop().flatten())? {
            Some(Val::Vec(q)) => q,
            None => vec![],
            Some(_) => return Err("this account's queue can't be read".into()),
        };
        let (_, s) = storage(entries.remove(0)).ok_or("no such account")?;
        let mut plans = BTreeMap::new();
        for item in &queue {
            let kind = item.get("kind").and_then(|k| k.variant());
            if let (Some(("Execute", _)), Some(n)) = (kind, item.get("id").and_then(|v| v.u64())) {
                let key = contract_key(id, keyed(vec![symbol("Plan"), x::ScVal::U64(n)]));
                if let Some(p) = persistent(self.read(&[key])?.remove(0))? {
                    plans.insert(n, p);
                }
            }
        }
        let cfg = at(&s, "Config").ok_or("this contract is not a QuantaSwitch account")?;
        let list = |v: Option<&Val>| v.and_then(|v| v.vec()).unwrap_or(&[]).to_vec();
        let shield = at(&s, "Shield");
        let witness = list(shield.and_then(|s| s.get("witness"))).pop();
        let of = |k: &Val| Some(k.get("pk_hash")?.bytes()?.to_vec());
        Ok(Account {
            owner: cfg
                .get("pq")
                .and_then(of)
                .ok_or("this contract is not a QuantaSwitch account")?,
            haven: cfg.get("haven").and_then(|h| h.address()).cloned(),
            trusted: list(cfg.get("trusted"))
                .iter()
                .filter_map(|v| v.address().cloned())
                .collect(),
            witness: witness.and_then(|w| Some((of(w.get("key")?)?, w.get("flags")?.u32()?))),
            known_only: shield.and_then(|s| s.get("known_only")) == Some(&Val::Bool(true)),
            queue,
            plans,
        })
    }

    /// Which of these addresses the account has paid before.
    pub fn paid(&self, account: &Address, who: &[Address]) -> R<Vec<bool>> {
        let Address::Contract(id) = account else {
            return Err("not a contract".into());
        };
        if who.is_empty() {
            return Ok(vec![]);
        }
        let keys = who
            .iter()
            .map(|a| {
                let base = sc_address(&a.base())?;
                Ok(contract_key(
                    id,
                    match a.number() {
                        None => keyed(vec![symbol("Paid"), base]),
                        Some(n) => keyed(vec![symbol("PaidId"), base, x::ScVal::U64(n)]),
                    },
                ))
            })
            .collect::<R<Vec<_>>>()?;
        Ok(self.read(&keys)?.iter().map(|e| e.is_some()).collect())
    }

    pub fn token(&self, id: &Address) -> R<Option<Token>> {
        let Address::Contract(raw) = id else {
            return Ok(None);
        };
        let key = contract_key(raw, x::ScVal::LedgerKeyContractInstance);
        let Some((code, s)) = storage(self.read(&[key])?.remove(0)) else {
            return Ok(None);
        };
        if code != x::ContractExecutable::StellarAsset {
            return Ok(None);
        }
        let name = match at(&s, "AssetInfo").and_then(|v| v.variant()) {
            Some(("Native", _)) => "XLM".to_string(),
            Some((_, [info])) => {
                let code = match info.get("asset_code") {
                    Some(Val::String(b) | Val::Bytes(b)) => crate::text::plain(b),
                    _ => return Ok(None),
                };
                let code = code.trim_end_matches("\\x00").to_string();
                let issuer: Option<[u8; 32]> = match info.get("issuer") {
                    Some(Val::Bytes(b)) => b.clone().try_into().ok(),
                    Some(Val::Address(Address::Account(k))) => Some(*k),
                    _ => None,
                };
                let issuer = issuer.ok_or("an asset without an issuer")?;
                format!("{code} issued by {}", Address::Account(issuer))
            }
            _ => return Ok(None),
        };
        Ok(Some(Token { name, decimals: 7 }))
    }
}
