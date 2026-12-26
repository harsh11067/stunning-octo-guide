//! Release Guard: who may change the code that accounts run, and what an
//! account does about a release it doesn't like. Runs the compiled contracts,
//! because following a tag only means something for real Wasm.

use crate::fails2;
use quanta_account_v2::{
    shared_v2::{can, CodeMode, Helper, ReleaseMeta, ReleasePolicy, Ring, When},
    Breaker, By, Change, QuantaAccountV2Client, Shield,
};
use quanta_factory_v2::{FactoryError, QuantaFactoryV2, QuantaFactoryV2Client};
use quanta_tests::{account_2_0, v2::*, wasm, CallResult, Ed, Pq};
use release_registry::{Council, RegistryError, ReleaseRegistry, ReleaseRegistryClient, Status};
use soroban_sdk::{
    testutils::{
        storage::{Instance as _, Persistent as _},
        Address as _, Ledger as _,
    },
    token::StellarAssetClient,
    vec, Address, BytesN, Error, IntoVal, String, Vec,
};

/// A council of three post-quantum accounts and two followers.
struct Guild {
    v: V2,
    reg: Address,
    council: std::vec::Vec<Address>,
    auditor: Address,
    a: Address,
    b: Address,
    v20: BytesN<32>,
    v30: BytesN<32>,
}

fn upload(v: &V2, name: &str) -> BytesN<32> {
    v.env.deployer().upload_contract_wasm(wasm(name).as_slice())
}

fn code(e: RegistryError) -> Option<Error> {
    Some(Error::from_contract_error(e as u32))
}

macro_rules! refuses {
    ($r:expr, $e:ident) => {
        assert_eq!($r.map(|_| ()).unwrap_err(), code(RegistryError::$e))
    };
}

impl Guild {
    fn new() -> Self {
        let v = V2::build(Some(&account_2_0()), |_, _| {});
        let env = &v.env;
        let v20 = env
            .deployer()
            .upload_contract_wasm(account_2_0().as_slice());
        let v30 = upload(&v, "quanta_account_v2");
        let council: std::vec::Vec<_> = (40..43u8)
            .map(|s| {
                deploy(
                    env,
                    Some(&account_2_0()),
                    &init(&v.w, &Pq::new(s)),
                    &Pq::new(s),
                )
            })
            .collect();
        let auditor = Address::generate(env);
        let args = (
            Council {
                members: vec![
                    env,
                    council[0].clone(),
                    council[1].clone(),
                    council[2].clone(),
                ],
                threshold: 3,
                emergency: 2,
            },
            v20.clone(),
            DAY,
        );
        let reg = env.register(ReleaseRegistry, args);
        let follower = |seed: u8, policy: ReleasePolicy| {
            let pq = Pq::new(seed);
            let mut i = init(&v.w, &pq);
            i.registry = Some(reg.clone());
            i.code = CodeMode::Following(Ring::Stable);
            i.release_policy = policy;
            i.helpers = vec![
                env,
                Helper {
                    who: v.helper.clone(),
                    can: can::PIN,
                },
            ];
            let f = QuantaFactoryV2Client::new(env, &env.register(QuantaFactoryV2, (v20.clone(),)));
            let salt = BytesN::from_array(env, &[seed; 32]);
            let at = f.predict(&salt, &i);
            assert_eq!(f.deploy(&salt, &i, &pq.pop(env, &at)), at);
            at
        };
        let a = follower(50, ReleasePolicy::any(env));
        let strict = ReleasePolicy {
            min_notice_secs: 14 * DAY,
            auditors: vec![env, auditor.clone()],
            min_auditors: 1,
            require_rollback_safe: true,
            max_deny_to_allow: 0,
        };
        let b = follower(51, strict);
        Guild {
            reg,
            council,
            auditor,
            a,
            b,
            v20,
            v30,
            v,
        }
    }

    fn registry(&self) -> ReleaseRegistryClient<'_> {
        ReleaseRegistryClient::new(&self.v.env, &self.reg)
    }
    fn running(&self, who: &Address) -> BytesN<32> {
        let c = QuantaAccountV2Client::new(&self.v.env, who).code();
        c.wasm.unwrap()
    }
    fn meta(&self, hash: &BytesN<32>) -> ReleaseMeta {
        let env = &self.v.env;
        let h = BytesN::from_array(env, &[1; 32]);
        ReleaseMeta {
            version: String::from_str(env, "3.0.0"),
            wasm_hash: hash.clone(),
            git_commit: BytesN::from_array(env, &[1; 20]),
            attestation: h.clone(),
            rebuild_hash: hash.clone(),
            spec_diff_hash: h.clone(),
            dar_report_hash: h,
            deny_to_allow: 0,
            rollback_safe: true,
            notes_uri: String::from_str(env, "https://example.invalid/3.0.0"),
        }
    }

    /// A call to the registry signed with ML-DSA by council members.
    fn by(&self, who: &[usize], func: &str, args: Vec<soroban_sdk::Val>) -> CallResult {
        let entries: std::vec::Vec<_> = who
            .iter()
            .map(|i| {
                let key = Pq::new(40 + *i as u8);
                self.v
                    .w
                    .entry_with(&self.council[*i], &self.reg, func, &args, |p| {
                        self.v
                            .sign_as(K::P(&key), p, 0, self.v.now() + 60)
                            .into_val(&self.v.env)
                    })
            })
            .collect();
        self.v.w.submit(&entries, &self.reg, func, args)
    }
    fn members(&self, who: &[usize]) -> Vec<Address> {
        let mut l = Vec::new(&self.v.env);
        who.iter()
            .for_each(|i| l.push_back(self.council[*i].clone()));
        l
    }
    fn propose(&self, ring: Ring, meta: ReleaseMeta) -> u32 {
        let args = (ring, meta, self.council[0].clone()).into_val(&self.v.env);
        self.by(&[0], "propose", args).unwrap();
        self.registry().count()
    }
    fn approve(&self, id: u32, who: &[usize]) {
        for i in who {
            let args = (id, self.council[*i].clone()).into_val(&self.v.env);
            self.by(&[*i], "approve", args).unwrap();
        }
    }
    fn audit(&self, id: u32) {
        self.registry().mock_all_auths().approve(&id, &self.auditor);
        self.v.env.set_auths(&[]);
    }
    fn anyone(&self, func: &str, id: u32) -> CallResult {
        let args = (id,).into_val(&self.v.env);
        self.v.w.submit(&[], &self.reg, func, args)
    }
    /// Takes `hash` through the canary ring and its soak.
    fn soak(&self, hash: &BytesN<32>) {
        let id = self.propose(Ring::Canary, self.meta(hash));
        self.approve(id, &[0, 1, 2]);
        self.anyone("schedule", id).unwrap();
        self.v.advance(3 * DAY);
        self.anyone("activate", id).unwrap();
        self.v.advance(7 * DAY);
    }
    /// Puts `meta` on the stable ring up to its notice period.
    fn schedule(&self, meta: ReleaseMeta, audited: bool) -> u32 {
        self.soak(&meta.wasm_hash);
        let id = self.propose(Ring::Stable, meta);
        self.approve(id, &[0, 1, 2]);
        if audited {
            self.audit(id);
        }
        self.anyone("schedule", id).unwrap();
        id
    }
    fn on(&self, who: &Address, func: &str, args: Vec<soroban_sdk::Val>) -> CallResult {
        self.v.w.submit(&[], who, func, args)
    }
    fn react(&self, who: &Address) -> CallResult {
        self.on(who, "pin_if_policy_violated", vec![&self.v.env])
    }
}

#[test]
fn one_activation_moves_every_follower_and_no_pinned_account() {
    let g = Guild::new();
    let id = g.schedule(g.meta(&g.v30), true);
    for x in [&g.a, &g.b, &g.v.acct] {
        assert_eq!(g.running(x), g.v20);
    }
    refuses!(g.anyone("activate", id), NoticeNotOver);
    g.v.advance(14 * DAY - 1);
    refuses!(g.anyone("activate", id), NoticeNotOver);
    fails2!(g.react(&g.b), PolicyNotViolated);
    g.v.advance(1);
    g.anyone("activate", id).unwrap();
    assert_eq!(
        (g.running(&g.a), g.running(&g.b)),
        (g.v30.clone(), g.v30.clone())
    );
    assert_eq!(g.running(&g.v.acct), g.v20, "pinned");
    let c = QuantaAccountV2Client::new(&g.v.env, &g.a);
    assert_eq!(c.code().version, String::from_str(&g.v.env, "3.0.0"));
    assert_eq!(g.registry().release(&id).unwrap().status, Status::Active);
    refuses!(g.anyone("activate", id), WrongStage);
}

/// The way every account that is already out there gets version 3: its state
/// stays, and nothing changes until the owner raises the shield.
#[test]
fn an_account_born_on_version_2_raises_its_shield_after_the_update() {
    let g = Guild::new();
    let v = &g.v;
    let env = &v.env;
    let c = QuantaAccountV2Client::new(env, &g.a);
    let before = c.config();
    let id = g.schedule(g.meta(&g.v30), true);
    g.v.advance(14 * DAY);
    g.anyone("activate", id).unwrap();
    assert_eq!((c.config(), c.shield()), (before, None));
    assert_eq!(c.breaker(), Breaker::NONE);
    // The follower was born with ML-DSA only, from `Pq::new(50)`.
    let key = Pq::new(50);
    let call = |to: &Address, func: &str, args: Vec<soroban_sdk::Val>| {
        let sign = |payload: &[u8; 32]| {
            let cfg = c.config();
            v.sign_as(K::P(&key), payload, cfg.owner_epoch, v.now() + 60)
                .into_val(env)
        };
        let e = v.w.entry_with(&g.a, to, func, &args, sign);
        v.w.submit(&[e], to, func, args)
    };
    StellarAssetClient::new(env, &v.token())
        .mock_all_auths()
        .mint(&g.a, &50);
    env.set_auths(&[]);
    let pay = || (g.a.clone(), v.thief.clone(), 10i128).into_val(env);
    call(&v.token(), "transfer", pay()).unwrap();
    let s = Shield {
        known_only: true,
        trip_percent: 0,
        trip_count: 0,
        witness: vec![env],
        landing: false,
        guardian_code: vec![env],
    };
    let args = (By::Owner, Change::Shield(s)).into_val(env);
    call(&g.a, "propose", args).unwrap();
    assert!(call(&v.token(), "transfer", pay()).is_err());
    assert_eq!(v.balance(&v.thief), 10);
}

/// The council itself is hacked. The strict account needs nobody's help.
#[test]
fn an_account_pins_itself_before_a_release_it_would_refuse() {
    let g = Guild::new();
    let id = g.schedule(g.meta(&g.v30), false);
    fails2!(g.react(&g.a), PolicyNotViolated);
    g.react(&g.b).unwrap();
    fails2!(g.react(&g.b), PolicyNotViolated);
    g.v.advance(14 * DAY);
    g.anyone("activate", id).unwrap();
    assert_eq!(g.running(&g.a), g.v30);
    assert_eq!(g.running(&g.b), g.v20);
    let cfg = QuantaAccountV2Client::new(&g.v.env, &g.b).config();
    assert_eq!(cfg.code, CodeMode::Pinned);
}

#[test]
fn each_policy_rule_counts() {
    let break_it: [fn(&mut ReleaseMeta); 2] =
        [|m| m.rollback_safe = false, |m| m.deny_to_allow = 1];
    for f in break_it {
        let g = Guild::new();
        let mut meta = g.meta(&g.v30);
        f(&mut meta);
        g.schedule(meta, true);
        g.react(&g.b).unwrap();
    }
}

#[test]
fn approvals_close_when_the_notice_starts() {
    let g = Guild::new();
    let id = g.schedule(g.meta(&g.v30), false);
    g.v.env.mock_all_auths();
    let r = g.registry().try_approve(&id, &g.auditor);
    assert_eq!(r, Err(Ok(RegistryError::WrongStage)));
}

/// An auditor listed twice in a policy is still one auditor.
#[test]
fn approvals_count_each_approver_once() {
    let g = Guild::new();
    let id = g.propose(Ring::Canary, g.meta(&g.v30));
    g.audit(id);
    let who = vec![&g.v.env, g.auditor.clone(), g.auditor.clone(), g.a.clone()];
    assert_eq!(g.registry().approvals(&id, &who), 1);
}

#[test]
fn the_council_needs_its_full_threshold() {
    let g = Guild::new();
    g.soak(&g.v30);
    let id = g.propose(Ring::Stable, g.meta(&g.v30));
    g.approve(id, &[0, 1]);
    g.audit(id); // an auditor's approval is not a council vote
    refuses!(g.anyone("schedule", id), NotEnoughApprovals);
    let twice = (id, g.council[0].clone()).into_val(&g.v.env);
    refuses!(g.by(&[0], "approve", twice), Duplicate);
    g.approve(id, &[2]);
    g.anyone("schedule", id).unwrap();
    let outsider = (Ring::Stable, g.meta(&g.v30), g.v.acct.clone()).into_val(&g.v.env);
    refuses!(g.by(&[0], "propose", outsider), NotCouncil);
}

#[test]
fn stable_code_must_have_soaked_on_canary() {
    let g = Guild::new();
    let id = g.propose(Ring::Stable, g.meta(&g.v30));
    g.approve(id, &[0, 1, 2]);
    refuses!(g.anyone("schedule", id), SoakNotMet);
    let c = g.propose(Ring::Canary, g.meta(&g.v30));
    g.approve(c, &[0, 1, 2]);
    g.anyone("schedule", c).unwrap();
    g.v.advance(3 * DAY);
    g.anyone("activate", c).unwrap();
    g.v.advance(7 * DAY - 1);
    refuses!(g.anyone("schedule", id), SoakNotMet);
    g.v.advance(1);
    g.anyone("schedule", id).unwrap();
}

#[test]
fn a_rollback_is_instant_but_only_one_step_and_needs_two() {
    let g = Guild::new();
    let id = g.schedule(g.meta(&g.v30), true);
    let back = |who: &[usize]| {
        let args = (Ring::Stable, g.members(who)).into_val(&g.v.env);
        g.by(who, "rollback", args)
    };
    refuses!(back(&[0, 1]), NothingToRollBack);
    g.v.advance(14 * DAY);
    g.anyone("activate", id).unwrap();
    refuses!(back(&[0]), NotEnoughApprovals);
    let twice = (Ring::Stable, g.members(&[1, 1])).into_val(&g.v.env);
    refuses!(g.by(&[1], "rollback", twice), Duplicate);
    back(&[0, 1]).unwrap();
    assert_eq!(g.running(&g.a), g.v20);
    refuses!(back(&[0, 1]), NothingToRollBack);
}

#[test]
fn revoked_code_reaches_nobody() {
    let g = Guild::new();
    let id = g.schedule(g.meta(&g.v30), true);
    let args = (g.v30.clone(), g.members(&[0, 1, 2])).into_val(&g.v.env);
    g.by(&[0, 1, 2], "revoke", args).unwrap();
    // Even the account that accepts anything refuses it now.
    g.react(&g.a).unwrap();
    g.v.advance(14 * DAY);
    refuses!(g.anyone("activate", id), Revoked);
    let args = (id, g.members(&[0, 1])).into_val(&g.v.env);
    g.by(&[0, 1], "cancel", args).unwrap();
    assert!(g.registry().scheduled(&Ring::Stable).is_none());
    assert!(!g.registry().is_approved(&g.v30));
    let key = Pq::new(51);
    let args = (By::Owner, Change::UnpinTo(g.v30.clone())).into_val(&g.v.env);
    let e = g.v.w.entry_with(&g.b, &g.b, "propose", &args, |p| {
        let s = g.v.sign_as(K::P(&key), p, 0, g.v.now() + 60);
        s.into_val(&g.v.env)
    });
    fails2!(
        g.v.w.submit(&[e], &g.b, "propose", args),
        ReleaseNotApproved
    );
}

#[test]
fn a_pinned_account_moves_only_by_its_own_delayed_choice() {
    let g = Guild::new();
    let id = g.schedule(g.meta(&g.v30), false);
    g.react(&g.b).unwrap();
    let key = Pq::new(51);
    let own = |func: &str, args: Vec<soroban_sdk::Val>| {
        let e = g.v.w.entry_with(&g.b, &g.b, func, &args, |p| {
            let s = g.v.sign_as(K::P(&key), p, 0, g.v.now() + 60);
            s.into_val(&g.v.env)
        });
        g.v.w.submit(&[e], &g.b, func, args)
    };
    let to = |c: Change| (By::Owner, c).into_val(&g.v.env);
    // Not active yet, so not approved for anyone.
    g.v.advance(14 * DAY);
    g.anyone("activate", id).unwrap();
    own("propose", to(Change::UnpinTo(g.v30.clone()))).unwrap();
    own("propose", to(Change::Follow(Ring::Canary))).unwrap();
    let apply = |id: u64| g.on(&g.b, "apply_pending", (id,).into_val(&g.v.env));
    fails2!(apply(1), PendingNotReady);
    g.v.advance(14 * DAY);
    apply(1).unwrap();
    assert_eq!(g.running(&g.b), g.v30);
    apply(2).unwrap();
    let c = QuantaAccountV2Client::new(&g.v.env, &g.b);
    assert_eq!(c.code().mode, CodeMode::Following(Ring::Canary));
}

#[test]
fn a_helper_can_pin_but_not_unpin() {
    let g = Guild::new();
    g.v.env.mock_all_auths();
    let c = QuantaAccountV2Client::new(&g.v.env, &g.a);
    let by = By::Helper(g.v.helper.clone());
    c.pin(&by);
    assert_eq!(c.code().mode, CodeMode::Pinned);
    assert!(c.try_pin(&by).is_err());
    assert!(c.try_propose(&by, &Change::Follow(Ring::Stable)).is_err());
}

#[test]
fn a_council_is_post_quantum_or_it_is_not_seated() {
    let g = Guild::new();
    let env = &g.v.env;
    env.mock_all_auths();
    let council = |members: &[&Address], threshold, emergency| {
        let mut m = Vec::new(env);
        members.iter().for_each(|a| m.push_back((*a).clone()));
        Council {
            members: m,
            threshold,
            emergency,
        }
    };
    let (a, b, c) = (&g.council[0], &g.council[1], &g.council[2]);
    let try_it = |x: Council| {
        g.registry()
            .try_rotate_council(&x, &g.members(&[0, 1, 2]))
            .map_err(|e| e.unwrap())
    };
    let classic = &g.v.w.guardians[0].0;
    use RegistryError::*;
    // Armed: it still has an Ed25519 key. The others aren't v2 accounts at all.
    assert_eq!(
        try_it(council(&[a, b, &g.v.acct], 2, 2)),
        Err(NotPostQuantum)
    );
    assert_eq!(try_it(council(&[a, b, classic], 2, 2)), Err(NotPostQuantum));
    assert_eq!(
        try_it(council(&[a, b, &g.v.thief], 2, 2)),
        Err(NotPostQuantum)
    );
    assert_eq!(try_it(council(&[a, a], 2, 2)), Err(Duplicate));
    assert_eq!(try_it(council(&[a, b], 1, 1)), Err(InvalidCouncil));
    assert_eq!(try_it(council(&[a, b], 2, 1)), Err(InvalidCouncil));
    assert_eq!(try_it(council(&[a, b], 3, 2)), Err(InvalidCouncil));
    assert_eq!(try_it(council(&[a, b, c], 2, 3)), Err(InvalidCouncil));
    try_it(council(&[a, b], 2, 2)).unwrap().unwrap();
    g.v.advance(30 * DAY - 1);
    assert_eq!(g.registry().try_seat_council(), Err(Ok(NoticeNotOver)));
    g.v.advance(1);
    g.registry().seat_council();
    assert_eq!(g.registry().council().members.len(), 2);
    assert_eq!(g.registry().try_seat_council(), Err(Ok(NotFound)));
    assert_eq!(
        g.registry()
            .try_revoke(&g.v30, &g.members(&[1, 2]))
            .map_err(|e| e.unwrap()),
        Err(NotCouncil)
    );
}

/// Nine members at most, each of them on code that this registry vouches for.
#[test]
fn a_council_is_small_and_runs_approved_code() {
    let g = Guild::new();
    let env = &g.v.env;
    let member = |seed: u8, code: std::vec::Vec<u8>| {
        let key = Pq::new(seed);
        deploy(env, Some(&code), &init(&g.v.w, &key), &key)
    };
    let try_it = |members: &Vec<Address>| {
        let council = Council {
            members: members.clone(),
            threshold: 2,
            emergency: 2,
        };
        let args = (council, g.members(&[0, 1, 2])).into_val(env);
        g.by(&[0, 1, 2], "rotate_council", args)
    };
    let mut many = g.members(&[0, 1, 2]);
    (60..66).for_each(|s| many.push_back(member(s, account_2_0())));
    try_it(&many).unwrap();
    assert_eq!(g.registry().next_council().unwrap().council.members, many);
    many.push_back(member(66, account_2_0()));
    refuses!(try_it(&many), InvalidCouncil);

    let mut newer = g.members(&[0]);
    newer.push_back(member(67, wasm("quanta_account_v2")));
    refuses!(try_it(&newer), NotPostQuantum);
    g.soak(&g.v30);
    try_it(&newer).unwrap();
    let args = (g.v30.clone(), g.members(&[0, 1, 2])).into_val(env);
    g.by(&[0, 1, 2], "revoke", args).unwrap();
    refuses!(try_it(&newer), NotPostQuantum);
}

#[test]
fn a_release_can_be_called_off_before_it_is_scheduled() {
    let g = Guild::new();
    assert_eq!(g.registry().day_secs(), DAY);
    let id = g.propose(Ring::Canary, g.meta(&g.v30));
    let args: Vec<soroban_sdk::Val> = (id, g.members(&[0, 1])).into_val(&g.v.env);
    g.by(&[0, 1], "cancel", args.clone()).unwrap();
    assert_eq!(g.registry().release(&id).unwrap().status, Status::Cancelled);
    refuses!(g.by(&[0, 1], "cancel", args), WrongStage);
}

/// Code that a rollback brought back has to soak like any other.
#[test]
fn a_rollback_starts_a_new_soak() {
    let g = Guild::new();
    g.soak(&g.v30);
    let args = (Ring::Canary, g.members(&[0, 1])).into_val(&g.v.env);
    g.by(&[0, 1], "rollback", args).unwrap();
    let ring = g.registry().ring(&Ring::Canary);
    assert_eq!(ring.wasm, g.v20);
    assert_eq!(ring.since, When::after(&g.v.env, 7 * DAY));
}

/// If the tag were archived, every account that follows it would stop.
#[test]
fn anyone_can_keep_the_registry_alive_for_months() {
    let g = Guild::new();
    let env = &g.v.env;
    env.mock_all_auths();
    const DAYS: u32 = 17_280;
    // New entries live a little longer than a day at first.
    env.ledger()
        .with_mut(|l| l.min_persistent_entry_ttl = 20_000);
    let pass = |days: u32| g.v.clocks(5, days * DAYS);
    let of = |key: soroban_sdk::Val| {
        env.as_contract(&g.reg, || env.storage().persistent().get_ttl(&key))
    };
    let instance = || env.as_contract(&g.reg, || env.storage().instance().get_ttl());
    let tag = |r: Ring| env.as_contract(&g.reg, || env.executable_refs().get_ttl(&r.tag(env)));
    let all = || [instance(), tag(Ring::Canary), tag(Ring::Stable)];

    assert_eq!(all(), [120 * DAYS; 3]);
    pass(89);
    g.registry().keep_alive();
    assert_eq!(all(), [31 * DAYS; 3], "too early to pay again");
    pass(2);
    g.registry().keep_alive();
    assert_eq!(all(), [120 * DAYS; 3]);

    pass(91);
    let id = g
        .registry()
        .propose(&Ring::Canary, &g.meta(&g.v30), &g.council[0]);
    g.registry().approve(&id, &g.auditor);
    let name = |s: &str| soroban_sdk::Symbol::new(env, s);
    assert_eq!(of((name("Release"), id).into_val(env)), 120 * DAYS);
    let approval = (name("Approval"), id, g.auditor.clone());
    assert_eq!(of(approval.into_val(env)), 120 * DAYS);
    assert_eq!(all(), [120 * DAYS, 29 * DAYS, 29 * DAYS]);
}

#[test]
fn one_release_at_a_time_and_only_for_its_ring() {
    let g = Guild::new();
    g.schedule(g.meta(&g.v30), true);
    let id = g.propose(Ring::Stable, g.meta(&g.v30));
    g.approve(id, &[0, 1, 2]);
    refuses!(g.anyone("schedule", id), RingBusy);
    let s = g.registry().scheduled(&Ring::Stable).unwrap();
    assert_eq!(s.notice_secs, 14 * DAY);
    assert_ne!(s.activates, When::PAST);
    assert!(g.registry().scheduled(&Ring::Canary).is_none());
    refuses!(g.anyone("schedule", 99), NotFound);
    g.on(&g.reg, "keep_alive", vec![&g.v.env]).unwrap();
}

#[test]
fn only_the_registry_can_move_the_tag() {
    // Nothing but `write_tag` sets a tag, and only from three places.
    let src = include_str!("../../../release-registry/src/lib.rs");
    assert_eq!(src.matches("executable_refs()\n        .set").count(), 0);
    assert_eq!(src.matches("executable_refs().set(").count(), 1);
    assert_eq!(src.matches(" write_tag(&env").count(), 3);
    for word in ["fn upgrade", "update_current_contract", "admin("] {
        assert!(!src.contains(word), "{word}");
    }
}

// ---- factory ----------------------------------------------------------------

#[test]
fn every_birth_keeps_the_factory_alive_for_months() {
    let v = V2::from_wasm();
    let env = &v.env;
    let code = upload(&v, "quanta_account_v2");
    let at = env.register(QuantaFactoryV2, (code,));
    let f = QuantaFactoryV2Client::new(env, &at);
    let birth = |seed: u8| {
        let key = Pq::new(seed);
        let (salt, mut i) = (BytesN::from_array(env, &[seed; 32]), init(&v.w, &key));
        i.classical_sunset = None;
        f.deploy(&salt, &i, &key.pop(env, &f.predict(&salt, &i)));
        env.as_contract(&at, || env.storage().instance().get_ttl())
    };
    const DAYS: u32 = 17_280;
    assert_eq!(birth(1), 120 * DAYS);
    v.clocks(5, 89 * DAYS);
    assert_eq!(birth(2), 31 * DAYS, "too early to pay again");
    v.clocks(5, 2 * DAYS);
    assert_eq!(birth(3), 120 * DAYS);
}

#[test]
fn a_pair_is_born_together_or_not_at_all() {
    let g = Guild::new();
    let env = &g.v.env;
    let f = QuantaFactoryV2Client::new(env, &env.register(QuantaFactoryV2, (g.v20.clone(),)));
    assert_eq!(f.account_wasm(), g.v20);
    let salt = BytesN::from_array(env, &[3; 32]);
    let (hot_key, cold_key) = (Pq::new(60), Pq::new(61));
    let cold = init(&g.v.w, &cold_key);
    let cold_at = f.predict(&salt, &cold);
    let mut hot = init(&g.v.w, &hot_key);
    hot.classical = Some(Ed::new(62).pk(env));
    let deploy = |hot: &_| {
        let at = f.predict(&salt, hot);
        let r = f.try_deploy_pair(
            &salt,
            hot,
            &hot_key.pop(env, &at),
            &cold,
            &cold_key.pop(env, &cold_at),
        );
        (at, r)
    };
    let (_, r) = deploy(&hot);
    assert_eq!(r, Err(Ok(FactoryError::HavenMismatch)));
    assert!(!cold_at.exists());
    hot.haven = Some(cold_at.clone());
    let (at, r) = deploy(&hot);
    assert_eq!(r, Ok(Ok((at.clone(), cold_at.clone()))));
    let c = QuantaAccountV2Client::new(env, &at);
    assert_eq!(c.config().haven, Some(cold_at));
    // The address commits to everything, so nobody can take it with less.
    hot.day_secs = 10;
    assert_ne!(f.predict(&salt, &hot), at);
}

#[test]
fn following_needs_a_registry() {
    let g = Guild::new();
    let env = &g.v.env;
    let f = QuantaFactoryV2Client::new(env, &env.register(QuantaFactoryV2, (g.v20.clone(),)));
    let key = Pq::new(60);
    let mut i = init(&g.v.w, &key);
    i.code = CodeMode::Following(Ring::Stable);
    let salt = BytesN::from_array(env, &[3; 32]);
    let pop = key.pop(env, &f.predict(&salt, &i));
    assert_eq!(
        f.try_deploy(&salt, &i, &pop),
        Err(Ok(FactoryError::NoRegistry))
    );
}

#[test]
fn a_registry_clock_has_limits() {
    let v = V2::armed();
    let none = Council {
        members: vec![&v.env],
        threshold: 2,
        emergency: 2,
    };
    for (day, council) in [(9u64, none.clone()), (86_401, none.clone()), (100, none)] {
        let hash = BytesN::from_array(&v.env, &[1; 32]);
        let r = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
            v.env.register(ReleaseRegistry, (council, hash, day))
        }));
        assert!(r.is_err());
    }
}
