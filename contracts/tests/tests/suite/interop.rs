//! `vectors/interop.json` is written by the TypeScript SDK. Every value in it
//! has to agree with RustCrypto and be accepted by the Soroban host.

use mldsa_verifier::{MlDsaVerifier, MlDsaVerifierClient, OZ_CONTEXT};
use quanta_account::{
    shared::{pop, wots, PqAlg, PqSig, WotsSig, AUTH_CONTEXT, POP_CONTEXT},
    QuantaSig, SessionSig,
};
use quanta_tests::*;
use serde_json::Value;
use soroban_sdk::{
    testutils::Ledger as _,
    xdr::{Limits, ReadXdr, ScVal},
    Address, Bytes, BytesN, Env, TryFromVal,
};

fn vectors() -> Value {
    serde_json::from_str(include_str!("../../../../vectors/interop.json")).unwrap()
}
fn bytes(v: &Value) -> Vec<u8> {
    hex::decode(v.as_str().unwrap()).unwrap()
}
fn arr<const N: usize>(v: &Value) -> [u8; N] {
    bytes(v).try_into().unwrap()
}

#[test]
fn ml_dsa_matches_noble_and_the_host() {
    let (env, v) = (Env::default(), vectors());
    env.ledger()
        .with_mut(|l| l.network_id = arr(&v["network_id"]));
    let account = Address::from_str(&env, v["account"].as_str().unwrap());
    for c in v["mldsa"].as_array().unwrap() {
        let alg = match c["alg"].as_u64().unwrap() {
            44 => PqAlg::MlDsa44,
            65 => PqAlg::MlDsa65,
            _ => PqAlg::MlDsa87,
        };
        let key = Pq::from_seed(arr(&c["seed"]), alg);
        assert_eq!(key.pk, bytes(&c["public_key"]));
        let payload = bytes(&c["payload"]);
        assert_eq!(key.raw_sign(&payload, AUTH_CONTEXT), bytes(&c["signature"]));
        let sig = |s: &Value| PqSig {
            pk: Bytes::from_slice(&env, &key.pk),
            sig: Bytes::from_slice(&env, &bytes(s)),
        };
        let msg = Bytes::from_slice(&env, &payload);
        alg.verify(&env, &sig(&c["signature"]), &msg, AUTH_CONTEXT);

        let hash = key.key_ref(&env).pk_hash;
        assert_eq!(
            to_vec(&pop::message(&env, &account, alg, &hash)),
            bytes(&c["pop_message"])
        );
        pop::verify(&env, &account, alg, &hash, &sig(&c["pop_signature"]));
        assert_eq!(
            key.raw_sign(&bytes(&c["pop_message"]), POP_CONTEXT),
            bytes(&c["pop_signature"])
        );
        assert_eq!(
            key.raw_sign(&payload, OZ_CONTEXT),
            bytes(&c["oz_signature"])
        );
        let both = [key.pk.clone(), bytes(&c["oz_signature"])].concat();
        let verifier = MlDsaVerifierClient::new(&env, &env.register(MlDsaVerifier, ()));
        assert!(verifier.verify(&msg, &hash, &Bytes::from_slice(&env, &both)));
    }
}

/// The P-256 points of the SDK: the real canary's target, which must be on the
/// curve, and the public demo key, whose signature the host must accept.
#[test]
fn p256_matches_the_sdk() {
    let (env, v) = (Env::default(), vectors());
    let point = bytes(&v["nums_p256"]["point"]);
    assert_eq!((point.len(), point[0]), (65, 4));
    p256::PublicKey::from_sec1_bytes(&point).unwrap();

    let message = Bytes::from_slice(&env, &[0x5a; 32]);
    env.crypto().secp256r1_verify(
        &BytesN::from_array(&env, &arr(&v["demo"]["p256_public_key"])),
        &env.crypto().sha256(&message),
        &BytesN::from_array(&env, &arr(&v["demo"]["p256_signature"])),
    );
}

#[test]
fn wots_matches_the_sdk() {
    let env = Env::default();
    for c in vectors()["wots"].as_array().unwrap() {
        let key = Wots::from_seed(&bytes(&c["seed"]));
        assert_eq!(key.root().to_vec(), bytes(&c["root"]));
        assert_eq!(key.raw_sign(&arr(&c["message"])), bytes(&c["chains"]));
        let root = wots::recover_root(
            &env,
            &arr(&c["message"]),
            &BytesN::from_array(&env, &arr(&c["root_id"])),
            &Bytes::from_slice(&env, &bytes(&c["chains"])),
        );
        assert_eq!(root.unwrap().to_array(), arr(&c["root"]));
    }
}

#[test]
fn signatures_encoded_by_the_sdk_decode_in_the_contract() {
    let (env, v) = (Env::default(), vectors());
    let b = |n: u8, len: usize| Bytes::from_slice(&env, &vec![n; len]);
    let s64 = |n: u8| BytesN::from_array(&env, &[n; 64]);
    let pq = || PqSig {
        pk: b(1, 5),
        sig: b(2, 6),
    };
    let expected = [
        ("Classical", QuantaSig::Classical(s64(3))),
        ("Pq", QuantaSig::Pq(pq())),
        ("Hybrid", QuantaSig::Hybrid(s64(3), pq())),
        (
            "SessionEd25519",
            QuantaSig::Session(7, SessionSig::Ed25519(s64(4))),
        ),
        (
            "SessionMlDsa",
            QuantaSig::Session(8, SessionSig::MlDsa(pq())),
        ),
        (
            "BreakGlass",
            QuantaSig::BreakGlass(WotsSig {
                root_id: BytesN::from_array(&env, &[5; 16]),
                chains: b(6, 2144),
            }),
        ),
    ];
    assert_eq!(expected.len(), v["scval"].as_object().unwrap().len());
    for (name, want) in expected {
        let raw = ScVal::from_xdr(bytes(&v["scval"][name]), Limits::none()).unwrap();
        assert_eq!(QuantaSig::try_from_val(&env, &raw).unwrap(), want, "{name}");
    }
}

/// The v2 envelope, the guardian commitment and the authority argument.
#[test]
fn rescue_messages_match_the_sdk() {
    use quanta_account_v2::{shared_v2::envelope, Approver, By, QuantaSigV2};
    let (env, v) = (Env::default(), vectors());
    let v = &v["rescue"];
    let scval = |v: &Value| ScVal::from_xdr(bytes(v), Limits::none()).unwrap();
    let key = Pq::from_seed([65; 32], PqAlg::MlDsa65);
    for c in v["envelopes"].as_array().unwrap() {
        let epoch = c["epoch"].as_u64().unwrap() as u32;
        let until: u64 = c["expires_at"].as_str().unwrap().parse().unwrap();
        let m = envelope::message(&env, &[0x5a; 32], epoch, until);
        assert_eq!(m.to_array().to_vec(), bytes(&c["message"]));
        let made = key.raw_sign(&m.to_array(), envelope::CONTEXT);
        assert_eq!(made, bytes(&c["signature"]));
        let s = QuantaSigV2::try_from_val(&env, &scval(&c["scval"])).unwrap();
        assert_eq!((s.epoch, s.expires_at), (epoch, until));
        assert!(matches!(s.inner, quanta_account_v2::QuantaSig::Hybrid(..)));
    }
    let mut approver = None;
    for g in v["guardians"].as_array().unwrap() {
        let guardian = Address::from_str(&env, g["guardian"].as_str().unwrap());
        let salt = BytesN::from_array(&env, &arr(&g["salt"]));
        let made = quanta_tests::v2::commitment(&env, &guardian, &salt);
        assert_eq!(made.to_array().to_vec(), bytes(&g["commitment"]));
        approver.get_or_insert(guardian);
    }
    let guardian = approver.unwrap();
    let salt = BytesN::from_array(&env, &[1; 32]);
    let list = soroban_sdk::vec![
        &env,
        Approver {
            guardian: guardian.clone(),
            salt
        }
    ];
    for (name, by) in [
        ("classical", By::Classical),
        ("owner", By::Owner),
        ("anyone", By::Anyone),
        ("helper", By::Helper(guardian)),
        ("guardians", By::Guardians(list)),
    ] {
        assert_eq!(By::try_from_val(&env, &scval(&v["by"][name])).unwrap(), by);
    }
}
