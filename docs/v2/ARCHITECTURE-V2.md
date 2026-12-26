# QuantaSwitch v2 — ARCHITECTURE-V2.md

The contract-level and service-level design for v2. It builds on the v1 code in the repository (`contracts/quanta-account`, `quantum-canary`, `quanta-factory`, `mldsa-verifier`, `canary-policy`; soroban-sdk `=30.1.0`) and on its 15 recorded decisions in `docs/DECISIONS.md`, which all remain in force unless stated.

---

## 1. Ground rules for v2

1. **v1 stays untouched and deployed.** Its proof (34 txs, 11 attacks) remains valid. v2 is a new account Wasm, a new factory and new contracts, with their own deployments and proof rows (`proof.json` gets a `v2` section).
2. **Every v1 invariant (I1–I9) still holds in v2.** New invariants J1–J12 are added (`THREAT-MODEL-V2.md`).
3. **Default is pinned.** v2 accounts are born pinned. Following a release ring is opt-in (Release Guard).
4. **Tightening is instant, loosening is delayed.** This is the one rule every new function obeys.
5. **Two clocks.** Every delay is `Delay { secs: u64, min_ledgers: u32 }` and satisfied only when both have elapsed (`env.ledger().timestamp()` and `sequence()`), because CAP-88 allows several ledgers per second.

---

## 2. Component map

```mermaid
flowchart TB
  subgraph Contracts["Soroban contracts (testnet)"]
    ACC2["quanta-account v2<br/>(v1 core + Rescue Vault + Ladder + Epochs + Freeze + Release mode)"]
    HAVEN["haven account<br/>(quanta-account v2, cold profile)"]
    REG["release-registry<br/>(owns CAP-85 tags; no admin)"]
    FAC2["quanta-factory v2<br/>(pinned or ExternalRef deploy, deploy_pair)"]
    INC["incident-registry<br/>(Compromise Attestations)"]
    CAN["quantum-canary (v1, reused)"]
    SAC["SACs (XLM, USDC…)"]
  end
  subgraph Services
    WT["watchtower v2<br/>(queue, haven, freeze, registry, G-account events)"]
    SEN["Sentinel<br/>(anomaly model → freeze / sweep / pin only)"]
    KEEP["TTL keeper (CAP-78)"]
    DAR["DAR runner (CI)"]
    SEP45["SEP-45 reference server"]
  end
  FAC2 -->|create_external_ref_contract / create_contract| ACC2
  FAC2 --> HAVEN
  ACC2 -->|ExternalRef(owner, tag)| REG
  ACC2 -->|is_tripped| CAN
  ACC2 -->|execute_queued / sweep| SAC
  SAC --> HAVEN
  ACC2 -->|file| INC
  WT --> ACC2
  WT --> REG
  SEN -->|freeze / sweep_to_haven / pin_if_policy_violated| ACC2
  KEEP -->|extend TTL: instance + tag + wasm| REG
  DAR -->|dar_report_hash| REG
```

---

## 3. New and changed types (in `contracts/shared` unless noted)

```rust
#[contracttype] #[repr(u32)]
pub enum Tier { Session = 0, Classical = 1, Owner = 2, Guardians = 3, BreakGlass = 4 }

#[contracttype] pub struct Delay { pub secs: u64, pub min_ledgers: u32 }
#[contracttype] pub struct Stamp { pub ts: u64, pub ledger: u32 }          // creation time, both clocks

// Signature envelope v2: epoch + expiry bound by the account itself
#[contracttype] pub struct QuantaSigV2 { pub epoch: u32, pub expires_at: u64, pub inner: QuantaSig }

// Rescue Vault
#[contracttype] pub struct QueuePolicy {           // per token
    pub token: Address,
    pub instant_per_period: i128,                  // = v1 SpendLimit, kept
    pub period: Delay,
    pub bands: Vec<(i128, Delay)>,                 // amount thresholds → delays (ascending)
    pub approve_threshold: i128,                   // approvals above this must be queued
}
#[contracttype] pub struct Queued {
    pub id: u64, pub token: Address, pub to: Address, pub amount: i128,
    pub kind: QueueKind,                           // Transfer | Approve{spender, expiration_ledger}
    pub tier: Tier, pub created: Stamp, pub unlock: Delay,
}
#[contracttype] pub struct PendingChange {         // haven, guardians, budget raise, release policy, follow
    pub id: u64, pub change: Change, pub tier: Tier, pub created: Stamp, pub delay: Delay,
}
#[contracttype] pub enum Change {
    Haven(Address), Guardians(GuardianSet), RaiseBudget(QueuePolicy),
    ReleasePolicy(ReleasePolicy), Follow(String /*ring*/), UnpinTo(BytesN<32>),
    AllowlistAdd(Address, Delay /*shorter delay for this destination*/),
}

// Freeze
#[contracttype] pub enum FreezeScope { Outflows, Admin, Sessions, All }
#[contracttype] pub struct Freeze { pub scope: FreezeScope, pub by: Tier /*or Sentinel*/, pub until: Stamp }

// Roles for helpers (not tiers)
#[contracttype] pub struct Role { pub who: Address, pub mask: u32 }   // FREEZE=1, SWEEP=2, BUMP_EPOCH=4, PIN=8

// Guardians v2
#[contracttype] pub enum GuardianSet {
    Open(Guardians),                                   // v1 struct
    Hidden { commitments: Vec<BytesN<32>>, threshold: u32, delay: Delay, max_classical: u32 },
}

// Release mode
#[contracttype] pub enum CodeMode { Pinned(BytesN<32>), Following(String /*ring*/) }
// ReleasePolicy: see RELEASE-GUARD.md §6

// Config v2 = v1 Config + these fields (additive; schema = 2)
pub struct ConfigV2Ext {
    pub schema: u32,
    pub epoch: u32,
    pub max_validity: Vec<(u32 /*class*/, u64 /*secs*/)>,
    pub haven: Option<Address>,
    pub freeze: Option<Freeze>,
    pub contested_until: Option<Stamp>,
    pub code: CodeMode,
    pub release_policy: Option<ReleasePolicy>,
    pub roles: Vec<Role>,
    pub next_id: u64,
}
```

### Storage layout

| Key | Storage | Notes |
|---|---|---|
| `Config` (v1) + `ConfigV2Ext` | instance | read on every auth; small |
| `QueuePolicy(token)` | persistent | per token |
| `Queued(id)` | persistent | TTL ≥ max unlock delay + margin |
| `QueueIndex` | instance | ids of live items (bounded, e.g. ≤ 32) |
| `Pending(id)`, `PendingIndex` | persistent / instance | config changes waiting |
| `Spent(token)` | persistent | instant-lane window (v1) |
| `Session(id)` | persistent | v1 |
| `Recovery` | persistent | v1, plus revealed hidden guardians |
| `Incidents` | — | live in `incident-registry`, not in the account |

---

## 4. `__check_auth` v2

```
fn __check_auth(env, payload, sig: QuantaSigV2, ctxs) -> Result<(), QuantaError>
  cfg = load (lazy-migrate schema 1 → 2 in memory; persisted on the first write)
  now = Stamp{ ts: env.ledger().timestamp(), ledger: env.ledger().sequence() }

  // 0. Envelope
  require sig.epoch == cfg.epoch                                   else StaleEpoch
  require now.ts ≤ sig.expires_at                                  else SignatureExpired
  class = classify(ctxs)            // v1 classes + Queue, Cancel, Tighten, Sweep, Freeze, ReleaseOps
  require sig.expires_at − now.ts ≤ cfg.max_validity(class)        else ValidityTooLong
  msg = sha256("QS2" ‖ payload ‖ be32(epoch) ‖ be64(expires_at))

  // 1. Freeze / contested gates (before crypto: cheap, precise errors)
  if frozen(cfg, now, class) or contested(cfg, now, class)        → Frozen

  // 2. v1 policy matrix (phase × class × signature kind), unchanged for v1 classes
  // 3. Ladder: for ladder-aware self-calls, read the `tier` argument from the context
  //    and require tier ≤ tier_of(sig.inner)                       else TierNotProvided
  // 4. Vault: a direct SAC/SEP-41 transfer from self above the instant budget → UseQueue
  //           approve above approve_threshold → UseQueue
  // 5. Crypto (v1): verify inner over `msg` (ed25519 / ML-DSA / session / WOTS)
  //    WOTS signs `msg` too, so break-glass is also epoch- and expiry-bound
  // 6. Book-keeping (v1 instant lane / session caps), TTL extension
```

**Classification additions:**
- `Queue`: self-call to `queue_transfer` / `queue_approve`.
- `Cancel`: `cancel_queued`, `cancel_pending`.
- `Tighten`: `freeze`, `bump_epoch`, `pin`, lowering budgets, adding canaries, moving the sunset earlier.
- `Loosen`: `propose_change` (any `Change`), `unfreeze`, `release_early`.
- `Sweep`: `sweep_to_haven`.
- An `ExternalRef` executable in a `CreateContract` context is parsed (CAP-85) and treated as Admin.

**Signature sufficiency for new classes** (pre-lockdown, Armed or later):

| Class | Allowed signatures |
|---|---|
| Queue | C (Armed only), P, C+P, S (if the session scope includes queueing for that token) |
| Cancel / Tighten / Sweep | any valid signature of tier ≥ creator tier (Cancel), or any tier (Tighten/Sweep) |
| Loosen | per the delay table (T1 never; T2 = P or C+P per v1 decision #2; T4 = WOTS for the listed changes) |
| Freeze / Sweep / BumpEpoch / Pin by a helper | the helper's own `require_auth()`, with its role mask checked in the function body |

---

## 5. New account functions

All return `Result<_, QuantaError>`. "Tier arg" means the caller passes `tier`, and `__check_auth` checks the signature provides it.

### Rescue Vault
| Function | Auth | Effect |
|---|---|---|
| `set_queue_policy(p: QueuePolicy, tier)` | Tighten → instant; loosening → becomes a `PendingChange::RaiseBudget` | per-token budgets/bands |
| `queue_transfer(token, to, amount, tier) -> u64` | Queue | creates `Queued` with the delay from bands (shorter for allowlisted `to`) |
| `queue_approve(token, spender, amount, exp_ledger, tier) -> u64` | Queue | same, for allowances |
| `cancel_queued(id, tier)` | Cancel (tier ≥ item.tier) | removes, emits `queue_cancelled` |
| `release_early(id, tier)` | Loosen (tier > item.tier, and a different signer kind than the creator's) | executes now |
| `execute_queued(id)` | **permissionless** after unlock, not frozen | `token.transfer(self, to, amount)` via the contract's own invoker auth |
| `propose_change(change, tier) -> u64` | Loosen | `PendingChange` with `delay(change, tier)` |
| `cancel_pending(id, tier)` | Cancel (tier ≥ creator) | — |
| `apply_pending(id)` | permissionless after delay | applies the change |
| `sweep_to_haven(tokens)` | any tier, Sentinel, or **anyone** if frozen/contested/locked down | full balances → haven; cancel the queue; revoke sessions; bump epoch |

### Revocation and freeze
| Function | Auth | Effect |
|---|---|---|
| `bump_epoch(tier)` | Tighten (any tier, Sentinel) | `epoch += 1` |
| `freeze(scope, tier)` | Tighten (tier ≥ T1, any single guardian, Sentinel); rate-limited per caller | `freeze_ttl` auto-expiry |
| `extend_freeze(approvers)` | guardian quorum or T2 | — |
| `unfreeze(tier)` | T2+ after a 1 h cool-down | — |
| `set_roles(roles, tier)` | adding roles = Loosen (delayed); removing = Tighten | helper roles |

### Guardians v2
| Function | Auth | Effect |
|---|---|---|
| `commit_guardians(set: GuardianSet::Hidden, tier)` | Loosen (7 d at T2, 1 d at T4) | hidden set |
| `recovery_initiate_v2(new_pq, new_bg, reveals: Vec<(Address, BytesN<32>)>)` | each revealed guardian authorizes (single entry via CAP-71 delegation when available) | v1 recovery semantics |
| `verify_guardian(addr) -> bool` (view) | — | CAP-68 executable check against `registry.approved_hashes()` |

### Release mode (see RELEASE-GUARD.md)
`follow(ring, tier)` (Loosen) · `pin(tier)` (Tighten, any tier/Sentinel) · `unpin_to(hash, tier)` (Loosen, approved hash only) · `set_release_policy(p, tier)` (stricter = instant, looser = delayed) · `pin_if_policy_violated()` (permissionless) · `code_mode()` (view).

### Views
`queue() -> Vec<Queued>` · `pending_changes()` · `at_risk_now() -> Vec<TokenRisk>` (v1 `quantum_at_risk` generalised) · `security_stage() -> u32` (0/1/2, rules in VISION §4) · `contested() -> Option<Stamp>`.

### New errors (appended after v1's 31 codes; codes are stable)
`UseQueue=32, QueueNotReady=33, QueueTierTooLow=34, QueueFull=35, StaleEpoch=36, SignatureExpired=37, ValidityTooLong=38, Frozen=39, FreezeRateLimited=40, NoHaven=41, PendingNotReady=42, TierNotProvided=43, NotHelper=44, ReleaseNotApproved=45, PolicyNotViolated=46, HashRevoked=47, SchemaUnsupported=48, Contested=49, GuardianNotVerified=50, RevealMismatch=51`.

### New events
`("qs2","queued")`, `("qs2","queue_cancelled")`, `("qs2","queue_executed")`, `("qs2","pending")`, `("qs2","pending_applied")`, `("qs2","pending_cancelled")`, `("qs2","swept")`, `("qs2","epoch")`, `("qs2","frozen")`, `("qs2","unfrozen")`, `("qs2","contested")`, `("qs2","pinned", reason)`, `("qs2","following", ring)`, `("qs2","stage", n)`.

---

## 6. Other contracts

### 6.1 `release-registry`
Full interface in `RELEASE-GUARD.md §4`. Implementation notes:
- Tags: `create_executable_tag("quanta-account/canary")`, `…/stable`. The tag entry is written only inside `activate` and `rollback`.
- The council is stored as addresses + threshold. Approvals are `member.require_auth()`. Verified PQ members are checked with CAP-68 at `rotate_council` time.
- Every state change emits an event, since tag writes don't emit per-instance events (CAP-85).

### 6.2 `quanta-factory` v2
- `deploy(salt, init, mode: CodeMode)` → `Pinned(hash)` uses `create_contract` with the hash. `Following(ring)` uses `create_external_ref_contract(self, registry, tag(ring), salt', ctor_args)`.
- `deploy_pair(salt, hot_init, haven_init)` deploys the hot account and its cold haven in one transaction and writes `haven` into the hot account's genesis config (no delay at birth).
- Keeps v1 decision #1: the address commits to the full init config.

### 6.3 `incident-registry`
`file(account, incident, tier)`: the account authorizes it, and the account's own `__check_auth` requires T2+ or a guardian quorum. Also `withdraw(id)`, `resolve(id, note)`, `incidents(account)`, `disputed(tx_hash) -> Option<id>`. No admin. See `SEP-DRAFT-compromise-attestation.md`.

### 6.4 Haven (cold profile of `quanta-account` v2)
Genesis: PostQuantum from birth, **no** Ed25519 key, no sessions allowed (`max_sessions = 0`), outflows always queued with ≥ 72 h, guardians hidden, break-glass required. Effectively a programmable cold wallet.

---

## 7. Services

| Service | v2 additions |
|---|---|
| **Watchtower** | Watches the queue, pending changes, freezes, contested state and the registry's `release_proposed/activated`; calls `pin_if_policy_violated()` for every follower during notice; G-account outflow alerts via CAP-67 events; gap-aware ingestion + state reconciliation (v1) |
| **Sentinel** | Feature extraction from events, an anomaly model per account, escalation ladder (alert → freeze outflows → freeze all + alert guardians); acts only with its role mask; every action carries a reason code |
| **TTL keeper** | Uses CAP-78 bounded TTL extensions for account instances, queue items, the registry tag entries and the referenced wasm. An archived tag would stop the whole ring |
| **DAR runner** | CI job: build old/new, assemble the corpus, replay in `soroban-env-host`, emit the report + hash |
| **Sponsor** | Unchanged strict-mode simulation (v1 decision #11). Adds an allowlist for the new functions; refuses to sponsor `follow` without a fresh user confirmation token |
| **SEP-45 server (reference)** | Lets a QuantaSwitch account sign in to a test anchor with ML-DSA |

---

## 8. SDK v2

- `QuantaSigV2` builder: epoch from `config()`, `expires_at = now + class_default`, signs `msg`, encodes ScVal. Uses CAP-71-02 address-bound credentials.
- `rescue.*`: `queue`, `cancel`, `sweep`, `freeze`, `bumpEpoch`, `itWasntMe()` (bump + freeze + cancel all + draft incident in one transaction where possible).
- `release.*`: `follow`, `pin`, `policy`, `pinIfViolated`, `pending()`, `verifyRelease(meta)` (rebuilds and compares the hash locally).
- `legacy.*`: `dormancyPlan(gAccount, months, to)` builds the CAP-21 `minSeqAge` transaction. `watchG(gAccount)` streams CAP-67 events.
- `delegation.*` (CAP-71-01): builds one authorization entry with nested delegated signers (guardian quorum, council).

---

## 9. Migration v1 → v2
- v1 accounts are immutable (no upgrade path by design). Migration = **move**: Radar's planner already moves balances. Add a "v1 → v2" plan: create a v2 account (+ haven) with the same PQ key and guardians, queue the transfers from v1 (v1 allowances apply), done.
- v2 accounts born pinned can later `follow` a ring. This is the first QuantaSwitch generation that never needs to move funds again for a fix.

---

## 10. Feasibility notes (to check first)
1. `soroban-sdk 30.1` wrappers for CAP-85 (`create_external_ref_contract`, `update_current_contract_executable_ref`, `create_executable_tag`), CAP-68 (`get_address_executable`) and CAP-71 (`delegate_account_auth`). If a wrapper is missing, call through the env API or the generated host-function bindings. Spike these first.
2. `__check_auth` reading the self-call's `tier` argument from `Context::Contract.args`: already done in v1 for other arguments, so it's low risk.
3. Contract-invoked `token.transfer(self → to)` from `execute_queued`: the contract's own invoker auth satisfies `self.require_auth()`. Confirm `__check_auth` is **not** called in that path (it shouldn't be) and that this path can't be reached from outside except through `execute_queued`.
4. Bounded queue (≤ 32 live items) keeps reads cheap.
5. ML-DSA cost unchanged. The extra sha256 for `msg` is negligible.
