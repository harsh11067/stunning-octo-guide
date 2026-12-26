//! The verifier's own key, the check of the owner's signature with a second
//! implementation, and the co-signature.

use crate::{
    chain::Account,
    text::sha256,
    theirs,
    value::{Entry, Val},
};
use ml_dsa::{ExpandedSigningKey, MlDsa44, MlDsa65, MlDsa87, VerifyingKey};
use stellar_xdr as x;
use x::WriteXdr;

type R<T> = Result<T, String>;

/// Both must equal the account's constants.
const OWNER_CONTEXT: &[u8] = b"quantaswitch-v2";
const CONTEXT: &[u8] = b"quantaswitch-witness-v3";

pub struct Key(ExpandedSigningKey<MlDsa65>);

impl Key {
    pub fn from_seed(seed: [u8; 32]) -> Self {
        Key(ExpandedSigningKey::from_seed(&seed.into()))
    }
    pub fn public(&self) -> Vec<u8> {
        self.0.verifying_key().encode().to_vec()
    }
    /// What the account stores.
    pub fn hash(&self) -> [u8; 32] {
        sha256(&[&self.public()])
    }
    fn sign(&self, msg: &[u8]) -> R<Vec<u8>> {
        let s = self.0.sign_deterministic(msg, CONTEXT);
        Ok(s.map_err(|e| e.to_string())?.encode().to_vec())
    }
}

/// The owner's signature, unpacked.
pub struct Envelope<'a> {
    pub epoch: u32,
    pub expires_at: u64,
    pub inner: &'a Val,
    /// `sha256("QS2" ‖ payload ‖ be32(epoch) ‖ be64(expires_at))`
    pub digest: [u8; 32],
}

pub fn envelope(e: &Entry) -> R<Envelope<'_>> {
    let s = &e.signature;
    let (Some(epoch), Some(expires_at), Some(inner)) = (
        s.get("epoch").and_then(|v| v.u32()),
        s.get("expires_at").and_then(|v| v.u64()),
        s.get("inner"),
    ) else {
        return Err("the owner has to sign first. There is no signature in here".into());
    };
    let digest = sha256(&[
        b"QS2",
        &e.payload,
        &epoch.to_be_bytes(),
        &expires_at.to_be_bytes(),
    ]);
    Ok(Envelope {
        epoch,
        expires_at,
        inner,
        digest,
    })
}

fn ml_dsa(pk: &[u8], msg: &[u8], ctx: &[u8], sig: &[u8]) -> bool {
    macro_rules! check {
        ($p:ty) => {{
            let k = pk.try_into().ok().map(|k| VerifyingKey::<$p>::decode(&k));
            let s = ml_dsa::Signature::<$p>::try_from(sig).ok();
            matches!((k, s), (Some(k), Some(s)) if k.verify_with_context(msg, ctx, &s))
        }};
    }
    match pk.len() {
        1312 => check!(MlDsa44),
        1952 => check!(MlDsa65),
        2592 => check!(MlDsa87),
        _ => false,
    }
}

/// Who signed, checked with code that shares nothing with the network's or the
/// app's. A mistake in one of them would show here.
pub fn owner_signed(env: &Envelope, a: &Account) -> R<&'static str> {
    let bad = || "the owner's signature is not valid".to_string();
    let (tag, rest) = env.inner.variant().ok_or_else(bad)?;
    let pq = |v: &Val| -> R<()> {
        let (Some(pk), Some(sig)) = (
            v.get("pk").and_then(|v| v.bytes()),
            v.get("sig").and_then(|v| v.bytes()),
        ) else {
            return Err(bad());
        };
        if sha256(&[pk]).as_slice() != a.owner {
            return Err("this was signed with a key that isn't the owner's".into());
        }
        ml_dsa(pk, &env.digest, OWNER_CONTEXT, sig)
            .then_some(())
            .ok_or_else(bad)
    };
    match (tag, rest) {
        ("Pq", [s]) => pq(s).map(|_| "the owner's ML-DSA key"),
        ("Hybrid", [_, s]) => pq(s).map(|_| "both of the owner's keys"),
        ("Classical", [_]) => Ok("the Ed25519 key (not checked here)"),
        ("Session", _) => Ok("a session key (not checked here)"),
        ("Witnessed", _) => Err("this is co-signed already".into()),
        _ => Err("this kind of signature needs no second word".into()),
    }
}

/// Puts the co-signature around the owner's. Everything else stays as it was.
pub fn co_sign(raw: &[u8], env: &Envelope, key: &Key, flags: u32) -> R<Vec<u8>> {
    let msg = sha256(&[b"QS3W", &env.digest, &flags.to_be_bytes()]);
    let sig = key.sign(&msg)?;
    let mut e = theirs::parse(raw)?;
    let (x::SorobanCredentials::Address(c) | x::SorobanCredentials::AddressV2(c)) =
        &mut e.credentials
    else {
        return Err("unreachable".into());
    };
    let x::ScVal::Map(Some(old)) = &c.signature else {
        return Err("unreachable".into());
    };
    let symbol = |s: &str| x::ScVal::Symbol(x::ScSymbol(s.try_into().unwrap()));
    let bytes = |b: Vec<u8>| x::ScVal::Bytes(x::ScBytes(b.try_into().unwrap()));
    let list = |v: Vec<x::ScVal>| x::ScVal::Vec(Some(x::ScVec(v.try_into().unwrap())));
    let map = |v: Vec<(&str, x::ScVal)>| {
        let v: Vec<_> = v
            .into_iter()
            .map(|(k, val)| x::ScMapEntry {
                key: symbol(k),
                val,
            })
            .collect();
        x::ScVal::Map(Some(x::ScMap(v.try_into().unwrap())))
    };
    let field = |k: &str| {
        let e = old.0.iter().find(|e| e.key == symbol(k));
        e.map(|e| e.val.clone()).ok_or("a field is missing")
    };
    let sig = map(vec![("pk", bytes(key.public())), ("sig", bytes(sig))]);
    let seen = map(vec![("flags", x::ScVal::U32(flags)), ("sig", sig)]);
    let inner = list(vec![symbol("Witnessed"), list(vec![field("inner")?]), seen]);
    c.signature = map(vec![
        ("epoch", field("epoch")?),
        ("expires_at", field("expires_at")?),
        ("inner", inner),
    ]);
    e.to_xdr(x::Limits::none()).map_err(|e| e.to_string())
}
