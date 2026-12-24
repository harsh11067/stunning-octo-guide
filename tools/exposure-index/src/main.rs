//! Exposure Index: how much XLM sits behind Ed25519 public keys.
//!
//! Reads the complete ledger state that Stellar's validators publish as history
//! archives. That state is a list of buckets, newest first. The first bucket
//! that mentions an account has its current version. Every bucket is named after
//! its SHA-256, which is checked here, so the archive's host isn't trusted for
//! more than the list of names.
//!
//! `npm run exposure:index` downloads about 5 GB and writes exposure-index.json.

use flate2::read::MultiGzDecoder;
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::{
    collections::HashSet,
    error::Error,
    fs::{self, File},
    io::{BufReader, Read},
    path::{Path, PathBuf},
    process::Command,
};
use stellar_xdr::{
    AccountEntry, AccountEntryExt, AccountEntryExtensionV1Ext, AccountEntryExtensionV2Ext,
    LedgerEntry, LedgerEntryData, Limits, PublicKey, ReadXdr, SignerKey,
};

const ARCHIVE: &str = "https://history.stellar.org/prd/core-live/core_live_001";
/// Only asked when the ledger closed.
const HORIZON: &str = "https://horizon.stellar.org";
/// Ledger of the Protocol 19 upgrade, 8 June 2022, as found in the archive's
/// ledger headers. Since then, accounts record when they last
/// sent a transaction.
const PROTOCOL_19: u32 = 41_232_715;
const STROOPS: u128 = 10_000_000;

type Result<T> = std::result::Result<T, Box<dyn Error>>;

fn main() -> Result<()> {
    let mut args = std::env::args().skip(1);
    let cache = PathBuf::from(args.next().unwrap_or("target/exposure-index".into()));
    let out = args.next().unwrap_or("exposure-index.json".into());
    fs::create_dir_all(&cache)?;
    let state = cache.join("state.json");
    if !state.exists() {
        download(
            &format!("{ARCHIVE}/.well-known/stellar-history.json"),
            &state,
        )?;
    }
    let state: Value = serde_json::from_slice(&fs::read(state)?)?;
    let ledger = state["currentLedger"].as_u64().ok_or("no ledger")? as u32;

    let mut index = Index::default();
    let levels = state["currentBuckets"].as_array().ok_or("no buckets")?;
    let names: Vec<&str> = levels
        .iter()
        .flat_map(|l| [&l["curr"], &l["snap"]])
        .filter_map(|n| n.as_str())
        .filter(|n| n.bytes().any(|b| b != b'0'))
        .collect();
    for (i, name) in names.iter().enumerate() {
        let path = cache.join(format!("{name}.xdr.gz"));
        if !path.exists() {
            let (a, b, c) = (&name[..2], &name[2..4], &name[4..6]);
            download(
                &format!("{ARCHIVE}/bucket/{a}/{b}/{c}/bucket-{name}.xdr.gz"),
                &path,
            )?;
        }
        eprintln!("bucket {}/{} {name}", i + 1, names.len());
        read_bucket(&path, name, |id, account| index.add(id, account))?;
    }
    let header = cache.join(format!("ledger-{ledger}.json"));
    if !header.exists() {
        download(&format!("{HORIZON}/ledgers/{ledger}"), &header)?;
    }
    let header: Value = serde_json::from_slice(&fs::read(header)?)?;
    let server = state["server"].as_str().unwrap_or("");
    let report = index.report(ledger, &header["closed_at"], server);
    fs::write(&out, serde_json::to_string_pretty(&report)? + "\n")?;
    println!("{}", serde_json::to_string_pretty(&report)?);
    Ok(())
}

fn download(url: &str, to: &Path) -> Result<()> {
    let part = to.with_extension("part");
    let ok = Command::new("curl")
        .args(["-sSf", "--retry", "5", "-o"])
        .args([part.as_os_str(), url.as_ref()])
        .status()?
        .success();
    if !ok {
        return Err(format!("could not download {url}").into());
    }
    Ok(fs::rename(part, to)?)
}

// ---- buckets ----------------------------------------------------------------

/// Hashes everything that is read through it.
struct Hashing<R>(R, Sha256);
impl<R: Read> Read for Hashing<R> {
    fn read(&mut self, buf: &mut [u8]) -> std::io::Result<usize> {
        let n = self.0.read(buf)?;
        self.1.update(&buf[..n]);
        Ok(n)
    }
}

/// Calls `each` with every account the bucket mentions, `None` if it was removed.
fn read_bucket(
    path: &Path,
    sha256: &str,
    mut each: impl FnMut([u8; 32], Option<(u32, AccountEntry)>),
) -> Result<()> {
    let gz = MultiGzDecoder::new(BufReader::with_capacity(1 << 20, File::open(path)?));
    let mut r = BufReader::with_capacity(1 << 20, Hashing(gz, Sha256::new()));
    let mut entry = Vec::new();
    while let Some(len) = frame(&mut r)? {
        entry.resize(len, 0);
        r.read_exact(&mut entry)?;
        if let Some((id, account)) = parse(&entry)? {
            each(id, account);
        }
    }
    let hash = r.into_inner().1.finalize();
    let hash: String = hash.iter().map(|b| format!("{b:02x}")).collect();
    if hash != sha256 {
        return Err(format!("{} is corrupt: its hash is {hash}", path.display()).into());
    }
    Ok(())
}

/// Length of the next record, from its RFC 5531 record mark.
fn frame(r: &mut impl Read) -> Result<Option<usize>> {
    let mut mark = [0; 4];
    match r.read(&mut mark[..1])? {
        0 => return Ok(None),
        _ => r.read_exact(&mut mark[1..])?,
    }
    Ok(Some((u32::from_be_bytes(mark) & 0x7fff_ffff) as usize))
}

type Found = Option<([u8; 32], Option<(u32, AccountEntry)>)>;

/// Decodes a `BucketEntry` if it is about an account. Most entries are not, so
/// this looks at the two discriminants first.
fn parse(entry: &[u8]) -> Result<Found> {
    let word = |i: usize| {
        entry
            .get(i..i + 4)
            .map(|b| i32::from_be_bytes(b.try_into().unwrap()))
    };
    const ACCOUNT: Option<i32> = Some(0);
    match word(0).ok_or("short entry")? {
        // LIVEENTRY and INITENTRY: a LedgerEntry, which starts with the ledger
        // that last modified it.
        0 | 2 if word(8) == ACCOUNT => {
            let e = LedgerEntry::from_xdr(&entry[4..], Limits::none())?;
            let LedgerEntryData::Account(a) = e.data else {
                return Err("not an account".into());
            };
            let PublicKey::PublicKeyTypeEd25519(id) = &a.account_id.0;
            Ok(Some((id.0, Some((e.last_modified_ledger_seq, a)))))
        }
        // DEADENTRY: a LedgerKey. The id follows two discriminants.
        1 if word(4) == ACCOUNT => {
            let id = entry.get(12..44).ok_or("short key")?;
            Ok(Some((id.try_into()?, None)))
        }
        _ => Ok(None),
    }
}

// ---- figures ----------------------------------------------------------------

/// Can signatures from Ed25519 keys alone move this account's balance?
fn exposed(a: &AccountEntry) -> bool {
    let signers = a.signers.iter().filter_map(|s| match s.key {
        SignerKey::Ed25519(_) => Some(s.weight),
        _ => None,
    });
    let weight: u32 = signers.sum::<u32>() + a.thresholds.0[0] as u32;
    weight >= (a.thresholds.0[2] as u32).max(1)
}

/// Not even all signers together can move this balance.
fn locked(a: &AccountEntry) -> bool {
    let weight: u32 = a.signers.iter().map(|s| s.weight).sum::<u32>() + a.thresholds.0[0] as u32;
    weight < (a.thresholds.0[2] as u32).max(1)
}

/// The ledger in which the account last sent a transaction, if that was after
/// Protocol 19 began recording it.
fn last_sent(a: &AccountEntry) -> Option<u32> {
    let AccountEntryExt::V1(v1) = &a.ext else {
        return None;
    };
    let AccountEntryExtensionV1Ext::V2(v2) = &v1.ext else {
        return None;
    };
    let AccountEntryExtensionV2Ext::V3(v3) = &v2.ext else {
        return None;
    };
    (v3.seq_ledger > 0).then_some(v3.seq_ledger)
}

#[derive(Default)]
struct Sum {
    accounts: u64,
    stroops: u128,
}
impl Sum {
    fn add(&mut self, balance: i64) {
        self.accounts += 1;
        self.stroops += balance as u128;
    }
    fn json(&self) -> Value {
        json!({ "accounts": self.accounts, "xlm": (self.stroops / STROOPS) as u64 })
    }
}

#[derive(Default)]
struct Index {
    seen: HashSet<[u8; 32]>,
    all: Sum,
    exposed: Sum,
    locked: Sum,
    /// Exposed, and no transaction sent since Protocol 19.
    silent: Sum,
    /// Exposed balances with their holders, for the concentration figures.
    balances: Vec<i64>,
}

impl Index {
    fn add(&mut self, id: [u8; 32], account: Option<(u32, AccountEntry)>) {
        if !self.seen.insert(id) {
            return;
        }
        let Some((_, a)) = account else { return };
        self.all.add(a.balance);
        if locked(&a) {
            self.locked.add(a.balance);
        }
        if exposed(&a) {
            self.exposed.add(a.balance);
            self.balances.push(a.balance);
            if last_sent(&a).is_none() {
                self.silent.add(a.balance);
            }
        }
    }

    fn report(mut self, ledger: u32, closed_at: &Value, server: &str) -> Value {
        self.balances.sort_unstable_by(|a, b| b.cmp(a));
        let top = |n: usize| {
            let mut s = Sum::default();
            self.balances.iter().take(n).for_each(|b| s.add(*b));
            s.json()
        };
        json!({
            "network": "public",
            "ledger": ledger,
            "closed_at": closed_at,
            "archive": ARCHIVE,
            "core": server,
            "all": self.all.json(),
            "locked_forever": self.locked.json(),
            "exposed": self.exposed.json(),
            "exposed_silent_since_protocol_19": self.silent.json(),
            "protocol_19_ledger": PROTOCOL_19,
            "exposed_top_100": top(100),
            "exposed_top_1000": top(1_000),
        })
    }
}
