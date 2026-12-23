use crate::code;
use quanta_account::{
    shared::{wots, Phase, WotsSig},
    QuantaError, QuantaSig,
};
use quanta_tests::*;
use soroban_sdk::{vec, Bytes, IntoVal, Val, Vec};

fn args(w: &World, new: &Pq, next: &Wots) -> Vec<Val> {
    (
        new.key_ref(&w.env),
        next.root_n(&w.env),
        new.pop(&w.env, &w.acct),
    )
        .into_val(&w.env)
}

fn rotate(w: &World, by: &Wots, new: &Pq, next: &Wots) -> CallResult {
    w.admin(By::B(by), "breakglass_rotate", args(w, new, next))
}

#[test]
fn rotate_installs_key_and_sheet_once() {
    for w in [World::armed(), World::hybrid(), World::post_quantum()] {
        let (new, next) = (Pq::new(3), Wots::new(6));
        rotate(&w, &w.sheet, &new, &next).unwrap();
        // The used sheet is worthless now.
        assert!(rotate(&w, &w.sheet, &Pq::new(4), &Wots::new(7)).is_err());
        assert!(w.spend(w.p(), 1).is_err());
        if w.client().phase() == Phase::PostQuantum {
            w.spend(By::P(&new), 1).unwrap();
        } else {
            w.spend(By::Cp(&w.ed, &new), 1).unwrap();
        }
        rotate(&w, &next, &Pq::new(4), &Wots::new(8)).unwrap();
    }
}

#[test]
fn a_sheet_can_never_be_installed_twice() {
    let w = World::armed();
    // Rotating to the same sheet, or back to an earlier one.
    assert_eq!(
        rotate(&w, &w.sheet, &Pq::new(3), &w.sheet).unwrap_err(),
        code(QuantaError::BreakGlassReused)
    );
    let next = Wots::new(6);
    rotate(&w, &w.sheet, &Pq::new(3), &next).unwrap();
    assert_eq!(
        rotate(&w, &next, &Pq::new(4), &w.sheet).unwrap_err(),
        code(QuantaError::BreakGlassReused)
    );
}

#[test]
fn the_owner_can_replace_a_sheet() {
    let w = World::armed();
    let next = Wots::new(6);
    let set =
        |by: By, s: &Wots| w.admin(by, "set_breakglass", (s.root_n(&w.env),).into_val(&w.env));
    assert!(set(w.c(), &next).is_err());
    set(w.cp(), &next).unwrap();
    // The lost sheet is worthless, also when somebody tries to bring it back.
    assert!(rotate(&w, &w.sheet, &Pq::new(3), &Wots::new(7)).is_err());
    assert_eq!(
        set(w.cp(), &w.sheet).unwrap_err(),
        code(QuantaError::BreakGlassReused)
    );
    rotate(&w, &next, &Pq::new(3), &Wots::new(7)).unwrap();
}

#[test]
fn rotate_cancels_a_hostile_recovery() {
    let w = World::armed();
    w.recover(&[0, 1], &Pq::new(9), None).unwrap();
    rotate(&w, &w.sheet, &Pq::new(3), &Wots::new(6)).unwrap();
    assert_eq!(w.client().recovery(), None);
}

#[test]
fn works_under_lockdown() {
    let w = World::armed();
    w.trip_canary();
    let new = Pq::new(3);
    rotate(&w, &w.sheet, &new, &Wots::new(6)).unwrap();
    w.spend(By::P(&new), 50_000).unwrap();
}

#[test]
fn scope_is_exactly_one_rotate_call() {
    let w = World::armed();
    let env = &w.env;
    let rot = w.ctx(&w.acct, "breakglass_rotate", vec![env]);
    let spend = w.ctx(
        &w.token,
        "transfer",
        (w.acct.clone(), w.sink.clone(), 1i128).into_val(env),
    );
    let other = w.ctx(&w.acct, "set_sunset", vec![env]);
    let imposter = w.ctx(&w.token, "breakglass_rotate", vec![env]);
    let scope = code(QuantaError::BreakGlassScope).unwrap();
    for ctxs in [
        vec![env],
        vec![env, spend.clone()],
        vec![env, other],
        vec![env, imposter],
        vec![env, spend.clone(), rot.clone()],
        vec![env, rot.clone(), spend],
        vec![env, rot.clone(), rot.clone()],
    ] {
        assert_eq!(w.check(By::B(&w.sheet), &ctxs), Err(scope));
    }
    assert_eq!(w.check(By::B(&w.sheet), &vec![env, rot]), Ok(()));
}

fn verify(w: &World, msg: &[u8; 32], id: &[u8; 16], chains: std::vec::Vec<u8>) -> bool {
    let sig = QuantaSig::BreakGlass(WotsSig {
        root_id: soroban_sdk::BytesN::from_array(&w.env, id),
        chains: Bytes::from_slice(&w.env, &chains),
    });
    let ctxs = vec![&w.env, w.ctx(&w.acct, "breakglass_rotate", vec![&w.env])];
    match w.check_raw(msg, sig.into_val(&w.env), &ctxs) {
        Ok(()) => true,
        Err(e) => {
            assert_eq!(e, code(QuantaError::BreakGlassInvalid).unwrap());
            false
        }
    }
}

#[test]
fn extreme_messages_verify() {
    let w = World::armed();
    for msg in [[0x00; 32], [0xff; 32], [0x0f; 32]] {
        assert!(verify(&w, &msg, &w.sheet.id, w.sheet.raw_sign(&msg)));
    }
}

#[test]
fn any_tampering_is_rejected() {
    let w = World::armed();
    let msg = [0x5a; 32];
    let good = w.sheet.raw_sign(&msg);
    assert!(verify(&w, &msg, &w.sheet.id, good.clone()));
    for i in 0..wots::CHAINS {
        let mut bad = good.clone();
        bad[i * 32 + i % 32] ^= 1;
        assert!(!verify(&w, &msg, &w.sheet.id, bad), "chain {i}");
    }
    let mut id = w.sheet.id;
    id[0] ^= 1;
    assert!(!verify(&w, &msg, &id, good.clone()));
    assert!(!verify(&w, &[0x5b; 32], &w.sheet.id, good.clone()));
    assert!(!verify(
        &w,
        &msg,
        &w.sheet.id,
        good[..good.len() - 32].to_vec()
    ));
    assert!(!verify(&w, &msg, &w.sheet.id, std::vec::Vec::new()));
}

/// The classic Winternitz forgery: from a signature with digit `d`, anyone can
/// compute the element for `d + 1` by hashing. The checksum digits then have to
/// go *down*, which would need a preimage.
#[test]
fn checksum_stops_the_chain_advance_forgery() {
    let w = World::armed();
    let msg = [0x55; 32];
    let sig = w.sheet.raw_sign(&msg);
    let mut target = msg;
    target[0] = 0x65; // first digit 5 -> 6
    let mut forged = sig.clone();
    let step = sha256(&[b"QSW", &w.sheet.id, &[0, 5], &sig[..32]]);
    forged[..32].copy_from_slice(&step);
    // Every message chain is now right for `target`; only the checksum isn't.
    let honest = w.sheet.raw_sign(&target);
    assert_eq!(forged[..64 * 32], honest[..64 * 32]);
    assert_ne!(forged[64 * 32..], honest[64 * 32..]);
    assert!(!verify(&w, &target, &w.sheet.id, forged));
}
