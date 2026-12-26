//! Test kit: real keys, real signatures and real authorization entries, so the
//! suite runs `__check_auth` exactly as the network does.

use ed25519_dalek::Signer as _;
use ml_dsa::{ExpandedSigningKey, MlDsa44, MlDsa65, MlDsa87};
use quanta_account::{
    shared::{
        pop, wots, ArmParams, Genesis, Guardians, InitConfig, PqAlg, PqKeyRef, PqSig, SpendLimit,
        WotsSig,
    },
    QuantaAccount, QuantaAccountArgs, QuantaAccountClient, QuantaSig, SessionSig,
};
use quantum_canary::{QuantumCanary, QuantumCanaryClient};
use sha2::{Digest, Sha256};
use soroban_sdk::{
    testutils::{Address as _, EnvTestConfig, Ledger as _},
    token::{StellarAssetClient, TokenClient},
    vec,
    xdr::{self, Limits, ScAddress, ScVal, WriteXdr},
    Address, Bytes, BytesN, Env, Error, IntoVal, InvokeError, String, Symbol, TryFromVal, Val, Vec,
};
use std::cell::Cell;

pub use quanta_account::shared;

pub mod v2;

pub const NETWORK: [u8; 32] = [7; 32];
pub const DELAY: u32 = 100;
pub const DWELL: u32 = 20;
pub const PERIOD: u32 = 50;
pub const CAP: i128 = 1_000;
pub const START: u32 = 1_000;
pub const SUNSET: u32 = 100_000;

pub fn sha256(parts: &[&[u8]]) -> [u8; 32] {
    let mut h = Sha256::new();
    parts.iter().for_each(|p| h.update(p));
    h.finalize().into()
}

// ---- keys -------------------------------------------------------------------

pub struct Ed(ed25519_dalek::SigningKey);

impl Ed {
    pub fn new(seed: u8) -> Self {
        Ed(ed25519_dalek::SigningKey::from_bytes(&[seed; 32]))
    }
    pub fn pk(&self, env: &Env) -> BytesN<32> {
        BytesN::from_array(env, &self.0.verifying_key().to_bytes())
    }
    pub fn sign(&self, env: &Env, msg: &[u8]) -> BytesN<64> {
        BytesN::from_array(env, &self.0.sign(msg).to_bytes())
    }
}

enum Sk {
    L44(Box<ExpandedSigningKey<MlDsa44>>),
    L65(Box<ExpandedSigningKey<MlDsa65>>),
    L87(Box<ExpandedSigningKey<MlDsa87>>),
}

pub struct Pq {
    pub alg: PqAlg,
    pub pk: std::vec::Vec<u8>,
    sk: Sk,
}

impl Pq {
    pub fn new(seed: u8) -> Self {
        Self::from_seed([seed; 32], PqAlg::MlDsa65)
    }
    pub fn from_seed(seed: [u8; 32], alg: PqAlg) -> Self {
        macro_rules! make {
            ($p:ty, $v:path) => {{
                let k = ExpandedSigningKey::<$p>::from_seed(&seed.into());
                let pk = k.verifying_key().encode().to_vec();
                (pk, $v(Box::new(k)))
            }};
        }
        let (pk, sk) = match alg {
            PqAlg::MlDsa44 => make!(MlDsa44, Sk::L44),
            PqAlg::MlDsa65 => make!(MlDsa65, Sk::L65),
            PqAlg::MlDsa87 => make!(MlDsa87, Sk::L87),
        };
        Pq { alg, pk, sk }
    }
    pub fn raw_sign(&self, msg: &[u8], ctx: &[u8]) -> std::vec::Vec<u8> {
        match &self.sk {
            Sk::L44(k) => k.sign_deterministic(msg, ctx).unwrap().encode().to_vec(),
            Sk::L65(k) => k.sign_deterministic(msg, ctx).unwrap().encode().to_vec(),
            Sk::L87(k) => k.sign_deterministic(msg, ctx).unwrap().encode().to_vec(),
        }
    }
    pub fn sign(&self, env: &Env, msg: &[u8], ctx: &[u8]) -> PqSig {
        PqSig {
            pk: Bytes::from_slice(env, &self.pk),
            sig: Bytes::from_slice(env, &self.raw_sign(msg, ctx)),
        }
    }
    pub fn key_ref(&self, env: &Env) -> PqKeyRef {
        PqKeyRef {
            alg: self.alg,
            pk_hash: BytesN::from_array(env, &sha256(&[&self.pk])),
        }
    }
    pub fn pop(&self, env: &Env, account: &Address) -> PqSig {
        let r = self.key_ref(env);
        let m = pop::message(env, account, r.alg, &r.pk_hash);
        self.sign(env, &to_vec(&m), shared::POP_CONTEXT)
    }
}

pub fn to_vec(b: &Bytes) -> std::vec::Vec<u8> {
    b.iter().collect()
}

/// Break-glass signer, matching `packages/sdk/src/wots.ts`.
#[derive(Clone)]
pub struct Wots {
    pub id: [u8; 16],
    sk: std::vec::Vec<[u8; 32]>,
}

impl Wots {
    pub fn new(seed: u8) -> Self {
        Self::from_seed(&[seed; 32])
    }
    pub fn from_seed(seed: &[u8]) -> Self {
        let kdf = hkdf::Hkdf::<Sha256>::new(None, seed);
        let mut id = [0; 16];
        kdf.expand(b"qs-wots-id", &mut id).unwrap();
        let sk = (0..wots::CHAINS as u8)
            .map(|i| {
                let mut k = [0; 32];
                kdf.expand(&[b"qs-wots".as_slice(), &[i]].concat(), &mut k)
                    .unwrap();
                k
            })
            .collect();
        Wots { id, sk }
    }
    fn walk(&self, i: usize, from: u8, to: u8, start: [u8; 32]) -> [u8; 32] {
        (from..to).fold(start, |x, j| sha256(&[b"QSW", &self.id, &[i as u8, j], &x]))
    }
    pub fn root(&self) -> [u8; 32] {
        let ends: std::vec::Vec<u8> = (0..wots::CHAINS)
            .flat_map(|i| self.walk(i, 0, wots::STEPS, self.sk[i]))
            .collect();
        sha256(&[b"QSR", &self.id, &ends])
    }
    pub fn root_n(&self, env: &Env) -> BytesN<32> {
        BytesN::from_array(env, &self.root())
    }
    pub fn raw_sign(&self, msg: &[u8; 32]) -> std::vec::Vec<u8> {
        wots::digits(msg)
            .into_iter()
            .enumerate()
            .flat_map(|(i, d)| self.walk(i, 0, d, self.sk[i]))
            .collect()
    }
    pub fn sign(&self, env: &Env, msg: &[u8; 32]) -> WotsSig {
        WotsSig {
            root_id: BytesN::from_array(env, &self.id),
            chains: Bytes::from_slice(env, &self.raw_sign(msg)),
        }
    }
}

/// Who signs an auth entry, and how.
#[derive(Clone, Copy)]
pub enum By<'a> {
    C(&'a Ed),
    P(&'a Pq),
    Cp(&'a Ed, &'a Pq),
    S(u32, &'a Ed),
    Sp(u32, &'a Pq),
    B(&'a Wots),
}

impl By<'_> {
    pub fn sign(&self, env: &Env, payload: &[u8; 32]) -> QuantaSig {
        let pq = |k: &Pq| k.sign(env, payload, shared::AUTH_CONTEXT);
        match self {
            By::C(k) => QuantaSig::Classical(k.sign(env, payload)),
            By::P(k) => QuantaSig::Pq(pq(k)),
            By::Cp(c, p) => QuantaSig::Hybrid(c.sign(env, payload), pq(p)),
            By::S(id, k) => QuantaSig::Session(*id, SessionSig::Ed25519(k.sign(env, payload))),
            By::Sp(id, k) => QuantaSig::Session(*id, SessionSig::MlDsa(pq(k))),
            By::B(w) => QuantaSig::BreakGlass(w.sign(env, payload)),
        }
    }
}

// ---- world ------------------------------------------------------------------

pub struct World {
    pub env: Env,
    pub token: Address,
    pub other_token: Address,
    pub canary: Address,
    pub canary_key: Ed,
    pub acct: Address,
    pub ed: Ed,
    pub pq: Pq,
    pub sheet: Wots,
    /// Guardians are `quanta-account`s themselves, each signing with its key.
    pub guardians: std::vec::Vec<(Address, Ed)>,
    pub sink: Address,
    nonce: Cell<i64>,
}

pub type CallResult = Result<Val, Option<Error>>;

impl World {
    /// Account in phase Classical, funded with 1M of both tokens.
    pub fn new() -> Self {
        Self::build(None)
    }

    /// Runs the compiled contracts instead of native Rust, so that metering is
    /// realistic. Needs `npm run contracts:build`.
    pub fn from_wasm() -> Self {
        Self::build(Some((wasm("quanta_account"), wasm("quantum_canary"))))
    }

    fn build(code: Option<(std::vec::Vec<u8>, std::vec::Vec<u8>)>) -> Self {
        let env = Env::new_with_config(EnvTestConfig {
            capture_snapshot_at_drop: false,
        });
        env.ledger().with_mut(|l| {
            l.sequence_number = START;
            l.network_id = NETWORK;
            l.min_persistent_entry_ttl = 100_000;
            l.max_entry_ttl = 6_000_000;
        });
        let sac = || {
            env.register_stellar_asset_contract_v2(Address::generate(&env))
                .address()
        };
        let (token, other_token) = (sac(), sac());
        let canary_key = Ed::new(99);
        let canary = match &code {
            None => register_canary(&env, &canary_key, &token),
            Some((_, c)) => env.register(c.as_slice(), canary_args(&env, &canary_key, &token)),
        };
        let ed = Ed::new(1);
        let plain = |k: &Ed| {
            let init = InitConfig {
                classical: k.pk(&env),
                genesis: Genesis::Classical,
            };
            let args = QuantaAccountArgs::__constructor(&init, &None::<PqSig>);
            match &code {
                None => env.register(QuantaAccount, args),
                Some((a, _)) => env.register(a.as_slice(), (init, None::<PqSig>)),
            }
        };
        let acct = plain(&ed);
        let guardians = (31..34u8)
            .map(|s| {
                let k = Ed::new(s);
                (plain(&k), k)
            })
            .collect();
        for t in [&token, &other_token] {
            StellarAssetClient::new(&env, t)
                .mock_all_auths()
                .mint(&acct, &1_000_000);
        }
        let sink = Address::generate(&env);
        World {
            env,
            token,
            other_token,
            canary,
            canary_key,
            acct,
            ed,
            pq: Pq::new(2),
            sheet: Wots::new(5),
            guardians,
            sink,
            nonce: Cell::new(1),
        }
    }

    pub fn armed() -> Self {
        let w = Self::new();
        w.arm(&w.arm_params()).unwrap();
        w
    }

    pub fn hybrid() -> Self {
        let w = Self::armed();
        w.admin(w.cp(), "begin_migration", vec![&w.env]).unwrap();
        w
    }

    pub fn post_quantum() -> Self {
        let w = Self::hybrid();
        w.advance(DWELL);
        w.admin(w.cp(), "finalize_migration", vec![&w.env]).unwrap();
        w
    }

    pub fn arm_params(&self) -> ArmParams {
        let env = &self.env;
        ArmParams {
            pq: self.pq.key_ref(env),
            breakglass_root: Some(self.sheet.root_n(env)),
            canaries: vec![env, self.canary.clone()],
            classical_sunset: Some(SUNSET),
            allowances: vec![env, self.limit(CAP)],
            guardians: self.guardian_set(2),
            min_hybrid_ledgers: DWELL,
        }
    }

    pub fn guardian_set(&self, threshold: u32) -> Guardians {
        let mut members = Vec::new(&self.env);
        self.guardians
            .iter()
            .for_each(|(a, _)| members.push_back(a.clone()));
        Guardians {
            members,
            threshold,
            delay_ledgers: DELAY,
        }
    }

    pub fn limit(&self, per_period: i128) -> SpendLimit {
        SpendLimit {
            token: self.token.clone(),
            per_period,
            period_ledgers: PERIOD,
        }
    }

    pub fn arm(&self, p: &ArmParams) -> CallResult {
        let pop = self.pq.pop(&self.env, &self.acct);
        self.admin(By::C(&self.ed), "arm", (p.clone(), pop).into_val(&self.env))
    }

    pub fn client(&self) -> QuantaAccountClient<'_> {
        QuantaAccountClient::new(&self.env, &self.acct)
    }
    pub fn canary(&self) -> QuantumCanaryClient<'_> {
        QuantumCanaryClient::new(&self.env, &self.canary)
    }
    pub fn balance(&self) -> i128 {
        TokenClient::new(&self.env, &self.token).balance(&self.acct)
    }
    pub fn now(&self) -> u32 {
        self.env.ledger().sequence()
    }
    pub fn advance(&self, ledgers: u32) {
        self.env.ledger().with_mut(|l| l.sequence_number += ledgers);
    }
    pub fn cp(&self) -> By<'_> {
        By::Cp(&self.ed, &self.pq)
    }
    pub fn p(&self) -> By<'_> {
        By::P(&self.pq)
    }
    pub fn c(&self) -> By<'_> {
        By::C(&self.ed)
    }

    pub fn trip_canary(&self) {
        let claimant = Address::generate(&self.env);
        let msg = to_vec(&self.canary().message_for(&claimant));
        self.canary()
            .trip(&claimant, &self.canary_key.sign(&self.env, &msg));
    }

    /// Calls `contract.func(args)` with one genuinely signed entry per signer.
    pub fn call(
        &self,
        auths: &[(&Address, By)],
        contract: &Address,
        func: &str,
        args: Vec<Val>,
    ) -> CallResult {
        let entries: std::vec::Vec<_> = auths
            .iter()
            .map(|(who, by)| self.entry(who, *by, contract, func, &args))
            .collect();
        self.submit(&entries, contract, func, args)
    }

    pub fn submit(
        &self,
        entries: &[xdr::SorobanAuthorizationEntry],
        contract: &Address,
        func: &str,
        args: Vec<Val>,
    ) -> CallResult {
        self.env.set_auths(entries);
        let r = self.invoke(contract, func, args);
        self.env.set_auths(&[]);
        r
    }

    pub fn invoke(&self, contract: &Address, func: &str, args: Vec<Val>) -> CallResult {
        let func = Symbol::new(&self.env, func);
        match self
            .env
            .try_invoke_contract::<Val, Error>(contract, &func, args)
        {
            Ok(v) => Ok(v.unwrap()),
            Err(Ok(e)) => Err(Some(e)),
            Err(Err(InvokeError::Contract(c))) => Err(Some(Error::from_contract_error(c))),
            Err(Err(InvokeError::Abort)) => Err(None),
        }
    }

    pub fn entry(
        &self,
        who: &Address,
        by: By,
        contract: &Address,
        func: &str,
        args: &Vec<Val>,
    ) -> xdr::SorobanAuthorizationEntry {
        self.entry_with(who, contract, func, args, |payload| {
            by.sign(&self.env, payload).into_val(&self.env)
        })
    }

    /// An authorization entry for any custom account, signed by `sign`.
    pub fn entry_with(
        &self,
        who: &Address,
        contract: &Address,
        func: &str,
        args: &Vec<Val>,
        sign: impl FnOnce(&[u8; 32]) -> Val,
    ) -> xdr::SorobanAuthorizationEntry {
        self.entry_for(
            who,
            self.invocation(contract, func, args, std::vec![]),
            sign,
        )
    }

    /// A call to be authorized, with the calls it makes in the signer's name.
    pub fn invocation(
        &self,
        contract: &Address,
        func: &str,
        args: &Vec<Val>,
        calls: std::vec::Vec<xdr::SorobanAuthorizedInvocation>,
    ) -> xdr::SorobanAuthorizedInvocation {
        let args: std::vec::Vec<ScVal> = args
            .iter()
            .map(|v| ScVal::try_from_val(&self.env, &v).unwrap())
            .collect();
        xdr::SorobanAuthorizedInvocation {
            function: xdr::SorobanAuthorizedFunction::ContractFn(xdr::InvokeContractArgs {
                contract_address: ScAddress::from(contract),
                function_name: func.try_into().unwrap(),
                args: args.try_into().unwrap(),
            }),
            sub_invocations: calls.try_into().unwrap(),
        }
    }

    pub fn entry_for(
        &self,
        who: &Address,
        invocation: xdr::SorobanAuthorizedInvocation,
        sign: impl FnOnce(&[u8; 32]) -> Val,
    ) -> xdr::SorobanAuthorizationEntry {
        let nonce = self.nonce.replace(self.nonce.get() + 1);
        let expiration = self.now() + 1_000;
        let preimage =
            xdr::HashIdPreimage::SorobanAuthorization(xdr::HashIdPreimageSorobanAuthorization {
                network_id: xdr::Hash(NETWORK),
                nonce,
                signature_expiration_ledger: expiration,
                invocation: invocation.clone(),
            });
        let payload = sha256(&[&preimage.to_xdr(Limits::none()).unwrap()]);
        let sig = sign(&payload);
        xdr::SorobanAuthorizationEntry {
            credentials: xdr::SorobanCredentials::Address(xdr::SorobanAddressCredentials {
                address: ScAddress::from(who),
                nonce,
                signature_expiration_ledger: expiration,
                signature: ScVal::try_from_val(&self.env, &sig).unwrap(),
            }),
            root_invocation: invocation,
        }
    }

    /// An admin call on the account, signed by `by`.
    pub fn admin(&self, by: By, func: &str, args: Vec<Val>) -> CallResult {
        self.call(&[(&self.acct, by)], &self.acct, func, args)
    }

    pub fn spend(&self, by: By, amount: i128) -> CallResult {
        self.spend_token(by, &self.token, amount)
    }

    pub fn spend_token(&self, by: By, token: &Address, amount: i128) -> CallResult {
        let args = (self.acct.clone(), self.sink.clone(), amount).into_val(&self.env);
        self.call(&[(&self.acct, by)], token, "transfer", args)
    }

    /// Runs only `__check_auth`, which exposes the exact error.
    pub fn check(&self, by: By, contexts: &Vec<soroban_sdk::auth::Context>) -> Result<(), Error> {
        let payload = [0x5a; 32];
        let sig: Val = by.sign(&self.env, &payload).into_val(&self.env);
        self.check_raw(&payload, sig, contexts)
    }

    pub fn check_raw(
        &self,
        payload: &[u8; 32],
        sig: Val,
        contexts: &Vec<soroban_sdk::auth::Context>,
    ) -> Result<(), Error> {
        self.env
            .try_invoke_contract_check_auth::<Error>(
                &self.acct,
                &BytesN::from_array(&self.env, payload),
                sig,
                contexts,
            )
            .map_err(|e| match e {
                Ok(e) => e,
                Err(InvokeError::Contract(c)) => Error::from_contract_error(c),
                Err(InvokeError::Abort) => panic!("aborted"),
            })
    }

    pub fn ctx(
        &self,
        contract: &Address,
        func: &str,
        args: Vec<Val>,
    ) -> soroban_sdk::auth::Context {
        soroban_sdk::auth::Context::Contract(soroban_sdk::auth::ContractContext {
            contract: contract.clone(),
            fn_name: Symbol::new(&self.env, func),
            args,
        })
    }

    pub fn recover(&self, approvers: &[usize], new: &Pq, root: Option<BytesN<32>>) -> CallResult {
        let mut list = Vec::new(&self.env);
        let mut auths = std::vec::Vec::new();
        for i in approvers {
            let (a, k) = &self.guardians[*i];
            list.push_back(a.clone());
            auths.push((a, By::C(k)));
        }
        let args = (
            new.key_ref(&self.env),
            root,
            new.pop(&self.env, &self.acct),
            list,
        )
            .into_val(&self.env);
        self.call(&auths, &self.acct, "recovery_initiate", args)
    }
}

impl Default for World {
    fn default() -> Self {
        Self::new()
    }
}

type CanaryArgs = (Bytes, String, Bytes, Address);

fn canary_args(env: &Env, key: &Ed, token: &Address) -> CanaryArgs {
    (
        key.pk(env).into(),
        String::from_str(env, "SIMULATION"),
        Bytes::from_slice(env, b"test"),
        token.clone(),
    )
}

pub fn register_canary(env: &Env, key: &Ed, token: &Address) -> Address {
    env.register(QuantumCanary, canary_args(env, key, token))
}

/// The code that ran as version 2 of the account. It is deployed on testnet, and
/// upgrades start from it.
pub fn account_2_0() -> std::vec::Vec<u8> {
    include_bytes!("../fixtures/quanta_account_2_0_0.wasm").to_vec()
}

/// A contract compiled by `npm run contracts:build`. With `QUANTA_REBUILD` set it
/// is compiled first, so that mutation testing also reaches the code that only
/// runs as Wasm.
pub fn wasm(name: &str) -> std::vec::Vec<u8> {
    static BUILD: std::sync::Once = std::sync::Once::new();
    let root = format!("{}/../..", env!("CARGO_MANIFEST_DIR"));
    BUILD.call_once(|| {
        if std::env::var_os("QUANTA_REBUILD").is_some() {
            for args in [
                &["stellar", "contract", "build", "--out-dir", "target/wasm"][..],
                &["scripts/build-drill.sh"],
            ] {
                let s = std::process::Command::new(args[0])
                    .args(&args[1..])
                    .current_dir(&root)
                    .stdout(std::process::Stdio::null())
                    .status();
                assert!(s.unwrap().success(), "{args:?}");
            }
        }
    });
    let path = format!("{root}/target/wasm/{name}.wasm");
    std::fs::read(&path).unwrap_or_else(|e| panic!("{path}: {e}. Run `npm run contracts:build`."))
}
