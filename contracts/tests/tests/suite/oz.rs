//! The adapters against a real OpenZeppelin smart account and Ed25519 verifier.
//! Their wasm comes from `contracts/tests/oz`, which adds nothing to
//! OpenZeppelin's code.

use canary_policy::{
    CanaryPolicy, CanaryPolicyClient, CanaryPolicyError, CanaryPolicyParams, ContextRule,
    ContextRuleType, Signer,
};
use mldsa_verifier::{MlDsaVerifier, MlDsaVerifierClient, VerifierError, OZ_CONTEXT};
use quanta_account::shared::{PqAlg, AUTH_CONTEXT};
use quanta_tests::*;
use soroban_sdk::{
    contract, contractimpl, contracttype,
    testutils::{storage::Persistent as _, Address as _},
    token::{StellarAssetClient, TokenClient},
    vec,
    xdr::ToXdr,
    Address, Bytes, BytesN, Env, IntoVal, Map, String, Symbol, Val, Vec,
};

const OZ_ACCOUNT: &[u8] = include_bytes!("../../fixtures/oz_account.wasm");
const OZ_ED25519: &[u8] = include_bytes!("../../fixtures/oz_ed25519_verifier.wasm");

/// A canary that stops answering.
#[contract]
struct Mute;
#[contractimpl]
impl Mute {
    pub fn is_tripped(env: Env) -> bool {
        assert!(!env.storage().instance().has(&0));
        false
    }
    pub fn mute(env: Env) {
        env.storage().instance().set(&0, &0);
    }
}

// These two mirror `stellar_accounts::smart_account`.
#[contracttype]
struct AuthPayload {
    context_rule_ids: Vec<u32>,
    signers: Map<Signer, Bytes>,
}
#[contracttype]
struct AuthDigestPreimage {
    account: Address,
    context_rule_ids: Vec<u32>,
    signature_payload: BytesN<32>,
}

struct Oz {
    w: World,
    acct: Address,
    policy: Address,
    ed: Signer,
    pq: Signer,
}

fn key_hash(env: &Env, k: &Pq) -> Bytes {
    k.key_ref(env).pk_hash.into()
}
fn blob(env: &Env, k: &Pq, msg: &[u8], ctx: &[u8]) -> Bytes {
    Bytes::from_slice(env, &[k.pk.clone(), k.raw_sign(msg, ctx)].concat())
}

impl Oz {
    fn new(threshold: u32) -> Self {
        let w = World::new();
        let env = &w.env;
        let verifier = env.register(MlDsaVerifier, ());
        let ed = Signer::External(env.register(OZ_ED25519, ()), w.ed.pk(env).into());
        let pq = Signer::External(verifier.clone(), key_hash(env, &w.pq));
        let policy = env.register(CanaryPolicy, ());
        let params = CanaryPolicyParams {
            canaries: vec![env, w.canary.clone()],
            pq_verifiers: vec![env, verifier],
            threshold,
            pq_threshold: 1,
        };
        let mut policies = Map::<Address, Val>::new(env);
        policies.set(policy.clone(), params.into_val(env));
        let signers = vec![env, ed.clone(), pq.clone()];
        let acct = env.register(OZ_ACCOUNT, (signers, policies));
        env.mock_all_auths();
        StellarAssetClient::new(env, &w.token).mint(&acct, &1_000);
        env.set_auths(&[]);
        Oz {
            w,
            acct,
            policy,
            ed,
            pq,
        }
    }

    /// Spends 1 from the account. `ctx` is the context ML-DSA signs with.
    fn spend_ctx(&self, signers: &[&Signer], ctx: &[u8]) -> CallResult {
        let env = &self.w.env;
        let args: Vec<Val> = (self.acct.clone(), self.w.sink.clone(), 1i128).into_val(env);
        let e = self
            .w
            .entry_with(&self.acct, &self.w.token, "transfer", &args, |payload| {
                let rules = vec![env, 0u32];
                let digest = AuthDigestPreimage {
                    account: self.acct.clone(),
                    context_rule_ids: rules.clone(),
                    signature_payload: BytesN::from_array(env, payload),
                };
                let digest = sha256(&[&to_vec(&digest.to_xdr(env))]);
                let mut sigs = Map::new(env);
                for s in signers {
                    let sig = if **s == self.ed {
                        self.w.ed.sign(env, &digest).into()
                    } else {
                        blob(env, &self.w.pq, &digest, ctx)
                    };
                    sigs.set((*s).clone(), sig);
                }
                AuthPayload {
                    context_rule_ids: rules,
                    signers: sigs,
                }
                .into_val(env)
            });
        self.w.submit(&[e], &self.w.token, "transfer", args)
    }
    fn spend(&self, signers: &[&Signer]) -> CallResult {
        self.spend_ctx(signers, OZ_CONTEXT)
    }
}

#[test]
fn an_openzeppelin_account_gets_canary_protection() {
    let oz = Oz::new(1);
    assert!(oz.spend(&[&oz.ed]).is_ok());
    assert!(oz.spend(&[&oz.pq]).is_ok());
    assert!(oz.spend(&[]).is_err());

    oz.w.trip_canary();
    assert!(oz.spend(&[&oz.ed]).is_err());
    assert!(oz.spend(&[&oz.pq]).is_ok());
    assert!(oz.spend(&[&oz.ed, &oz.pq]).is_ok());
    let token = TokenClient::new(&oz.w.env, &oz.w.token);
    assert_eq!(token.balance(&oz.w.sink), 4);
}

#[test]
fn two_of_two_needs_both_until_the_trip() {
    let oz = Oz::new(2);
    assert!(oz.spend(&[&oz.ed]).is_err());
    assert!(oz.spend(&[&oz.pq]).is_err());
    assert!(oz.spend(&[&oz.ed, &oz.pq]).is_ok());
    oz.w.trip_canary();
    assert!(oz.spend(&[&oz.pq]).is_ok());
}

#[test]
fn a_quanta_account_signature_is_worthless_to_the_verifier() {
    let oz = Oz::new(1);
    assert!(oz.spend_ctx(&[&oz.pq], AUTH_CONTEXT).is_err());
}

#[test]
fn the_verifier_takes_every_parameter_set_and_nothing_malformed() {
    let env = Env::default();
    let v = MlDsaVerifierClient::new(&env, &env.register(MlDsaVerifier, ()));
    let digest = [9u8; 32];
    let hash = Bytes::from_array(&env, &digest);
    let hashed = |k: &Pq| k.key_ref(&env).pk_hash;
    for alg in [PqAlg::MlDsa44, PqAlg::MlDsa65, PqAlg::MlDsa87] {
        let k = Pq::from_seed([3; 32], alg);
        let good = blob(&env, &k, &digest, OZ_CONTEXT);
        assert!(v.verify(&hash, &hashed(&k), &good));

        let other = Pq::from_seed([4; 32], alg);
        let wrong_key = v.try_verify(&hash, &hashed(&other), &good);
        assert_eq!(wrong_key, Err(Ok(VerifierError::WrongKey.into())));
        let mut flipped = good.clone();
        flipped.set(alg.pk_len(), good.get(alg.pk_len()).unwrap() ^ 1);
        assert!(v.try_verify(&hash, &hashed(&k), &flipped).is_err());
        let mut long = good.clone();
        long.push_back(0);
        for bad in [&long, &good.slice(1..), &Bytes::new(&env)] {
            let r = v.try_verify(&hash, &hashed(&k), bad);
            assert_eq!(r, Err(Ok(VerifierError::InvalidSignatureLength.into())));
        }
        let short = v.try_verify(&hash.slice(1..), &hashed(&k), &good);
        assert_eq!(short, Err(Ok(VerifierError::InvalidDigest.into())));
        let h = Bytes::from(hashed(&k));
        assert_eq!(v.canonicalize_key(&hashed(&k)), h);
        assert_eq!(
            v.batch_canonicalize_key(&vec![&env, hashed(&k)]),
            vec![&env, h]
        );
    }
}

fn rule(env: &Env, signers: Vec<Signer>) -> ContextRule {
    ContextRule {
        id: 7,
        context_type: ContextRuleType::Default,
        name: String::from_str(env, "r"),
        signer_ids: Vec::from_iter(env, 0..signers.len()),
        signers,
        policies: vec![env],
        policy_ids: vec![env],
        valid_until: None,
    }
}

#[test]
fn the_policy_refuses_setups_that_can_never_sign_again() {
    let oz = Oz::new(1);
    let env = &oz.w.env;
    let p = CanaryPolicyClient::new(env, &oz.policy);
    let good = p.get_params(&0, &oz.acct);
    let r = rule(env, vec![env, oz.ed.clone(), oz.pq.clone()]);
    env.mock_all_auths();
    let refused = |change: &dyn Fn(&mut CanaryPolicyParams)| {
        let mut bad = good.clone();
        change(&mut bad);
        let e = p.try_install(&bad, &r, &oz.acct).unwrap_err().unwrap();
        assert_eq!(e, CanaryPolicyError::InvalidParams.into());
    };
    refused(&|c| c.threshold = 0);
    refused(&|c| c.threshold = 3);
    refused(&|c| c.pq_threshold = 0);
    refused(&|c| c.pq_threshold = 2);
    refused(&|c| c.pq_verifiers = vec![env]);
    refused(&|c| c.canaries = vec![env]);
    refused(&|c| (0..4).for_each(|_| c.canaries.push_back(oz.w.canary.clone())));
    refused(&|c| (0..4).for_each(|_| c.pq_verifiers.push_back(oz.policy.clone())));

    p.install(&good, &r, &oz.acct);
    assert_eq!(p.get_params(&7, &oz.acct), good);
    let twice = p.try_install(&good, &r, &oz.acct);
    assert_eq!(twice, Err(Ok(CanaryPolicyError::AlreadyInstalled.into())));
    p.uninstall(&r, &oz.acct);
    let gone = p.try_uninstall(&r, &oz.acct);
    assert_eq!(gone, Err(Ok(CanaryPolicyError::NotInstalled.into())));

    oz.w.trip_canary();
    env.mock_all_auths();
    let late = p.try_install(&good, &r, &oz.acct);
    assert_eq!(late, Err(Ok(CanaryPolicyError::CanaryNotAlive.into())));
}

#[test]
fn the_policy_holds_up_to_four_canaries_and_verifiers_and_stays_live() {
    let oz = Oz::new(1);
    let env = &oz.w.env;
    let p = CanaryPolicyClient::new(env, &oz.policy);
    let r = rule(env, vec![env, oz.ed.clone(), oz.pq.clone()]);
    let mut full = p.get_params(&0, &oz.acct);
    while full.canaries.len() < 4 {
        full.canaries.push_back(oz.w.canary.clone());
    }
    while full.pq_verifiers.len() < 4 {
        full.pq_verifiers.push_back(oz.policy.clone());
    }
    env.mock_all_auths();
    p.install(&full, &r, &oz.acct);

    // An archived entry would block the account, so every use renews it.
    const DAY: u32 = 17_280;
    let key = (Symbol::new(env, "Params"), oz.acct.clone(), r.id);
    let ttl = || env.as_contract(&oz.policy, || env.storage().persistent().get_ttl(&key));
    assert_eq!(ttl(), 120 * DAY);
    oz.w.advance(DAY);
    let args = (oz.acct.clone(), oz.w.sink.clone(), 1i128).into_val(env);
    let ctx = oz.w.ctx(&oz.w.token, "transfer", args);
    let spend = || p.enforce(&ctx, &vec![env, oz.pq.clone()], &r, &oz.acct);
    spend();
    assert_eq!(ttl(), 119 * DAY);
    oz.w.advance(90 * DAY);
    spend();
    assert_eq!(ttl(), 120 * DAY);
}

#[test]
fn only_the_account_can_install_or_uninstall() {
    let oz = Oz::new(1);
    let env = &oz.w.env;
    let p = CanaryPolicyClient::new(env, &oz.policy);
    let mut r = rule(env, vec![env, oz.ed.clone(), oz.pq.clone()]);
    let params = p.get_params(&0, &oz.acct);
    assert!(p.try_install(&params, &r, &oz.acct).is_err());
    r.id = 0;
    assert!(p.try_uninstall(&r, &oz.acct).is_err());
    assert_eq!(p.get_params(&0, &oz.acct), params);
}

#[test]
fn enforcement_names_the_reason_and_fails_closed() {
    let oz = Oz::new(1);
    let env = &oz.w.env;
    let p = CanaryPolicyClient::new(env, &oz.policy);
    let r = rule(env, vec![env, oz.ed.clone(), oz.pq.clone()]);
    let mute = env.register(Mute, ());
    let mut params = p.get_params(&0, &oz.acct);
    params.canaries = vec![env, mute.clone()];
    env.mock_all_auths();
    p.install(&params, &r, &oz.acct);
    let args = (oz.acct.clone(), oz.w.sink.clone(), 1i128).into_val(env);
    let ctx = oz.w.ctx(&oz.w.token, "transfer", args);
    let try_with = |s: Vec<Signer>| {
        p.try_enforce(&ctx, &s, &r, &oz.acct)
            .map_err(|e| e.unwrap())
    };

    assert!(try_with(vec![env, oz.ed.clone()]).is_ok());
    assert_eq!(
        try_with(vec![env]),
        Err(CanaryPolicyError::ThresholdNotMet.into())
    );
    assert!(p.classical_trusted(&7, &oz.acct));

    MuteClient::new(env, &mute).mute();
    assert!(!p.classical_trusted(&7, &oz.acct));
    // A G-account signs with Ed25519, so it doesn't count either.
    let delegated = Signer::Delegated(Address::generate(env));
    let refused = Err(CanaryPolicyError::PostQuantumRequired.into());
    assert_eq!(try_with(vec![env, oz.ed.clone(), delegated]), refused);
    assert!(try_with(vec![env, oz.pq.clone()]).is_ok());

    let mut unknown = r.clone();
    unknown.id = 8;
    let e = p.try_enforce(&ctx, &vec![env, oz.pq.clone()], &unknown, &oz.acct);
    assert_eq!(e, Err(Ok(CanaryPolicyError::NotInstalled.into())));
}
