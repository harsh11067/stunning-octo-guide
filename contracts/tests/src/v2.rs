//! The v2 world: a hot account with a cold haven, three guardians, a helper
//! and a thief, on a clock whose day lasts 1,000 seconds.

use crate::{sha256, to_vec, wasm, By as V1, CallResult, Ed, Pq, World, Wots};
use quanta_account_v2::{
    shared_v2::{can, envelope, Cap, CodeMode, GuardianSet, Helper, InitV2, ReleasePolicy, Tier},
    witness_message, Approver, By, Change, QuantaAccountV2, QuantaAccountV2Args,
    QuantaAccountV2Client, QuantaSig, QuantaSigV2, Seen, SessionKey, SessionParams, SessionSig,
    WITNESS_CONTEXT,
};
use soroban_sdk::{
    auth::Context,
    testutils::{Address as _, Ledger as _},
    token::{StellarAssetClient, TokenClient},
    vec,
    xdr::{self, ToXdr},
    Address, BytesN, Env, Error, IntoVal, Val, Vec,
};

pub use quanta_account_v2 as account;
pub use quanta_account_v2::shared_v2;

pub const DAY: u64 = 1_000;
pub const BUDGET: i128 = 100;
pub const FUNDS: i128 = 1_000_000;
pub const T0: u64 = 1_800_000_000;

/// Who signs for the account.
#[derive(Clone, Copy)]
pub enum K<'a> {
    C(&'a Ed),
    P(&'a Pq),
    Cp(&'a Ed, &'a Pq),
    S(u32, &'a Ed),
    Sp(u32, &'a Pq),
    B(&'a Wots),
    /// A mandate, by its id and key.
    M(u32, &'a Ed),
    /// One of the others, and the verifier's word with these flags.
    W(&'a K<'a>, &'a Pq, u32),
}

pub struct V2 {
    pub w: World,
    pub env: Env,
    pub acct: Address,
    pub haven: Address,
    pub ed: Ed,
    pub pq: Pq,
    pub sheet: Wots,
    pub helper: Address,
    pub thief: Address,
}

impl V2 {
    pub fn armed() -> Self {
        Self::build(None, |_, _| {})
    }
    pub fn post_quantum() -> Self {
        Self::build(None, |_, i| i.classical = None)
    }
    pub fn from_wasm() -> Self {
        Self::build(Some(&wasm("quanta_account_v2")), |_, _| {})
    }
    pub fn hybrid() -> Self {
        let v = Self::armed();
        v.own(v.cp(), "begin_migration", ()).unwrap();
        v
    }

    pub fn build(code: Option<&[u8]>, tweak: impl FnOnce(&World, &mut InitV2)) -> Self {
        let w = World::new();
        let env = w.env.clone();
        env.ledger().with_mut(|l| l.timestamp = T0);
        let (ed, pq, sheet) = (Ed::new(1), Pq::new(2), Wots::new(5));
        let helper = Address::generate(&env);
        let cold = Pq::new(77);
        let mut haven_init = init(&w, &cold);
        haven_init.classical = None;
        haven_init.breakglass_root = None;
        let haven = deploy(&env, code, &haven_init, &cold);
        let mut i = init(&w, &pq);
        i.classical = Some(ed.pk(&env));
        i.breakglass_root = Some(sheet.root_n(&env));
        i.haven = Some(haven.clone());
        i.helpers = vec![
            &env,
            Helper {
                who: helper.clone(),
                can: can::ALL,
            },
        ];
        tweak(&w, &mut i);
        let acct = deploy(&env, code, &i, &pq);
        for t in [&w.token, &w.other_token] {
            StellarAssetClient::new(&env, t)
                .mock_all_auths()
                .mint(&acct, &FUNDS);
        }
        env.set_auths(&[]);
        V2 {
            thief: Address::generate(&env),
            env,
            w,
            acct,
            haven,
            ed,
            pq,
            sheet,
            helper,
        }
    }

    pub fn c(&self) -> K<'_> {
        K::C(&self.ed)
    }
    pub fn p(&self) -> K<'_> {
        K::P(&self.pq)
    }
    pub fn cp(&self) -> K<'_> {
        K::Cp(&self.ed, &self.pq)
    }
    pub fn client(&self) -> QuantaAccountV2Client<'_> {
        QuantaAccountV2Client::new(&self.env, &self.acct)
    }
    pub fn token(&self) -> Address {
        self.w.token.clone()
    }
    pub fn balance(&self, who: &Address) -> i128 {
        TokenClient::new(&self.env, &self.w.token).balance(who)
    }
    pub fn mine(&self) -> i128 {
        self.balance(&self.acct)
    }
    pub fn now(&self) -> u64 {
        self.env.ledger().timestamp()
    }

    /// Both clocks, at one ledger every five seconds.
    pub fn advance(&self, secs: u64) {
        self.clocks(secs, secs.div_ceil(5) as u32);
    }
    pub fn clocks(&self, secs: u64, ledgers: u32) {
        self.env.ledger().with_mut(|l| {
            l.timestamp += secs;
            l.sequence_number += ledgers;
        });
    }

    /// A fresh signature for the current epoch, valid for a minute.
    pub fn sign(&self, k: K, payload: &[u8; 32]) -> QuantaSigV2 {
        let cfg = self.client().config();
        let inner = match k {
            K::W(k, ..) => *k,
            k => k,
        };
        let epoch = match inner {
            K::C(_) | K::S(..) | K::Sp(..) | K::M(..) => cfg.classical_epoch,
            K::P(_) | K::Cp(..) | K::W(..) => cfg.owner_epoch,
            K::B(_) => 0,
        };
        self.sign_as(k, payload, epoch, self.now() + 60)
    }

    pub fn sign_as(&self, k: K, payload: &[u8; 32], epoch: u32, expires_at: u64) -> QuantaSigV2 {
        let env = &self.env;
        let m = envelope::message(env, payload, epoch, expires_at).to_array();
        QuantaSigV2 {
            epoch,
            expires_at,
            inner: self.inner(k, &m),
        }
    }

    fn inner(&self, k: K, m: &[u8; 32]) -> QuantaSig {
        let env = &self.env;
        let pq = |k: &Pq| k.sign(env, m, envelope::CONTEXT);
        match k {
            K::C(k) => QuantaSig::Classical(k.sign(env, m)),
            K::P(k) => QuantaSig::Pq(pq(k)),
            K::Cp(c, p) => QuantaSig::Hybrid(c.sign(env, m), pq(p)),
            K::S(id, k) => QuantaSig::Session(id, SessionSig::Ed25519(k.sign(env, m))),
            K::Sp(id, k) => QuantaSig::Session(id, SessionSig::MlDsa(pq(k))),
            K::B(w) => QuantaSig::BreakGlass(w.sign(env, m)),
            K::M(id, k) => {
                let key = SessionKey::Ed25519(k.pk(env));
                QuantaSig::Mandate(id, key, SessionSig::Ed25519(k.sign(env, m)))
            }
            K::W(k, w, flags) => {
                let seen = witness_message(env, m, flags).to_array();
                let sig = w.sign(env, &seen, WITNESS_CONTEXT);
                QuantaSig::Witnessed(vec![env, self.inner(*k, m)], Seen { flags, sig })
            }
        }
    }

    pub fn entry(
        &self,
        k: K,
        contract: &Address,
        func: &str,
        args: &Vec<Val>,
    ) -> xdr::SorobanAuthorizationEntry {
        self.w
            .entry_with(&self.acct, contract, func, args, |payload| {
                self.sign(k, payload).into_val(&self.env)
            })
    }

    /// The account calls itself.
    pub fn own<A: IntoVal<Env, Vec<Val>>>(&self, k: K, func: &str, args: A) -> CallResult {
        let args = args.into_val(&self.env);
        let e = self.entry(k, &self.acct, func, &args);
        self.w.submit(&[e], &self.acct, func, args)
    }

    /// The account calls something else.
    pub fn call(&self, k: K, contract: &Address, func: &str, args: Vec<Val>) -> CallResult {
        let e = self.entry(k, contract, func, &args);
        self.w.submit(&[e], contract, func, args)
    }

    pub fn pay(&self, k: K, to: &Address, amount: i128) -> CallResult {
        let args = (self.acct.clone(), to.clone(), amount).into_val(&self.env);
        self.call(k, &self.w.token, "transfer", args)
    }

    pub fn queue(&self, k: K, by: By, to: &Address, amount: i128) -> CallResult {
        self.own(k, "queue_transfer", (by, self.token(), to.clone(), amount))
    }

    /// Queues, and returns the id.
    pub fn queued(&self, k: K, by: By, to: &Address, amount: i128) -> u64 {
        self.queue(k, by, to, amount).unwrap();
        self.client().queue().last().unwrap().id
    }

    pub fn propose(&self, k: K, by: By, c: Change) -> CallResult {
        self.own(k, "propose", (by, c))
    }

    pub fn open(&self, id: u64) -> CallResult {
        self.anyone("execute_queued", (id,))
    }
    pub fn apply(&self, id: u64) -> CallResult {
        self.anyone("apply_pending", (id,))
    }
    pub fn anyone<A: IntoVal<Env, Vec<Val>>>(&self, func: &str, args: A) -> CallResult {
        self.w
            .submit(&[], &self.acct, func, args.into_val(&self.env))
    }

    // ---- guardians and helpers --------------------------------------------

    pub fn approver(&self, i: usize) -> Approver {
        Approver {
            guardian: self.w.guardians[i].0.clone(),
            salt: salt(&self.env, i),
        }
    }
    pub fn approvers(&self, who: &[usize]) -> Vec<Approver> {
        let mut l = Vec::new(&self.env);
        who.iter().for_each(|i| l.push_back(self.approver(*i)));
        l
    }
    pub fn by_guardians(&self, who: &[usize]) -> By {
        By::Guardians(self.approvers(who))
    }

    /// A call signed by the guardians `who`.
    pub fn guarded<A: IntoVal<Env, Vec<Val>>>(
        &self,
        who: &[usize],
        func: &str,
        args: A,
    ) -> CallResult {
        let args = args.into_val(&self.env);
        let auths: std::vec::Vec<_> = who
            .iter()
            .map(|i| {
                let (a, k) = &self.w.guardians[*i];
                (a, V1::C(k))
            })
            .collect();
        self.w.call(&auths, &self.acct, func, args)
    }

    /// A call by an ordinary address, whose own signature isn't the point.
    pub fn as_other<A: IntoVal<Env, Vec<Val>>>(
        &self,
        who: &Address,
        func: &str,
        args: A,
    ) -> CallResult {
        let args: Vec<Val> = args.into_val(&self.env);
        self.env.mock_auths(&[soroban_sdk::testutils::MockAuth {
            address: who,
            invoke: &soroban_sdk::testutils::MockAuthInvoke {
                contract: &self.acct,
                fn_name: func,
                args: args.clone(),
                sub_invokes: &[],
            },
        }]);
        let r = self.w.invoke(&self.acct, func, args);
        self.env.set_auths(&[]);
        r
    }
    pub fn as_helper<A: IntoVal<Env, Vec<Val>>>(&self, func: &str, args: A) -> CallResult {
        let who = self.helper.clone();
        self.as_other(&who, func, args)
    }
    pub fn by_helper(&self) -> By {
        By::Helper(self.helper.clone())
    }

    pub fn recover(&self, who: &[usize], new: &Pq, root: Option<BytesN<32>>) -> CallResult {
        let args = (
            self.approvers(who),
            new.key_ref(&self.env),
            new.pop(&self.env, &self.acct),
            root,
        );
        self.guarded(who, "recovery_initiate", args)
    }

    pub fn breakglass(&self, sheet: &Wots, new: &Pq, next: &Wots) -> CallResult {
        let args = (
            new.key_ref(&self.env),
            new.pop(&self.env, &self.acct),
            next.root_n(&self.env),
            None::<Change>,
        );
        self.own(K::B(sheet), "breakglass_rotate", args)
    }

    pub fn session(&self, key: SessionKey, cap: i128, ttl_secs: u64) -> SessionParams {
        SessionParams {
            key,
            limits: vec![&self.env, self.cap(cap)],
            ttl_secs,
        }
    }
    pub fn cap(&self, per_day: i128) -> Cap {
        Cap {
            token: self.token(),
            per_day,
        }
    }

    // ---- __check_auth alone -----------------------------------------------

    pub fn check(&self, k: K, contexts: &Vec<Context>) -> Result<(), Error> {
        let payload = [0x5a; 32];
        self.check_sig(&payload, self.sign(k, &payload), contexts)
    }
    pub fn check_sig(
        &self,
        payload: &[u8; 32],
        sig: QuantaSigV2,
        contexts: &Vec<Context>,
    ) -> Result<(), Error> {
        self.env
            .try_invoke_contract_check_auth::<Error>(
                &self.acct,
                &BytesN::from_array(&self.env, payload),
                sig.into_val(&self.env),
                contexts,
            )
            .map_err(|e| match e {
                Ok(e) => e,
                Err(soroban_sdk::InvokeError::Contract(c)) => Error::from_contract_error(c),
                Err(soroban_sdk::InvokeError::Abort) => panic!("aborted"),
            })
    }
    pub fn transfer_ctx(&self, amount: i128) -> Context {
        let args = (self.acct.clone(), self.thief.clone(), amount).into_val(&self.env);
        self.w.ctx(&self.w.token, "transfer", args)
    }
}

pub fn deploy(env: &Env, code: Option<&[u8]>, init: &InitV2, pq: &Pq) -> Address {
    let at = Address::generate(env);
    let pop = pq.pop(env, &at);
    if let Some(code) = code {
        env.register_at(&at, code, (init.clone(), pop))
    } else {
        let args = QuantaAccountV2Args::__constructor(init, &pop);
        env.register_at(&at, QuantaAccountV2, args)
    }
}

pub fn init(w: &World, pq: &Pq) -> InitV2 {
    let env = &w.env;
    InitV2 {
        classical: None,
        pq: pq.key_ref(env),
        breakglass_root: None,
        canaries: vec![env, w.canary.clone()],
        classical_sunset: Some(1_000_000),
        budgets: vec![
            env,
            Cap {
                token: w.token.clone(),
                per_day: BUDGET,
            },
        ],
        guardians: guardian_set(w, &[0, 1, 2], 2),
        haven: None,
        helpers: vec![env],
        registry: None,
        code: CodeMode::Pinned,
        release_policy: ReleasePolicy::any(env),
        hybrid_days: 2,
        day_secs: DAY,
    }
}

pub fn salt(env: &Env, i: usize) -> BytesN<32> {
    BytesN::from_array(env, &[i as u8; 32])
}

pub fn commitment(env: &Env, a: &Address, salt: &BytesN<32>) -> BytesN<32> {
    let x = to_vec(&a.clone().to_xdr(env));
    BytesN::from_array(env, &sha256(&[b"QSG", &x, &salt.to_array()]))
}

pub fn guardian_set(w: &World, who: &[usize], threshold: u32) -> GuardianSet {
    let mut commitments = Vec::new(&w.env);
    for i in who {
        commitments.push_back(commitment(&w.env, &w.guardians[*i].0, &salt(&w.env, *i)));
    }
    GuardianSet {
        commitments,
        threshold,
        delay_days: 2,
    }
}

pub const TIERS: [Tier; 3] = [Tier::Owner, Tier::Guardians, Tier::BreakGlass];
