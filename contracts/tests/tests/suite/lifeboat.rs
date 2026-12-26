//! The Lifeboat: ordinary `G…` accounts, with real lumens and their reserve.

use lifeboat::{
    Alarm, Lifeboat, LifeboatClient, LifeboatError, Load, Plan, Saved, MAX_CANARIES, MAX_CREW,
    MAX_LOADS,
};
use quanta_tests::{register_canary, v2::V2, Ed};
use soroban_sdk::{
    contracttype,
    testutils::{storage::Persistent as _, Address as _, Events as _, Ledger as _},
    token::TokenClient,
    vec, xdr, Address, BytesN, Env, Event as _, IntoVal, TryIntoVal, Val, Vec,
};
use std::rc::Rc;

const XLM: i128 = 10_000_000;
const DAYS: u32 = 17_280;

/// How a `G…` account signs a contract call.
#[contracttype]
struct AccountSignature {
    public_key: BytesN<32>,
    signature: BytesN<64>,
}

/// An account as the network has millions of: one Ed25519 key, some lumens.
fn ordinary(env: &Env, seed: u8, stroops: i64) -> Address {
    let id = xdr::AccountId(xdr::PublicKey::PublicKeyTypeEd25519(xdr::Uint256(
        Ed::new(seed).pk(env).to_array(),
    )));
    let key = xdr::LedgerKey::Account(xdr::LedgerKeyAccount {
        account_id: id.clone(),
    });
    let entry = xdr::LedgerEntry {
        data: xdr::LedgerEntryData::Account(xdr::AccountEntry {
            account_id: id.clone(),
            balance: stroops,
            flags: 0,
            home_domain: Default::default(),
            inflation_dest: None,
            num_sub_entries: 0,
            seq_num: xdr::SequenceNumber(0),
            thresholds: xdr::Thresholds([1; 4]),
            signers: Default::default(),
            ext: xdr::AccountEntryExt::V0,
        }),
        last_modified_ledger_seq: 0,
        ext: xdr::LedgerEntryExt::V0,
    };
    env.host()
        .add_ledger_entry(&Rc::new(key), &Rc::new(entry), None)
        .unwrap();
    xdr::ScAddress::Account(id).try_into_val(env).unwrap()
}

fn lumens(env: &Env) -> Address {
    let create = xdr::HostFunction::CreateContract(xdr::CreateContractArgs {
        contract_id_preimage: xdr::ContractIdPreimage::Asset(xdr::Asset::Native),
        executable: xdr::ContractExecutable::StellarAsset,
    });
    let v = env.host().invoke_function(create).unwrap();
    v.try_into_val(env).unwrap()
}

struct Sea {
    v: V2,
    boat: Address,
    xlm: Address,
    owner: Address,
    crew: [Address; 3],
    passer_by: Address,
}

impl Sea {
    fn new() -> Self {
        let v = V2::armed();
        let env = &v.env;
        // As on the real networks: 0.5 XLM for each entry, two for the account.
        env.ledger().set_base_reserve(XLM as u32 / 2);
        Sea {
            boat: env.register(Lifeboat, ()),
            xlm: lumens(env),
            owner: ordinary(env, 70, 1_000 * XLM as i64),
            crew: [71, 72, 73].map(|s| ordinary(env, s, 10 * XLM as i64)),
            passer_by: ordinary(env, 74, 10 * XLM as i64),
            v,
        }
    }
    fn env(&self) -> &Env {
        &self.v.env
    }
    fn at(&self) -> LifeboatClient<'_> {
        LifeboatClient::new(self.env(), &self.boat)
    }
    fn has(&self, who: &Address) -> i128 {
        TokenClient::new(self.env(), &self.xlm).balance(who)
    }
    fn plan(&self) -> Plan {
        Plan {
            haven: self.v.acct.clone(),
            canaries: vec![self.env(), self.v.w.canary.clone()],
            crew: Vec::from_array(self.env(), self.crew.clone()),
            crew_needed: 2,
            reward_bps: 50,
        }
    }
    fn all(&self) -> Vec<Load> {
        self.load(i128::MAX)
    }
    fn load(&self, amount: i128) -> Vec<Load> {
        let token = self.xlm.clone();
        vec![self.env(), Load { token, amount }]
    }
    fn until(&self) -> u32 {
        self.v.w.now() + 170 * DAYS
    }
    /// Calls the lifeboat with a real signature by each of `who`.
    fn signed(
        &self,
        who: &[(&Address, u8)],
        func: &str,
        args: Vec<Val>,
        calls: std::vec::Vec<xdr::SorobanAuthorizedInvocation>,
    ) -> Result<(), LifeboatError> {
        let w = &self.v.w;
        let entries: std::vec::Vec<_> = who
            .iter()
            .map(|(a, seed)| {
                let call = w.invocation(&self.boat, func, &args, calls.clone());
                w.entry_for(a, call, |payload| {
                    let key = Ed::new(*seed);
                    let sig = AccountSignature {
                        public_key: key.pk(self.env()),
                        signature: key.sign(self.env(), payload),
                    };
                    vec![self.env(), sig].into_val(self.env())
                })
            })
            .collect();
        let r = w.submit(&entries, &self.boat, func, args);
        r.map(|_| ())
            .map_err(|e| e.unwrap().try_into().expect("an error of the lifeboat"))
    }
    /// The owner signs once, for the plan and for the allowances in it.
    fn board_with(&self, plan: &Plan, loads: &Vec<Load>) -> Result<(), LifeboatError> {
        let (env, until) = (self.env(), self.until());
        let args = (self.owner.clone(), plan.clone(), loads.clone(), until);
        let approve = |l: Load| {
            let args = (self.owner.clone(), self.boat.clone(), l.amount, until);
            let args = args.into_val(env);
            self.v.w.invocation(&l.token, "approve", &args, std::vec![])
        };
        let calls = loads.iter().map(approve).collect();
        self.signed(&[(&self.owner, 70)], "board", args.into_val(env), calls)
    }
    fn board(&self, plan: &Plan) -> Result<(), LifeboatError> {
        self.board_with(plan, &self.all())
    }
    fn evacuate(&self, loads: &Vec<Load>) -> Result<(), LifeboatError> {
        self.at()
            .try_evacuate(&self.owner, loads, &self.passer_by)
            .map(|_| ())
            .map_err(|e| e.unwrap())
    }
    fn distress(&self, who: &[usize]) -> Result<(), LifeboatError> {
        let mut list = Vec::new(self.env());
        let mut keys = std::vec::Vec::new();
        for i in who {
            list.push_back(self.crew[*i].clone());
            keys.push((&self.crew[*i], 71 + *i as u8));
        }
        let args = (self.owner.clone(), list).into_val(self.env());
        self.signed(&keys, "distress", args, std::vec![])
    }
    fn leave(&self) -> Result<(), LifeboatError> {
        let args = (self.owner.clone(),).into_val(self.env());
        self.signed(&[(&self.owner, 70)], "leave", args, std::vec![])
    }
}

#[test]
fn a_stranger_saves_a_sleeping_owner_after_the_trip() {
    let s = Sea::new();
    s.board(&s.plan()).unwrap();
    // All a stranger has to know stands in the contract.
    let boat = s.at().boat(&s.owner).unwrap();
    assert_eq!(boat.plan, s.plan());
    assert_eq!(
        (boat.tokens, boat.until),
        (vec![s.env(), s.xlm.clone()], s.until())
    );
    assert_eq!(s.evacuate(&s.load(XLM)), Err(LifeboatError::Calm));
    let haven = s.has(&s.v.acct);
    s.v.w.trip_canary();
    assert_eq!(
        s.at().alarm(&s.owner),
        Alarm::CanaryTripped(s.v.w.canary.clone())
    );
    // Everything above the reserve of one lumen, and nothing if it's more.
    let too_much = s.load(1_000 * XLM);
    let r = s.at().try_evacuate(&s.owner, &too_much, &s.passer_by);
    assert!(r.is_err());
    s.evacuate(&s.load(999 * XLM)).unwrap();
    let reward = 999 * XLM * 50 / 10_000;
    let told = Saved {
        owner: s.owner.clone(),
        token: s.xlm.clone(),
        amount: 999 * XLM - reward,
        reward,
        rescuer: s.passer_by.clone(),
    };
    let told = told.to_xdr(s.env(), &s.boat);
    let events = s.env().events().all().filter_by_contract(&s.boat);
    assert_eq!(events.events().last(), Some(&told));
    assert_eq!(s.has(&s.owner), XLM);
    assert_eq!(s.has(&s.v.acct) - haven, 999 * XLM - reward);
    assert_eq!(s.has(&s.passer_by) - 10 * XLM, reward);
}

/// A reward that can't be paid must not keep the money in danger.
#[test]
fn a_rescuer_who_cannot_be_paid_still_rescues() {
    let s = Sea::new();
    s.board(&s.plan()).unwrap();
    s.v.w.trip_canary();
    let before = s.has(&s.v.acct);
    // No such account exists, and the reward is too small to open one.
    let id = Ed::new(99).pk(s.env()).to_array();
    let key = xdr::PublicKey::PublicKeyTypeEd25519(xdr::Uint256(id));
    let nobody = xdr::ScAddress::Account(xdr::AccountId(key));
    let nobody: Address = nobody.try_into_val(s.env()).unwrap();
    s.at().evacuate(&s.owner, &s.load(10 * XLM), &nobody);
    assert_eq!(s.has(&s.v.acct) - before, 10 * XLM);
    assert_eq!(s.has(&s.owner), 990 * XLM);
}

/// For a lost key, or an attack that no canary caught.
#[test]
fn the_crew_can_call_distress_and_earns_nothing_by_it() {
    let s = Sea::new();
    s.board(&s.plan()).unwrap();
    assert_eq!(s.distress(&[0]), Err(LifeboatError::NotEnoughCrew));
    assert_eq!(s.distress(&[0, 0]), Err(LifeboatError::NotEnoughCrew));
    assert_eq!(s.evacuate(&s.load(XLM)), Err(LifeboatError::Calm));
    s.distress(&[0, 2]).unwrap();
    assert_eq!(s.at().alarm(&s.owner), Alarm::Distress);
    s.evacuate(&s.load(10 * XLM)).unwrap();
    assert_eq!(s.has(&s.passer_by), 10 * XLM, "no reward");
    assert_eq!(s.has(&s.owner), 990 * XLM);
    // A false alarm: the owner takes it back.
    s.board(&s.plan()).unwrap();
    assert_eq!(s.evacuate(&s.load(XLM)), Err(LifeboatError::Calm));
}

#[test]
fn distress_needs_real_crew_who_really_sign() {
    let s = Sea::new();
    let mut plan = s.plan();
    plan.crew = vec![s.env(), s.crew[0].clone(), s.crew[1].clone()];
    s.board(&plan).unwrap();
    assert_eq!(s.distress(&[0, 2]), Err(LifeboatError::NotCrew));
    let two = vec![s.env(), s.crew[0].clone(), s.crew[1].clone()];
    assert!(s.at().try_distress(&s.owner, &two).is_err(), "unsigned");
    plan.crew = vec![s.env()];
    plan.crew_needed = 0;
    s.board(&plan).unwrap();
    assert_eq!(s.distress(&[]), Err(LifeboatError::NotEnoughCrew));
}

#[test]
fn nobody_boards_or_leaves_for_the_owner() {
    let s = Sea::new();
    let (all, until) = (s.all(), s.until());
    assert!(s.at().try_board(&s.owner, &s.plan(), &all, &until).is_err());
    assert_eq!(s.evacuate(&s.load(XLM)), Err(LifeboatError::NotAboard));
    s.board(&s.plan()).unwrap();
    assert!(s.at().try_leave(&s.owner).is_err());
    s.distress(&[0, 1]).unwrap();
    s.leave().unwrap();
    assert_eq!(s.at().boat(&s.owner), None);
    assert_eq!(s.evacuate(&s.load(XLM)), Err(LifeboatError::NotAboard));
    assert_eq!(s.leave(), Err(LifeboatError::NotAboard));
    // An old distress call doesn't come aboard again.
    s.board(&s.plan()).unwrap();
    assert_eq!(s.at().alarm(&s.owner), Alarm::Calm);
}

#[test]
fn a_haven_is_an_existing_contract() {
    let s = Sea::new();
    let nowhere = Address::generate(s.env());
    for haven in [s.crew[0].clone(), nowhere, s.boat.clone(), s.xlm.clone()] {
        let plan = Plan { haven, ..s.plan() };
        assert_eq!(s.board(&plan), Err(LifeboatError::BadHaven));
    }
}

#[test]
fn every_limit_of_a_plan() {
    let s = Sea::new();
    let env = s.env();
    let try_it = |f: &dyn Fn(&mut Plan)| {
        let mut p = s.plan();
        f(&mut p);
        s.board(&p)
    };
    let bad = Err(LifeboatError::InvalidPlan);
    let canaries = |n: u32| {
        let mut l = Vec::new(env);
        for i in 0..n {
            l.push_back(register_canary(env, &Ed::new(80 + i as u8), &s.xlm));
        }
        l
    };
    let crew = |n: u32| {
        let mut l = Vec::new(env);
        (0..n).for_each(|_| l.push_back(Address::generate(env)));
        l
    };
    assert_eq!(try_it(&|p| p.canaries = canaries(MAX_CANARIES)), Ok(()));
    assert_eq!(try_it(&|p| p.canaries = canaries(MAX_CANARIES + 1)), bad);
    assert_eq!(try_it(&|p| p.crew = crew(MAX_CREW)), Ok(()));
    assert_eq!(try_it(&|p| p.crew = crew(MAX_CREW + 1)), bad);
    assert_eq!(try_it(&|p| p.crew_needed = 3), Ok(()));
    assert_eq!(try_it(&|p| p.crew_needed = 4), bad);
    assert_eq!(try_it(&|p| p.crew_needed = 0), bad);
    assert_eq!(try_it(&|p| p.crew.set(1, s.crew[0].clone())), bad);
    assert_eq!(try_it(&|p| p.crew.set(1, s.owner.clone())), bad);
    assert_eq!(try_it(&|p| p.reward_bps = 100), Ok(()));
    assert_eq!(try_it(&|p| p.reward_bps = 101), bad);
    // Either alone is enough, but with neither the boat could never leave.
    assert_eq!(try_it(&|p| p.canaries = vec![env]), Ok(()));
    let nobody = |p: &mut Plan| {
        p.crew = vec![env];
        p.crew_needed = 0;
    };
    assert_eq!(try_it(&nobody), Ok(()));
    let nothing = |p: &mut Plan| {
        nobody(p);
        p.canaries = vec![env];
    };
    assert_eq!(try_it(&nothing), bad);
    // Something that is no canary, and one that is no longer alive.
    let odd = |p: &mut Plan| p.canaries = vec![env, s.xlm.clone()];
    assert_eq!(try_it(&odd), Err(LifeboatError::CanaryNotAlive));
    s.v.w.trip_canary();
    assert_eq!(try_it(&|_| {}), Err(LifeboatError::CanaryNotAlive));
}

#[test]
fn loads_are_positive_and_few() {
    let s = Sea::new();
    s.board(&s.plan()).unwrap();
    s.v.w.trip_canary();
    let bad = Err(LifeboatError::InvalidAmount);
    for n in [0, -1, i128::MAX] {
        assert_eq!(s.evacuate(&s.load(n)), bad);
    }
    let many = |n: u32| {
        let mut l = Vec::new(s.env());
        (0..n).for_each(|_| l.append(&s.load(XLM)));
        l
    };
    assert_eq!(s.evacuate(&many(0)), bad);
    assert_eq!(s.evacuate(&many(MAX_LOADS + 1)), bad);
    assert_eq!(s.evacuate(&many(MAX_LOADS)), Ok(()));
    // Too small to share: all of it arrives.
    let before = s.has(&s.passer_by);
    assert_eq!(s.evacuate(&s.load(199)), Ok(()));
    assert_eq!(s.has(&s.passer_by), before);
    assert_eq!(s.evacuate(&s.load(200)), Ok(()));
    assert_eq!(s.has(&s.passer_by), before + 1);

    let s = Sea::new();
    let board = |l: &Vec<Load>| s.board_with(&s.plan(), l);
    let mut l = s.load(0);
    assert_eq!(board(&l), Err(LifeboatError::InvalidAmount));
    l = s.load(1);
    (1..MAX_LOADS).for_each(|_| l.append(&s.load(1)));
    assert_eq!(board(&l), Ok(()));
    l.append(&s.load(1));
    assert_eq!(board(&l), Err(LifeboatError::InvalidPlan));
}

/// A plan has to outlive the allowance it comes with.
#[test]
fn a_plan_is_kept_for_half_a_year() {
    let s = Sea::new();
    s.board(&s.plan()).unwrap();
    let env = s.env();
    let ttl = || {
        env.as_contract(&s.boat, || {
            let name = |n: &str| soroban_sdk::Symbol::new(env, n);
            let p = env.storage().persistent();
            let plan = p.get_ttl(&(name("Boat"), s.owner.clone()));
            let call = (name("Distress"), s.owner.clone());
            (plan, p.has(&call).then(|| p.get_ttl(&call)))
        })
    };
    assert_eq!(ttl(), (180 * DAYS, None));
    s.v.clocks(5, 149 * DAYS);
    s.at().keep_alive(&s.owner);
    assert_eq!(ttl().0, 31 * DAYS, "too early to pay again");
    s.v.clocks(5, 2 * DAYS);
    s.distress(&[0, 1]).unwrap();
    assert_eq!(ttl(), (180 * DAYS, Some(180 * DAYS)));
    assert_eq!(
        s.at().try_keep_alive(&s.passer_by),
        Err(Ok(LifeboatError::NotAboard))
    );
}
