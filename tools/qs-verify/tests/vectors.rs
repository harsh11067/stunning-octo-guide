//! `vectors/witness.json` comes from the TypeScript SDK, which shares no code
//! with this program. The contract's tests read the same file.

use qs_verify::{
    chain::{unbase64, Account, Chain, Source, Token},
    decode,
    meaning::{addresses, explain, flag, Facts, Report},
    ours,
    sign::{co_sign, envelope, owner_signed, Key},
    text::{hex, lookalike, sha256, unhex, unstrkey},
    theirs,
    value::{Address, Entry, Val},
};
use serde_json::Value;
use std::{cell::RefCell, collections::BTreeMap};

fn vectors() -> Value {
    serde_json::from_str(include_str!("../../../vectors/witness.json")).unwrap()
}
fn network(v: &Value) -> [u8; 32] {
    sha256(&[v["network"].as_str().unwrap().as_bytes()])
}
fn raw(v: &Value) -> Vec<u8> {
    unbase64(v.as_str().unwrap()).unwrap()
}
fn address(v: &Value) -> Address {
    match unstrkey(v.as_str().unwrap()).unwrap() {
        (48, k) => Address::Account(k),
        (16, k) => Address::Contract(k),
        _ => unreachable!(),
    }
}
fn key(v: &Value) -> Key {
    Key::from_seed(unhex(v.as_str().unwrap()).unwrap().try_into().unwrap())
}

fn account(v: &Value) -> Account {
    let sym = |s: &str| Val::Symbol(s.into());
    let a = &v["addresses"];
    let item = Val::Map(vec![
        (sym("id"), Val::U64(4)),
        (sym("token"), Val::Address(address(&a["token"]))),
        (sym("to"), Val::Address(address(&a["stranger"]))),
        (sym("amount"), Val::I128(40_000_000)),
        (sym("kind"), Val::Vec(vec![sym("Transfer")])),
    ]);
    Account {
        owner: key(&v["owner_seed"]).hash().to_vec(),
        haven: Some(address(&a["haven"])),
        witness: Some((key(&v["verifier_seed"]).hash().to_vec(), 63)),
        known_only: true,
        queue: vec![item],
        ..Account::default()
    }
}

fn read(v: &Value, e: &Entry, account: &Account) -> Report {
    let a = &v["addresses"];
    let friend = address(&a["friend"]);
    let xlm = Token {
        name: "XLM".into(),
        decimals: 7,
    };
    explain(
        e,
        &Facts {
            account,
            paid: &|a| *a == friend,
            tokens: &BTreeMap::from([(address(&a["token"]), xlm)]),
            book: &[],
        },
    )
}

#[test]
fn every_request_is_read_as_the_sdk_meant_it() {
    let v = vectors();
    let me = account(&v);
    for r in v["requests"].as_array().unwrap() {
        let name = r["name"].as_str().unwrap();
        let e = decode(&raw(&r["signed"]), &network(&v)).unwrap_or_else(|e| panic!("{name}: {e}"));
        assert_eq!(hex(&e.payload), r["payload"].as_str().unwrap(), "{name}");
        assert_eq!(e.account, address(&v["account"]), "{name}");
        let report = read(&v, &e, &me);
        let text = [report.lines.join("\n"), report.warnings.join("\n")].join("\n");
        assert_eq!(report.flags as u64, r["flags"].as_u64().unwrap(), "{name}");
        for s in r["says"].as_array().unwrap() {
            let s = s.as_str().unwrap();
            assert!(text.contains(s), "{name} doesn't say {s:?}:\n{text}");
        }
        // Whatever is dangerous has something to compare.
        let harmless = report.flags & !flag::LARGE == 0;
        assert_eq!(harmless, report.check.is_empty(), "{name}:\n{text}");
    }
}

#[test]
fn the_co_signature_is_what_the_sdk_would_have_made() {
    let v = vectors();
    let (me, k) = (account(&v), key(&v["verifier_seed"]));
    for r in v["requests"].as_array().unwrap() {
        let signed = raw(&r["signed"]);
        let e = decode(&signed, &network(&v)).unwrap();
        let env = envelope(&e).unwrap();
        assert_eq!(env.epoch as u64, v["epoch"].as_u64().unwrap());
        assert_eq!(owner_signed(&env, &me), Ok("the owner's ML-DSA key"));
        let flags = read(&v, &e, &me).flags;
        let out = co_sign(&signed, &env, &k, flags).unwrap();
        assert_eq!(hex(&sha256(&[&out])), r["witnessed"].as_str().unwrap());
        // Nothing but the signature has changed.
        let after = decode(&out, &network(&v)).unwrap();
        assert_eq!((after.payload, &after.root), (e.payload, &e.root));
        assert!(owner_signed(&envelope(&after).unwrap(), &me).is_err());
    }
}

#[test]
fn a_signature_of_somebody_else_is_noticed() {
    let v = vectors();
    let signed = raw(&v["requests"][0]["signed"]);
    let e = decode(&signed, &network(&v)).unwrap();
    let env = envelope(&e).unwrap();
    let mut other = account(&v);
    other.owner = vec![1; 32];
    assert!(owner_signed(&env, &other)
        .unwrap_err()
        .contains("isn't the owner's"));
    // The same request for another network has another payload.
    let e = decode(&signed, &[7; 32]).unwrap();
    let err = owner_signed(&envelope(&e).unwrap(), &account(&v)).unwrap_err();
    assert!(err.contains("not valid"));
}

/// Every single bit of a request, flipped. Either nothing can be read any more,
/// or both decoders still agree, and then the payload is another one or only
/// the signature has changed.
#[test]
fn no_flipped_bit_goes_unnoticed() {
    let v = vectors();
    let (net, me) = (network(&v), account(&v));
    let mut read_again = 0;
    for r in v["requests"].as_array().unwrap() {
        let good = raw(&r["signed"]);
        let before = decode(&good, &net).unwrap();
        // The 5 kB signature in the middle is checked by its own test.
        let places = (0..good.len()).filter(|i| *i < 120 || *i > good.len() - 700);
        for i in places {
            for bit in 0..8 {
                let mut bad = good.clone();
                bad[i] ^= 1 << bit;
                let (a, b) = (ours::entry(&bad, &net), theirs::entry(&bad, &net));
                match (a, b) {
                    (Ok(a), Ok(b)) => {
                        read_again += 1;
                        assert_eq!(a, b, "{} byte {i} bit {bit}", r["name"]);
                        let same = a.payload == before.payload;
                        // Slow, so only now and then. The hash says it all.
                        if !same && read_again % 200 == 0 {
                            let ok = envelope(&a).and_then(|e| owner_signed(&e, &me));
                            assert!(ok.is_err(), "{} byte {i} bit {bit}", r["name"]);
                        }
                        assert_eq!(
                            same,
                            a.root == before.root
                                && a.nonce == before.nonce
                                && a.account == before.account
                                && a.until_ledger == before.until_ledger
                                && a.v2 == before.v2
                        );
                    }
                    (Err(_), Err(_)) => {}
                    // One reads it and the other doesn't: `decode` refuses.
                    _ => assert!(decode(&bad, &net).is_err()),
                }
            }
        }
        for n in 0..good.len().min(200) {
            assert!(decode(&good[..n], &net).is_err());
        }
        assert!(decode(&[good, vec![0; 4]].concat(), &net).is_err());
    }
    assert!(read_again > 10_000, "{read_again}");
}

#[test]
fn messages_and_lookalikes_match_the_sdk() {
    let v = vectors();
    for m in v["messages"].as_array().unwrap() {
        let digest = unhex(m["digest"].as_str().unwrap()).unwrap();
        let flags = m["flags"].as_u64().unwrap() as u32;
        let ours = sha256(&[b"QS3W", &digest, &flags.to_be_bytes()]);
        assert_eq!(hex(&ours), m["message"].as_str().unwrap());
    }
    for l in v["looks"].as_array().unwrap() {
        let [a, b] = ["a", "b"].map(|k| l[k].as_str().unwrap());
        assert_eq!(lookalike(a, b), l["alike"].as_bool().unwrap(), "{a} {b}");
        assert_eq!(lookalike(b, a), lookalike(a, b));
        assert!(!lookalike(a, a));
    }
}

#[test]
fn a_poisoned_address_gets_a_warning() {
    let v = vectors();
    let mut me = account(&v);
    let e = decode(&raw(&v["requests"][1]["signed"]), &network(&v)).unwrap();
    assert!(read(&v, &e, &me).warnings.is_empty());
    // Somebody ground a key until both ends match. Four characters at each end
    // are 35 bits or so; here a known address is made to fit instead.
    let Address::Account(mut k) = address(&v["addresses"]["stranger"]) else {
        unreachable!()
    };
    let real = Address::Account(k).to_string();
    k[16] ^= 1;
    for n in 0..=u32::MAX {
        k[8..12].copy_from_slice(&n.to_be_bytes());
        if lookalike(&Address::Account(k).to_string(), &real) {
            break;
        }
    }
    me.trusted = vec![Address::Account(k)];
    let report = read(&v, &e, &me);
    assert!(report.warnings[0].contains("made to look like"));
}

// ---- operators --------------------------------------------------------------

struct Fake {
    name: &'static str,
    answers: RefCell<Vec<Option<Vec<u8>>>>,
}
impl Source for Fake {
    fn name(&self) -> &str {
        self.name
    }
    fn entries(&self, keys: &[Vec<u8>]) -> Result<Vec<Option<Vec<u8>>>, String> {
        let mut a = self.answers.borrow_mut();
        let one = if a.len() > 1 {
            a.remove(0)
        } else {
            a[0].clone()
        };
        Ok(keys.iter().map(|_| one.clone()).collect())
    }
}
fn fake(name: &'static str, answers: Vec<Option<Vec<u8>>>) -> Box<dyn Source> {
    Box::new(Fake {
        name,
        answers: RefCell::new(answers),
    })
}

#[test]
fn two_operators_have_to_agree() {
    let me = Address::Contract([9; 32]);
    let who = [Address::Account([1; 32])];
    let some = || Some(unhex("0000000000000000").unwrap());
    // One that lies about whom the account has paid before.
    let c = Chain::new(
        vec![
            fake("https://a/", vec![None]),
            fake("https://b/", vec![some()]),
        ],
        false,
    );
    let err = c.unwrap().paid(&me, &who).unwrap_err();
    assert!(err.contains("different stories"), "{err}");
    // One that is a ledger behind catches up.
    let c = Chain::new(
        vec![
            fake("https://a/", vec![None]),
            fake("https://b/", vec![some(), None]),
        ],
        false,
    );
    assert_eq!(c.unwrap().paid(&me, &who), Ok(vec![false]));
    // The same one twice is one, and one isn't enough unless asked for.
    let twice = vec![
        fake("https://a/x", vec![None]),
        fake("https://a/y", vec![None]),
    ];
    assert!(Chain::new(twice, true).is_err());
    assert!(Chain::new(vec![fake("https://a/", vec![None])], false).is_err());
    assert!(Chain::new(vec![fake("https://a/", vec![None])], true).is_ok());
}

#[test]
fn addresses_below_the_surface_are_looked_up() {
    let v = vectors();
    let r = v["requests"].as_array().unwrap();
    let find = |n: &str| r.iter().find(|r| r["name"] == n).unwrap();
    let swap = decode(&raw(&find("swap")["signed"]), &network(&v)).unwrap();
    assert!(addresses(&swap).contains(&address(&v["addresses"]["unknownToken"])));
    let deposit = decode(
        &raw(&find("queue an exchange deposit")["signed"]),
        &network(&v),
    )
    .unwrap();
    let all: Vec<String> = addresses(&deposit).iter().map(|a| a.to_string()).collect();
    assert!(all.contains(&v["addresses"]["muxed"].as_str().unwrap().to_string()));
}
