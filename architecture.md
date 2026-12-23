# QuantaSwitch — architecture.md

This is the system design: components, contract storage and APIs, the authorization matrix, sequence flows, cost model, threat model and deployment. Names here are canonical. `readme.md`, `tests.md` and `frontend.md` use the same ones.

---

## 1. System map

```mermaid
flowchart LR
  subgraph Client["Client (browser / CLI)"]
    APP["Web app<br/>(Cherenkov UI)"]
    CLI["quanta CLI"]
    SDK["@quantaswitch/sdk<br/>keys · auth entries · ScVal · re-simulate"]
    VAULT["Key vault<br/>passkey PRF → HKDF → ML-DSA seed<br/>WOTS break-glass sheet"]
  end

  subgraph Services["Off-chain services"]
    SPONSOR["Sponsor relayer<br/>(fee payer, Ed25519 hot key, tiny float)"]
    WATCH["Watchtower<br/>gap-aware events · canary sync · TTL keeper · alerts"]
    RADAR["Radar<br/>scanner · migration planner · exposure index"]
  end

  subgraph Stellar["Stellar testnet / mainnet"]
    FACT["quanta-factory"]
    ACC["quanta-account (C...)<br/>__check_auth state machine"]
    CAN["quantum-canary (Ed25519 NUMS)"]
    CANP["quantum-canary-p256 (optional)"]
    DEMO["demo-canary (known key, SIMULATION)"]
    SAC["Stellar Asset Contracts (XLM, USDC…)"]
    OZ["Any OZ smart account<br/>+ mldsa-verifier + canary-policy"]
  end

  subgraph Data["Data sources"]
    RPC["Stellar RPC (getEvents, getLedgerEntries, simulate, send)"]
    HZN["Horizon (balances, signers, flags)"]
    HUB["Hubble / BigQuery (network snapshot)"]
  end

  APP --> SDK
  CLI --> SDK
  SDK --> VAULT
  SDK -->|signed auth entries| SPONSOR
  SPONSOR -->|tx| RPC
  RPC --> ACC
  ACC -->|is_tripped| CAN
  ACC -->|is_tripped| CANP
  ACC --> SAC
  FACT -->|deploy| ACC
  OZ -->|can_enforce reads| CAN
  WATCH --> RPC
  WATCH -->|sync_canaries / extend_ttl| ACC
  RADAR --> HZN
  RADAR --> RPC
  RADAR --> HUB
  APP --> RADAR
  APP --> WATCH
```

### Repository layout

```
quantaswitch/
├─ contracts/                      # Rust, soroban-sdk = "=30.x" (pin exact at scaffold)
│  ├─ quanta-account/              # custom account (P0)
│  ├─ quantum-canary/              # Ed25519 NUMS canary (P0)
│  ├─ quantum-canary-p256/         # secp256r1 NUMS canary (P1)
│  ├─ quanta-factory/              # deterministic deploy + registry (P0)
│  ├─ oz-adapter/                  # mldsa-verifier + canary-policy for OZ accounts (P1)
│  └─ shared/                      # types, errors, WOTS verifier, encoding helpers
├─ packages/
│  ├─ sdk/                         # @quantaswitch/sdk (TS)
│  ├─ cli/                         # quanta CLI
│  ├─ sponsor/                     # fee-payer relayer (Node/Hono)
│  ├─ watchtower/                  # event ingest + actions + alerts
│  └─ radar/                       # scanner, planner, exposure index
├─ app/                            # web (Vite + React 19 + r3f) — see frontend.md
├─ scripts/
│  ├─ derive-nums.ts               # reproduces canary target keys
│  ├─ deploy.ts                    # deploy all contracts, write deployments.json
│  ├─ demo.ts                      # full ceremony + attacks → proof.json
│  └─ exposure-index.sql           # Hubble query
├─ vectors/                        # ML-DSA KAT + interop vectors, WOTS vectors
├─ proof.json                      # contract IDs + tx hashes (generated)
└─ docs/                           # these .md files, LAZARUS-RFC.md, BENCHMARKS.md
```

---

## 2. `quanta-account` — the custom account

### 2.1 Design choice: custom account first, OZ adapter second
- **Primary:** a self-contained `CustomAccountInterface` implementation. The phase state machine is the product, and it is clearer (and easier for judges to audit) as one contract than as a web of OZ context rules.
- **Secondary (P1):** the canary and ML-DSA verification also ship as OZ-compatible plugins (`mldsa-verifier`, `canary-policy`). Any existing OZ smart account gets canary protection without migrating. Note: OZ external-signer key data is capped at **256 bytes**, so the verifier follows the pattern proven by mldsa-smart-account-demo: `key_data = sha256(pubkey)`, and the pubkey travels inside `sig_data`.

### 2.2 Types

```rust
#[contracttype] pub enum Phase { Classical, Armed, Hybrid, PostQuantum }

#[contracttype] pub enum PqAlg { MlDsa44, MlDsa65, MlDsa87 }
// sizes (FIPS 204): 44 → pk 1312 / sig 2420 · 65 → pk 1952 / sig 3309 · 87 → pk 2592 / sig 4627

#[contracttype] pub enum LockdownReason {
    CanaryTripped(Address),   // which canary
    Sunset,                   // classical_sunset_ledger passed
    OwnerPanic,               // PQ-signed
    GuardianPanic,            // threshold guardians
}

#[contracttype] pub struct PqKeyRef { alg: PqAlg, pk_hash: BytesN<32> }   // sha256(pk)

#[contracttype] pub struct Config {
    phase: Phase,
    classical: Option<BytesN<32>>,          // Ed25519 owner key; None after finalize
    pq: Option<PqKeyRef>,
    breakglass_root: Option<BytesN<32>>,    // WOTS public-key root (P1)
    canaries: Vec<Address>,                 // ≤ 4
    classical_sunset: Option<u32>,          // ledger sequence
    allowance: Allowance,                   // classical spend cap in Armed
    min_hybrid_ledgers: u32,                // dwell time before finalize
    lockdown: Option<LockdownReason>,
    version: u32,
}

#[contracttype] pub struct Allowance { per_period: i128, period_ledgers: u32, spent: i128, window_start: u32 }

#[contracttype] pub struct Guardians { members: Vec<Address>, threshold: u32, delay_ledgers: u32 }

#[contracttype] pub struct RecoveryRequest {
    new_pq: PqKeyRef, new_breakglass_root: Option<BytesN<32>>,
    approvals: Vec<Address>, execute_after: u32, nonce: u64,
}

#[contracttype] pub struct SessionKey {
    pk: BytesN<32>,                 // Ed25519 (P1: also secp256r1/WebAuthn)
    contracts: Vec<Address>,        // allowed targets (e.g. USDC SAC)
    cap_per_period: i128, period_ledgers: u32,
    spent: i128, window_start: u32,
    expires_at: u32,
    classical: bool,                // revoked automatically under lockdown
}

// The Signature type passed to __check_auth
#[contracttype] pub enum QuantaSig {
    Classical(BytesN<64>),
    Pq(PqSig),
    Hybrid(BytesN<64>, PqSig),
    Session(u32 /*key id*/, BytesN<64>),
    BreakGlass(WotsSig),
}
#[contracttype] pub struct PqSig { pk: Bytes, sig: Bytes }      // lengths checked per alg
#[contracttype] pub struct WotsSig { chains: Vec<BytesN<32>> }  // 67 × 32 bytes (w = 16)
```

### 2.3 Storage layout

| Key | Storage | Why |
|---|---|---|
| `Config` | instance | Read on every auth. One entry keeps the footprint small |
| `Guardians` | instance | Small, read on recovery |
| `Recovery` | persistent | Optional, rare |
| `Session(u32)` | persistent | Many possible, independent TTLs |
| `SessionCount` | instance | id allocator |

**Why store `sha256(pk)` and not the pk:** a 1952-byte pk in instance storage inflates every read and the rent. The pk is supplied with each PQ signature (it is in the tx anyway) and checked against the hash. Same pattern as the OZ external-signer limit.

**TTL:** the instance TTL is extended on every successful `__check_auth` up to a threshold. The watchtower also calls `extend_ttl`, so a dormant-but-armed account never archives (state archival is a real failure mode for "set and forget" security).

### 2.4 `__check_auth` algorithm

```
fn __check_auth(env, payload: Hash<32>, sig: QuantaSig, ctxs: Vec<Context>) -> Result<(), Err>
  cfg = load Config
  now = env.ledger().sequence()

  // 1. Latch any lockdown that is now due (cheap, writes once)
  if cfg.lockdown.is_none():
      if cfg.classical_sunset ≤ now           → cfg.lockdown = Sunset
      if sig uses a classical component:
          for c in cfg.canaries: if canary(c).is_tripped() → cfg.lockdown = CanaryTripped(c)
      persist if changed

  // 2. Classify what is being authorized
  class = classify(ctxs, self_address)   // Admin | Spend(amount, token, target) | Other
  //   Admin  = any Context::Contract where contract == self, or CreateContract*
  //   Spend  = SAC/SEP-41 transfer/approve/burn with from == self (amount parsed)
  //   Other  = any other contract call (treated like Spend with amount = ∞ for policy)

  // 3. Verify the signature components that are present
  //    (every verification traps on failure → whole tx fails)
  match sig:
    Classical(s)        → require cfg.classical; ed25519_verify(classical, payload, s)
    Pq(p)               → require sha256(p.pk) == cfg.pq.pk_hash; ml_dsa_<alg>_verify(p.pk, payload, p.sig, CTX)
    Hybrid(s, p)        → both of the above
    Session(id, s)      → load session; not expired; ed25519_verify(session.pk, payload, s)
    BreakGlass(w)       → wots_verify(cfg.breakglass_root, payload, w)

  // 4. Policy: is this signature *sufficient* for this class in this phase?
  require sufficient(cfg.phase, cfg.lockdown, class, sig_kind)   // matrix §2.5
  // 5. Book-keeping
  if sig is Classical in Armed and class is Spend: charge allowance (reject over cap)
  if sig is Session: check target ∈ session.contracts; charge session cap (reject over)
  if sig is BreakGlass: require class == Admin(breakglass_rotate) only
  extend instance TTL
  Ok(())
```

`CTX = b"quantaswitch-v1"`. The signature payload already binds network ID, nonce, expiry ledger and the whole invocation tree. The context adds protocol domain separation, so a QuantaSwitch PQ key can never be confused with a signature made for another wallet. Signers and contract must use the same context (Stellar docs).

**Replay:** the Soroban host enforces per-address nonces and `signature_expiration_ledger` on every auth entry. Old signed entries can't be replayed. After `finalize_migration`, classical signatures fail at step 3 because `cfg.classical` is `None`.

### 2.5 Sufficiency matrix

`C` = Classical, `P` = Pq, `C+P` = Hybrid, `S` = Session, `B` = BreakGlass, `—` = rejected.

<!-- This table is parsed by contracts/tests/tests/suite/matrix.rs. -->

| Phase \ class | Spend ≤ allowance | Spend > allowance / Other | Admin | `breakglass_rotate` |
|---|---|---|---|---|
| Classical | C | C | C | C |
| Armed | C, S, S*, P, C+P | P, C+P | C+P | C+P, B |
| Hybrid | C+P, S, S* | C+P | C+P | C+P, B |
| PostQuantum | P, S* | P | P | P, B |
| Lockdown | P, C+P, S* | P, C+P | P, C+P | P, C+P, B |

`S` = Ed25519 session, `S*` = ML-DSA session. Whether a session survives lockdown follows from its key type, not from a flag. Guardian recovery functions are authorized by the guardians themselves, in every phase from Armed on. **Admin under lockdown drops the C requirement** because C is presumed forgeable. `C+P` stays valid there, since it contains a valid P (once the classical key is deleted it fails with `NoClassicalKey`).

### 2.6 Public functions (all `self.require_auth()` unless stated)

| Function | Class | Effect |
|---|---|---|
| `__constructor(init: InitConfig)` | — | Sets classical pk, phase `Classical`, optional canaries |
| `arm(pq: PqKeyRef, pop_pk: Bytes, pop_sig: Bytes, canaries, sunset, allowance, guardians)` | Admin | **Proof of possession:** verifies `pop_sig` over `"QS-ARM" ‖ self ‖ pk_hash` with `pop_pk`, and checks `sha256(pop_pk) == pq.pk_hash`. Phase → `Armed` |
| `begin_migration()` | Admin (C+P) | → `Hybrid`, records `hybrid_since` |
| `finalize_migration()` | Admin (C+P) | requires `now ≥ hybrid_since + min_hybrid_ledgers`. Deletes `classical`. → `PostQuantum` |
| `rotate_pq(new: PqKeyRef, pop_pk, pop_sig)` | Admin (needs the current P) | Replace the PQ key, with PoP for the new one |
| `set_guardians(g: Guardians)` | Admin | — |
| `add_session(s: SessionKey) -> u32` / `revoke_session(id)` | Admin | — |
| `set_canaries(v)` / `set_sunset(l)` | Admin | Sunset may only move **earlier** after arming (monotone) |
| `panic_lockdown()` | Admin (P) | `OwnerPanic` |
| `lift_owner_panic()` | Admin (P) | Only for `OwnerPanic`, after `delay_ledgers`. Canary/sunset lockdowns are permanent |
| `recovery_initiate(new_pq, new_bg, approvers: Vec<Address>)` | **guardians:** each approver `require_auth()`, count ≥ threshold | creates `RecoveryRequest`, `execute_after = now + delay`. Emits `recovery_initiated` |
| `recovery_veto()` | Admin, P or B only | Clears the request. Emits `recovery_vetoed` |
| `recovery_execute()` | **permissionless** after delay | Installs the new PQ key (+ break-glass root). Phase → `PostQuantum` if lockdown, else unchanged. Emits `recovery_executed` |
| `guardian_panic(approvers)` | guardians threshold | `GuardianPanic` lockdown |
| `breakglass_rotate(new_pq, new_bg_root)` | B only | One-time key use. **Must** install a fresh break-glass root |
| `sync_canaries()` | **permissionless** | Latches lockdown if any subscribed canary is tripped. The watchtower calls it for every account |
| `config() -> Config`, `phase()`, `quantum_at_risk() -> i128` | view | `quantum_at_risk` = remaining classical allowance + Σ live classical session caps × remaining periods |

### 2.7 Events (topics → data)

`("qs","armed") → (pk_hash, alg, sunset)` · `("qs","phase") → (from, to)` · `("qs","lockdown") → reason` · `("qs","recovery_initiated") → (new_pk_hash, execute_after)` · `("qs","recovery_vetoed")` · `("qs","recovery_executed") → new_pk_hash` · `("qs","session_added") → (id, cap, expires_at)` · `("qs","session_revoked") → id` · `("qs","breakglass_used") → new_root` · `("qs","allowance_spent") → (amount, remaining)`.

### 2.8 Errors

`NotArmed`, `WrongPhase`, `InsufficientSignature`, `PqKeyMismatch`, `BadPqLength`, `NoClassicalKey`, `AllowanceExceeded`, `SessionExpired`, `SessionScope`, `SessionCapExceeded`, `HybridDwellNotMet`, `RecoveryNotReady`, `RecoveryNone`, `NotEnoughGuardians`, `DuplicateGuardian`, `BreakGlassScope`, `BreakGlassReused`, `SunsetNotMonotone`, `PermanentLockdown`. Crypto failures surface as host `Error(Crypto, InvalidInput)`. The SDK maps both to typed TS errors.

---

## 3. `quantum-canary`

```rust
#[contracttype] pub enum CanaryStatus { Alive, Tripped(u32 /*ledger*/, Address /*claimant*/) }

pub fn __constructor(env, target_pk: BytesN<32>, label: String, nums_msg: Bytes, bounty_token: Address)
pub fn fund(env, from: Address, amount: i128)              // from.require_auth(); anyone
pub fn message_for(env, claimant: Address) -> Bytes        // "QSCANARY/v1" ‖ network_id ‖ self ‖ claimant.to_xdr()
pub fn trip(env, claimant: Address, sig: BytesN<64>)       // ed25519_verify(target_pk, message_for(claimant), sig) — traps if invalid
                                                           // status = Tripped; transfer full bounty to claimant; emit ("canary","tripped")
pub fn is_tripped(env) -> bool
pub fn status(env) -> CanaryStatus
pub fn info(env) -> (BytesN<32>, String, Bytes, i128)      // target, label, NUMS message, bounty
```

- **No admin, no upgrade, no pause.** Immutability is the feature.
- **Front-running:** the message includes `claimant`, so a copied signature only pays the original claimant.
- **`trip` needs no auth from `claimant`** (the signature is the authorization). Bounty goes to `claimant`.
- **NUMS derivation** (`scripts/derive-nums.ts`): `hash_to_curve` suite `edwards25519_XMD:SHA-512_ELL2_RO_` (RFC 9380), DST `QUANTASWITCH-CANARY-V1_XMD:SHA-512_ELL2_RO_`, msg = the string stored in `nums_msg`. The output point is cofactor-cleared by the suite and encoded as 32 bytes. Anyone can verify `target_pk` from `nums_msg` with `@noble/curves`.
- **`quantum-canary-p256`** (P1): same contract using `secp256r1_verify(pk65, sha256(message), sig)` and a P-256 NUMS point (`P256_XMD:SHA-256_SSWU_RO_`). It protects passkey-based sessions: a P-256 break trips it.
- **`demo-canary`:** identical bytecode deployed with a *known* key derived from the public string `"QUANTASWITCH DEMO — THIS KEY IS PUBLIC"`. `label` = `"SIMULATION"`. A demo run deploys a fresh one each time (a tripped canary stays tripped forever).

---

## 4. `quanta-factory`

```rust
pub fn deploy(env, salt: BytesN<32>, init: InitConfig) -> Address   // deterministic: address = f(factory, salt)
pub fn predict(env, salt: BytesN<32>) -> Address
pub fn count(env) -> u32
// event ("factory","account_created") → (address, salt)
```
`salt = sha256(pq_pk_hash ‖ classical_pk)`, so the C-address is known (and fundable) before deployment. The factory stores the `quanta-account` wasm hash and has no admin after construction.

---

## 5. Break-glass: WOTS over SHA-256 (P1)

- Parameters: n = 32 bytes, w = 16, message digits ℓ1 = 64, checksum digits ℓ2 = 3, **ℓ = 67 chains**. Signature = 67 × 32 = **2144 bytes**.
- Chain function with domain separation (simplified WOTS+ without bitmasks, as in the "WOTS-T" style): `F(i, j, x) = sha256("QSW" ‖ root_id ‖ u8(i) ‖ u8(j) ‖ x)`.
- Sign `m = payload (32 bytes)` → base-16 digits d₀…d₆₃ + checksum digits. Signature element i = Fᵈⁱ(skᵢ).
- Verify: apply F a further (15 − dᵢ) times per chain to get pkᵢ. `root' = sha256(pk₀ ‖ … ‖ pk₆₆)`. Require `root' == breakglass_root`.
- Worst case ≤ 67 × 15 = **1005 sha256 calls**. Measure on Day 0. If it exceeds the CPU budget, fall back to **Lamport** (256 hashes plus one big hash, ~16 KB signature).
- **One-time:** using it requires installing a new root in the same call (`breakglass_rotate`), so reuse is structurally impossible.
- Secret derivation: `skᵢ = HKDF-SHA256(bg_seed, info = "qs-wots" ‖ i)`. `bg_seed` (32 bytes) prints as 24 BIP-39 words on the break-glass sheet. It is a different seed from the ML-DSA seed.

---

## 6. Off-chain services

### 6.1 `@quantaswitch/sdk`

```ts
const qs = await QuantaSwitch.connect({ network: "testnet", rpcUrl, sponsorUrl });
const pq = await PqKey.fromSeed(seed32, "ml-dsa-65");     // @noble/post-quantum ml_dsa65
const acct = await qs.factory.deploy({ classical: edKey.publicKey, pq });
await acct.arm({ pq, canaries: [CANARY_ED, CANARY_P256], sunset: dateToLedger("2030-01-01"),
                 allowance: { perPeriod: 1000n * XLM, periodLedgers: DAY }, guardians });
await acct.transfer(USDC, to, 5n * USDC_UNIT, { signer: "session:0" });
await acct.beginMigration();      // C + P
await acct.finalizeMigration();   // C + P, after dwell
```

Internals:
1. Simulate in **record** mode → get the `SorobanAuthorizationEntry` for the account.
2. Set nonce and expiration (`latest + 60` ledgers by default). Build `HashIdPreimage::envelopeTypeSorobanAuthorization` → `payload = sha256(xdr)`.
3. Sign with the needed signers → encode `QuantaSig` as the `ScVal` the contract expects (`Vec[Symbol("Hybrid"), BytesN<64>, Map{pk, sig}]`).
4. **Re-simulate with the signed entry** (mandatory for ML-DSA, Stellar docs) → use those resources and fees.
5. Hand the entry to the sponsor, or submit with the user's own fee account.

Typed errors map contract error codes. `explain(entry)` returns a human-readable invocation tree for **clear signing**: the UI shows *what* you are about to authorize, not a hash.

### 6.2 Sponsor relayer
- `POST /v1/submit { authEntries: base64[], invocation }` → builds the tx with its own G source, re-simulates, submits, returns the hash.
- Abuse limits: per-account fee budget per day, IP rate limit, allowlist of target contracts (factory, quanta-accounts, SACs, canaries).
- The hot key holds only a fee float. **Quantum note:** forging the sponsor's key steals at most that float. It can't authorize anything for a user account.
- Alternative: OpenZeppelin Relayer (Stellar-supported). Keep the interface identical so either works.

### 6.3 Watchtower
- **Gap-aware ingestion:** before each `getEvents` page, call `getHealth`. If the saved cursor is older than `oldestLedger`, raise **GAP**, never silently clamp. Then **reconcile from state**: `getLedgerEntries` on each account's instance (`Config`, `Recovery`) so a missed `recovery_initiated` is still detected. A missed recovery event = an unvetoed hijack, so this matters for security, not just analytics.
- Page until the cursor reaches `latestLedger`. Never stop on "N empty pages".
- **Actions (all permissionless):** on `("canary","tripped")` → call `sync_canaries()` on every registered account (batched). Extend instance TTL for accounts near expiry. On a phase change, record an audit entry.
- **Alerts:** webhook / Telegram / email on `recovery_initiated` (with the veto deadline), `lockdown`, `allowance_spent > 80%`, sunset within 30 days, TTL low, canary bounty change.
- Store: SQLite (dev) / Postgres (hosted).

### 6.4 Radar
- **Scanner** (`GET /scan/:address`): decode the strkey (G/C/M/W). For G: Horizon `/accounts/:id` → signers + weights, thresholds, balances, flags, `last_modified_time`. Verdict = `EXPOSED` (the pubkey is the address; every signer is Ed25519). For C: read the instance. If it's a quanta-account, report phase, lockdown, canaries and quantum-at-risk; otherwise `UNKNOWN CONTRACT ACCOUNT`.
- **Migration planner:** for each balance produce steps:
  - Native XLM → `SAC(native).transfer(G, C, balance − reserves − fee buffer)`.
  - Credit asset → ensure the SAC is deployed (anyone can deploy it) → `transfer`. If the issuer has `AUTH_REQUIRED`, flag: the issuer must authorize the contract balance.
  - Offers, LP shares, claimable balances, data entries, sponsorships → "manual: close/withdraw first", with a link.
  - Output a dry-run with simulated fees, then executable steps (signed by the G key, today's classical key; that's fine before lockdown).
  - **2027 mode (Stage 2 CAP):** in-place `set_options(add PQ signer) → master weight 0`. Same UI, different strategy.
- **Exposure Index:** `scripts/exposure-index.sql` on SDF's public Hubble dataset (BigQuery `crypto-stellar.crypto_stellar`, `accounts_current` etc. — verify table names at build time). Metrics: total XLM in G-accounts (all exposed by construction), **dormant exposed** (no activity ≥ 1 / 2 / 5 years), concentration (top 100 / 1000), accounts using only pre-auth/hash-x signers with master weight 0 (rare edge cases), count of QuantaSwitch accounts (factory events), value protected. Output is a dated `exposure-YYYY-MM-DD.json`. The UI always shows the snapshot date and query hash.

---

## 7. Key flows (sequence)

### 7.1 Arm
```mermaid
sequenceDiagram
  participant U as User (browser)
  participant V as Key vault
  participant S as SDK
  participant R as Sponsor
  participant F as quanta-factory
  participant A as quanta-account
  U->>V: passkey touch (PRF)
  V-->>S: ML-DSA-65 keypair (seed via HKDF)
  S->>S: pop_sig = ML-DSA.sign("QS-ARM"‖A‖H(pk))
  S->>R: deploy(salt, init) + arm(...) auth entries (classical sig)
  R->>F: tx (simulate → re-simulate signed → send)
  F->>A: __constructor
  A->>A: arm: verify PoP, store H(pk), canaries, sunset, guardians
  A-->>U: event armed (tx hash → Proof Ledger)
```

### 7.2 Canary trip → lockdown
```mermaid
sequenceDiagram
  participant X as Claimant (whoever broke Ed25519)
  participant C as quantum-canary
  participant W as Watchtower
  participant A as every quanta-account
  X->>C: trip(claimant, sig over message_for(claimant))
  C->>C: ed25519_verify(NUMS_pk, msg, sig) ✓
  C-->>X: bounty transferred
  C-->>W: event canary.tripped
  W->>A: sync_canaries() (permissionless, batched)
  A->>A: lockdown = CanaryTripped
  Note over A: Even without W: the next classical-signed auth<br/>reads is_tripped() and latches lockdown itself
```

### 7.3 Guardian recovery with veto window
```mermaid
sequenceDiagram
  participant G1 as Guardian 1
  participant G2 as Guardian 2
  participant A as quanta-account
  participant W as Watchtower
  participant O as Owner
  G1->>A: recovery_initiate(new_pq, …, [G1,G2]) (both require_auth)
  A-->>W: recovery_initiated(execute_after)
  W-->>O: "Recovery started. Veto before ledger N"
  alt Owner still has P or B
    O->>A: recovery_veto() → cleared
  else delay passes
    G1->>A: recovery_execute() (anyone)
    A->>A: install new PQ key
  end
```

---

## 8. Cost and size model (measure on Day 0; record in `BENCHMARKS.md`)

| Auth mode | Bytes added to tx (approx.) | Host verifications |
|---|---|---|
| Classical | 64 | 1 × ed25519 |
| Pq (ML-DSA-65) | 1952 + 3309 = **5261** | 1 × sha256(1952 B) + 1 × ML-DSA-65 |
| Hybrid | 5325 | both |
| Session | 64 (+ storage write for spent) | 1 × ed25519 |
| BreakGlass (WOTS) | 2144 | ≤ 1005 × sha256 + 1 |
| Arm (with PoP) | ≈ 5.3 KB + config | ML-DSA × 1 (PoP) + classical auth |
| Recovery initiate (2 PQ guardians) | ≈ 10.5 KB | 2 × ML-DSA in the guardians' own `__check_auth` |

Rules: re-simulate after signing (always). Record CPU instructions, memory bytes, read/write bytes and the fee for each row. If ML-DSA-65 + canary cross-calls exceed comfortable limits, the SDK offers ML-DSA-44 (smaller, NIST category 2). Strongroom ships 44 on the same host functions, so it is known to work.

---

## 9. Threat model

| # | Threat | Mitigation | Residual |
|---|---|---|---|
| T1 | CRQC forges Ed25519 of an **Armed** account | Admin needs C+P → can't re-key. Spends capped by allowance. Canary/sunset/panic latch lockdown | Loss ≤ remaining allowance until latch |
| T2 | CRQC forges Ed25519 of a **Hybrid/PQ** account | C alone is never sufficient | None |
| T3 | Migration race (attacker migrates the victim first) | PQ commitment happens **before** Q-Day. After arming, changing the PQ key needs the current P | Accounts that never armed (all G-accounts) are out of scope → Radar + Lazarus RFC |
| T4 | Canary front-running | Claimant bound into the signed message | None |
| T5 | Silent quantum adversary never trips the canary | Sunset ledger, owner/guardian panic, Hybrid/PQ independent of the canary, watchtower anomaly alerts | Armed accounts lose up to the allowance |
| T6 | ML-DSA broken (cryptanalysis) | Hybrid requires both. Break-glass is hash-based. Algorithm agility (44/65/87, FN-DSA later) | PostQuantum-phase accounts rely on ML-DSA alone; break-glass restores control |
| T7 | PQ key theft (malware) | Pre-lockdown admin requires C+P. Guardians can recover. Watchtower alerts | Post-lockdown, P alone suffices (by design) |
| T8 | Malicious guardians | Threshold + delay + owner veto (P or B) + alerts | Owner offline beyond the delay and without B |
| T9 | Lost all keys | Guardians recover. Break-glass sheet | Lose P, B and guardians → funds stuck (documented) |
| T10 | Missed events (indexer gap) → unvetoed recovery | Gap-aware ingest + state reconciliation from the instance | Watchtower downtime > delay |
| T11 | State archival of the account instance | TTL extension on auth + watchtower keeper | Restoration is possible but costs a fee |
| T12 | Sponsor key compromise / outage | Float-only. Users can self-submit with any fee account. OZ Relayer fallback | Fee float |
| T13 | Replay of old auth entries | Host nonces + expiration ledger | None |
| T14 | Cross-protocol signature confusion | Non-empty ML-DSA context `quantaswitch-v1` + payload binds the network | None |
| T15 | Oversized inputs / malformed sig (DoS) | Length checks per alg before hashing. Fuzzed decoding | Fee griefing costs the attacker |
| T16 | Sunset moved later by an attacker | Sunset is monotone (only earlier) | None |
| T17 | Demo canary confused with a real one | Separate contract, `SIMULATION` label, UI badge, never subscribed in non-demo accounts | — |
| T18 | False security claims | `Honest limits` section; envelopes/consensus still Ed25519; testnet; unaudited | — |

**Invariants** (enforced in tests, see `tests.md`):
- I1. `phase` only moves forward: Classical → Armed → Hybrid → PostQuantum. Only recovery can change keys without the current P.
- I2. If `lockdown.is_some()`, no auth containing a classical-only signature succeeds.
- I3. Once `lockdown ∈ {CanaryTripped, Sunset}`, it never becomes `None`.
- I4. In phase ≥ Armed, no Admin action succeeds without a valid current P (or B / guardian recovery paths).
- I5. `classical.is_none()` ⇔ `phase == PostQuantum` (after finalize or lockdown recovery).
- I6. Allowance and session `spent` never exceed their caps within a window.
- I7. A break-glass root is never accepted twice.
- I8. A canary is `Tripped` iff a valid signature for its NUMS key over a claimant-bound message was presented.

---

## 10. Deployment

1. `npm run deploy -- --network testnet` → uploads wasm, deploys the canary (NUMS Ed25519), the canary-p256 (P1), the factory and the demo-canary factory, then writes `deployments.json`.
2. `npm run demo` → Friendbot-funds throwaway keys, runs the full ceremony + attacks, writes every tx hash to `proof.json`.
3. Web app reads `deployments.json`, hosted on Vercel. Sponsor + watchtower run on a small Node host (Fly/Render) or locally with `npm run services`.
4. Versions pinned: `soroban-sdk = "=30.x.y"` (≥ 30.0.0 per Stellar docs), Stellar CLI ≥ 30.0.1, `@stellar/stellar-sdk` (pin the exact version), `@noble/post-quantum`, `@noble/curves`, `@noble/hashes`.
5. Non-upgradeable contracts. A new version means a new factory, and accounts migrate through their own ceremony (the honest choice for security code).

---

## 11. Open questions to settle on Day 0
- ML-DSA-65 verify CPU cost and whether Hybrid + canary read + session write fits comfortably in one invocation.
- Whether `__check_auth` reading another contract (canary) is cheap enough to do on every classical auth, or should be latched only by `sync_canaries()` plus a periodic check.
- WOTS verify cost (1005 sha256 calls) vs Lamport.
- The exact ScVal shape of contract enums with tuple variants in the JS SDK bindings (generate bindings with `stellar contract bindings typescript`).
- Hubble table names and the cost of the exposure query (BigQuery scans are billed).
