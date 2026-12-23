use quanta_tests::*;
use quantum_canary::{
    CanaryError, CanaryStatus, QuantumCanary, QuantumCanaryArgs, QuantumCanaryClient,
};
use soroban_sdk::{
    testutils::Address as _,
    token::{StellarAssetClient, TokenClient},
    Address, Bytes, BytesN, String,
};

fn fund(w: &World, amount: i128) -> Address {
    let from = Address::generate(&w.env);
    w.env.mock_all_auths();
    StellarAssetClient::new(&w.env, &w.token).mint(&from, &amount);
    w.canary().fund(&from, &amount);
    from
}

fn signed(w: &World, claimant: &Address) -> BytesN<64> {
    let msg = to_vec(&w.canary().message_for(claimant));
    w.canary_key.sign(&w.env, &msg)
}

#[test]
fn valid_signature_pays_the_claimant_and_trips_forever() {
    let w = World::new();
    fund(&w, 700);
    fund(&w, 300);
    assert_eq!(w.canary().info().bounty, 1_000);
    let claimant = Address::generate(&w.env);
    let sig = signed(&w, &claimant);
    w.env.set_auths(&[]); // the signature is the only authorization
    w.canary().trip(&claimant, &sig);
    assert_eq!(TokenClient::new(&w.env, &w.token).balance(&claimant), 1_000);
    assert_eq!(
        w.canary().status(),
        CanaryStatus::Tripped(w.now(), claimant.clone())
    );
    let again = w.canary().try_trip(&claimant, &sig);
    assert_eq!(again, Err(Ok(CanaryError::AlreadyTripped)));
    w.env.mock_all_auths();
    let late = w.canary().try_fund(&claimant, &1);
    assert_eq!(late, Err(Ok(CanaryError::AlreadyTripped)));
}

#[test]
fn garbage_signature_does_nothing() {
    let w = World::new();
    let claimant = Address::generate(&w.env);
    for s in [[0u8; 64], [1; 64], [0xff; 64]] {
        let sig = BytesN::from_array(&w.env, &s);
        assert!(w.canary().try_trip(&claimant, &sig).is_err());
    }
    assert!(!w.canary().is_tripped());
}

#[test]
fn copied_signature_is_useless_to_a_front_runner() {
    let w = World::new();
    fund(&w, 500);
    let (honest, thief) = (Address::generate(&w.env), Address::generate(&w.env));
    let sig = signed(&w, &honest);
    assert!(w.canary().try_trip(&thief, &sig).is_err());
    w.canary().trip(&honest, &sig);
    assert_eq!(TokenClient::new(&w.env, &w.token).balance(&honest), 500);
}

#[test]
fn signature_is_bound_to_one_canary_and_one_network() {
    use soroban_sdk::testutils::Ledger as _;
    let w = World::new();
    let claimant = Address::generate(&w.env);
    let sig = signed(&w, &claimant);
    let twin = register_canary(&w.env, &w.canary_key, &w.token);
    let twin = QuantumCanaryClient::new(&w.env, &twin);
    assert!(twin.try_trip(&claimant, &sig).is_err());
    w.env.ledger().with_mut(|l| l.network_id = [8; 32]);
    assert!(w.canary().try_trip(&claimant, &sig).is_err());
}

#[test]
fn zero_and_negative_funding_is_rejected() {
    let w = World::new();
    w.env.mock_all_auths();
    for n in [0, -1] {
        let r = w.canary().try_fund(&w.sink, &n);
        assert_eq!(r, Err(Ok(CanaryError::InvalidAmount)));
    }
}

/// The warning must land even if the payout can't.
#[test]
fn trip_survives_a_failing_payout() {
    let w = World::new();
    let not_a_token = register_canary(&w.env, &w.canary_key, &w.token);
    let c = w.env.register(
        QuantumCanary,
        QuantumCanaryArgs::__constructor(
            &w.canary_key.pk(&w.env),
            &String::from_str(&w.env, "SIMULATION"),
            &Bytes::new(&w.env),
            &not_a_token,
        ),
    );
    let c = QuantumCanaryClient::new(&w.env, &c);
    assert_eq!(c.try_claim(), Err(Ok(CanaryError::NotTripped)));
    let claimant = Address::generate(&w.env);
    let msg = to_vec(&c.message_for(&claimant));
    c.trip(&claimant, &w.canary_key.sign(&w.env, &msg));
    assert!(c.is_tripped());
    assert_eq!(c.claim(), 0);
}

/// `npm run verify:nums` derives this point; here the host must accept it as a
/// public key (reject the *signature*, not the encoding) and never verify junk.
#[test]
fn nums_key_is_a_usable_target() {
    let hex = "ea454404ad30b35e98118bb7ab02a12e6442255fd0dcf4714486921f10bcc854";
    let mut pk = [0u8; 32];
    hex::decode_to_slice(hex, &mut pk).unwrap();
    let point = ed25519_dalek::VerifyingKey::from_bytes(&pk).unwrap();
    assert!(!point.is_weak());
    assert!(point.to_edwards().is_torsion_free());
}

#[test]
fn an_empty_canary_trips_without_a_payout_event() {
    use soroban_sdk::testutils::Events as _;
    let w = World::new();
    let claimant = Address::generate(&w.env);
    let sig = signed(&w, &claimant);
    w.canary().trip(&claimant, &sig);
    let events = w.env.events().all().filter_by_contract(&w.canary);
    assert_eq!(events.events().len(), 1);
    assert_eq!(w.canary().claim(), 0);
}

#[test]
fn funding_keeps_the_canary_alive() {
    use soroban_sdk::testutils::storage::Instance as _;
    const DAY: u32 = 17_280;
    let w = World::new();
    let ttl = || {
        w.env
            .as_contract(&w.canary, || w.env.storage().instance().get_ttl())
    };
    assert_eq!(ttl(), 120 * DAY);
    w.advance(90 * DAY); // exactly 30 days left: the threshold
    fund(&w, 1);
    assert_eq!(ttl(), 120 * DAY);
}
