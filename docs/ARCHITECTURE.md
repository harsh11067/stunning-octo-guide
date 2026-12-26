# Architecture

This is the system design: components, contract storage and APIs, the authorization matrix, sequence flows, cost model, threat model and deployment. Names here are canonical. It describes version 1; [version 2](./v2/README.md) and the [Lifeboat](./LIFEBOAT.md) have pages of their own.

---

## 1. System map

```mermaid
flowchart LR
  subgraph Client["Client (browser / CLI)"]
    APP["Web app"]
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
    CANP["quantum-canary (P-256 NUMS)"]
    DEMO["demo-canary (known key, SIMULATION)"]
    SAC["Stellar Asset Contracts (XLM, USDC…)"]
    OZ["Any OZ smart account<br/>+ mldsa-verifier + canary-policy"]
  end

  subgraph Data["Data sources"]
    RPC["Stellar RPC (getEvents, getLedgerEntries, simulate, send)"]
    HZN["Horizon (balances, signers, flags)"]
    HUB["History archive (complete ledger state)"]
  end

  APP --> SDK
  CLI --> SDK
  SDK --> VAULT
  SDK -->|signed auth entries| SPONSOR
  SPONSOR -->|tx| RPC
  RPC --> ACC
  ACC -->|is_tripped| CAN
  ACC -->|is_tripped| CANP
  OZ -->|is_tripped| CANP
  ACC --> SAC
  FACT -->|deploy| ACC
  OZ -->|is_tripped| CAN
  WATCH --> RPC
  WATCH -->|sync_canaries / extend_ttl| ACC
  RADAR --> HZN
  RADAR --> RPC
  RADAR --> HUB
  APP -->|own fee account| RPC
```

### Repository layout

```
quantaswitch/
├─ contracts/                      # Rust, soroban-sdk = "=30.x" (pin exact at scaffold)
│  ├─ quanta-account/              # custom account (P0)
│  ├─ quantum-canary/              # canary for Ed25519 or P-256 (P0)
│  ├─ mldsa-verifier/              # ML-DSA signers for OpenZeppelin accounts
│  ├─ canary-policy/               # canary protection for OpenZeppelin accounts
│  ├─ quanta-factory/              # deterministic deploy + registry (P0)
│  ├─ tests/                       # adversarial suite with really signed entries
│  └─ shared/                      # types, errors, WOTS verifier, encoding helpers
├─ packages/
│  ├─ sdk/                         # @quantaswitch/sdk (TS)
│  ├─ cli/                         # quanta CLI
│  ├─ sponsor/                     # fee-payer relayer (Node/Hono)
│  ├─ watchtower/                  # event ingest + actions + alerts
│  └─ radar/                       # scanner, planner
├─ app/                            # web app (React + Vite), e2e tests
├─ scripts/
│  ├─ derive-nums.ts               # reproduces canary target keys
│  ├─ deploy.ts                    # deploy all contracts, write deployments.json
│  └─ demo.ts                      # full ceremony + attacks → proof.json
├─ tools/exposure-index/           # Rust: counts all of Mainnet from its history archive
├─ fuzz/                           # cargo-fuzz targets
├─ vectors/                        # ML-DSA KAT + interop vectors, WOTS vectors
├─ proof.json                      # contract IDs + tx hashes (generated)
├─ exposure-index.json             # the last count (generated)
└─ docs/                           # DECISIONS.md, BENCHMARKS.md, TESTING.md
```

---

## 2. `quanta-account` — the custom account

### 2.1 Design choice: custom account first, OZ adapter second
- **Primary:** a self-contained `CustomAccountInterface` implementation. The phase state machine is the product, and it is clearer (and easier for judges to audit) as one contract than as a web of OZ context rules.
- **Secondary:** two plugins for OpenZeppelin smart accounts (`stellar-accounts` 0.8), whose own code stays untouched. An existing account adds them without moving.
  - `mldsa-verifier` implements OZ's `Verifier`. OZ caps a signer's key data at **256 bytes**, so it follows the pattern proven by mldsa-smart-account-demo: `key_data = sha256(pubkey)`, and `sig_data = pubkey ‖ signature`. It has its own ML-DSA context, `quantaswitch-oz-v1`.
  - `canary-policy` implements OZ's `Policy`. While every canary is alive, a rule needs `threshold` signers. After a trip, only signers behind a listed post-quantum verifier count, and it needs `pq_threshold` of them. A canary that can't be read counts as tripped. `install` refuses a setup that could never sign again after a trip.
  - An OZ account may have several rules, and the caller picks which one to use. The policy has to sit on every rule that a classical key can satisfy.
  - The tests run against OpenZeppelin's own code, compiled in `contracts/tests/oz`.

### 2.2 Types

The source of truth is `contracts/shared/src/types.rs`; this is the shape.

```rust
enum Phase { Classical = 0, Armed = 1, Hybrid = 2, PostQuantum = 3 }
enum PqAlg { MlDsa44 = 44, MlDsa65 = 65, MlDsa87 = 87 }
// sizes (FIPS 204): 44 → pk 1312 / sig 2420 · 65 → pk 1952 / sig 3309 · 87 → pk 2592 / sig 4627

struct PqKeyRef { alg, pk_hash }                        // sha256(pk)
struct SpendLimit { token, per_period, period_ledgers } // limits are per token
struct Guardians { members, threshold, delay_ledgers }  // threshold 0 and no members = off

struct ArmParams {
    pq: PqKeyRef, breakglass_root: Option<BytesN<32>>,
    canaries: Vec<Address>,            // ≤ 4, each must answer "alive"
    classical_sunset: Option<u32>,     // ledger
    allowances: Vec<SpendLimit>,       // ≤ 8: what Ed25519 alone may spend while Armed
    guardians: Guardians,              // ≤ 10, delay ≥ 10 ledgers
    min_hybrid_ledgers: u32,
}
enum Genesis { Classical, Armed(ArmParams) }            // an account can be born Armed
struct InitConfig { classical: BytesN<32>, genesis: Genesis }

enum Lockdown { None, CanaryTripped(Address), Sunset, OwnerPanic, GuardianPanic }
enum SessionKey { Ed25519(BytesN<32>), MlDsa(PqKeyRef) }
struct SessionParams { key: SessionKey, limits: Vec<SpendLimit>, expires_at: u32 }

enum QuantaSig {                                        // what __check_auth receives
    Classical(BytesN<64>), Pq(PqSig), Hybrid(BytesN<64>, PqSig),
    Session(u32, SessionSig), BreakGlass(WotsSig),
}
struct PqSig { pk: Bytes, sig: Bytes }
struct WotsSig { root_id: BytesN<16>, chains: Bytes }   // 67 × 32 = 2144 bytes
```

### 2.3 Storage layout

| Key | Storage | Why |
|---|---|---|
| `Config`, `Guardians`, session ids | instance | Read on every authorization, one entry |
| `Recovery` | persistent | Optional, rare |
| `Session(u32)` | persistent | Independent TTLs |
| `UsedRoot(root)` | persistent | A break-glass root is refused forever once committed |

**Why store `sha256(pk)` and not the pk:** a 1952-byte pk in instance storage inflates every read and the rent. The pk travels with each signature and is checked against the hash.

**TTL:** every successful authorization extends the instance. The watchtower also extends it, so a dormant armed account isn't archived.

### 2.4 `__check_auth` algorithm

```
1. effective lockdown = the latched one, or Sunset if due, or CanaryTripped if a
   subscribed canary is tripped or unreadable. Canaries are only read when the
   signature relies on Ed25519.
2. class = classify(contexts):
     BreakGlass = exactly one call, self.breakglass_rotate
     Admin      = any call to this contract, or any contract creation
     Spend      = SEP-41 transfer/burn from this account (token and amount parsed)
     Other      = everything else, `approve` included
   Several contexts take the strictest class.
3. policy: is this kind of signature sufficient for (phase, lockdown, class)?  → §2.5
4. verify every signature component that is present (a failure traps)
5. charge the Ed25519 allowance or the session limits, per token
6. extend the instance TTL
```

Policy runs before cryptography, so a refusal has a precise error and costs little.

**Rejecting can't write.** When `__check_auth` fails, its storage writes roll back, so it can't latch a lockdown while refusing. That's why step 1 is computed live each time. `sync_canaries()` and every admin call make it permanent.

ML-DSA context: `quantaswitch-v1`. The payload already binds network, nonce, expiry and the whole invocation tree. The context keeps a QuantaSwitch signature from meaning anything to another protocol.

**Replay:** the host consumes each entry's nonce and enforces its expiry. After `finalize_migration` classical signatures fail with `NoClassicalKey`.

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

### 2.6 Public functions

| Function | Authorized by | Effect |
|---|---|---|
| `__constructor(init, pop)` | the factory's address binding (§4) | `Classical`, or directly `Armed` |
| `arm(params, pop)` | Admin | Verifies the proof of possession. → `Armed` |
| `begin_migration()` | Admin | → `Hybrid` |
| `finalize_migration()` | Admin | After `min_hybrid_ledgers`, or at once under lockdown. Deletes the Ed25519 key. → `PostQuantum` |
| `rotate_pq(new, pop)` | Admin | Replaces the PQ key and ends all sessions |
| `set_guardians`, `set_canaries`, `set_breakglass` | Admin | |
| `set_sunset(ledger)` | Admin | Only ever earlier |
| `add_session(params) -> id`, `revoke_session(id)` | Admin | |
| `panic_lockdown()` | Admin | `OwnerPanic` |
| `lift_owner_panic()` | Admin | Only `OwnerPanic`, after the delay. Canary and sunset lockdowns are permanent |
| `recovery_initiate(new_pq, new_root, pop, approvers)` | threshold of guardians | Starts the delay |
| `recovery_veto()` | Admin | Cancels it |
| `recovery_execute()` | **anyone**, after the delay | Installs the key, deletes the Ed25519 key and all sessions. → `PostQuantum` |
| `guardian_panic(approvers)` | threshold of guardians | `GuardianPanic` |
| `breakglass_rotate(new_pq, new_root, pop)` | Admin or break-glass | New key and new sheet. Cancels a pending recovery |
| `sync_canaries()` | **anyone** | Latches a due lockdown |
| `config`, `phase`, `lockdown`, `guardians`, `recovery`, `sessions`, `session`, `quantum_at_risk` | view | `quantum_at_risk` returns, per token, what forged Ed25519 keys could take now and until the cutoff |

**Proof of possession** signs `"QS-POP/v1" ‖ network_id ‖ xdr(account) ‖ be32(alg) ‖ pk_hash` under the ML-DSA context `quantaswitch-pop-v1`.

### 2.7 Events

Topics are `("qs", name)`: `armed`, `phase`, `lockdown`, `lockdown_lifted`, `pq_rotated`, `recovery_initiated`, `recovery_vetoed`, `recovery_executed`, `session_added`, `session_revoked`, `breakglass_used`, `allowance_spent`. Data: `contracts/quanta-account/src/events.rs`.

### 2.8 Errors

31 typed errors, codes 1–31 in `contracts/quanta-account/src/errors.rs`. The SDK reads their names from the contract's own interface spec. A bad signature surfaces as the host's `Error(Crypto, InvalidInput)`, which the SDK reports as `InvalidSignature`.

---

## 3. `quantum-canary`

```rust
#[contracttype] pub enum CanaryStatus { Alive, Tripped(u32 /*ledger*/, Address /*claimant*/) }

pub fn __constructor(env, target_pk: Bytes, label: String, nums_msg: Bytes, bounty_token: Address)
pub fn fund(env, from: Address, amount: i128)              // from.require_auth(); anyone
pub fn message_for(env, claimant: Address) -> Bytes        // "QSCANARY/v1" ‖ network_id ‖ xdr(self) ‖ xdr(claimant)
pub fn trip(env, claimant: Address, sig: BytesN<64>)       // 32-byte key: Ed25519, 65-byte key: P-256. Traps if invalid
                                                           // status = Tripped; transfer full bounty to claimant; emit ("canary","tripped")
pub fn is_tripped(env) -> bool
pub fn status(env) -> CanaryStatus
pub fn claim(env) -> i128                                  // retries a payout that failed; pays only the claimant
pub fn info(env) -> CanaryInfo                             // target, label, NUMS message, token, bounty
```

- **No admin, no upgrade, no pause.** Immutability is the feature.
- **Front-running:** the message includes `claimant`, so a copied signature only pays the original claimant.
- **`trip` needs no auth from `claimant`** (the signature is the authorization). Bounty goes to `claimant`.
- **NUMS derivation** (`scripts/derive-nums.ts`): `hash_to_curve` suite `edwards25519_XMD:SHA-512_ELL2_RO_` (RFC 9380), DST `QUANTASWITCH-CANARY-V1_XMD:SHA-512_ELL2_RO_`, msg = the string stored in `nums_msg`. The output point is cofactor-cleared by the suite and encoded as 32 bytes. Anyone can verify `target_pk` from `nums_msg` with `@noble/curves`.
- **P-256:** the same contract. A 65-byte `target_pk` selects `secp256r1_verify(target_pk, sha256(message), sig)`. Its NUMS point comes from suite `P256_XMD:SHA-256_SSWU_RO_`, DST `QUANTASWITCH-CANARY-V1_P256_XMD:SHA-256_SSWU_RO_`. P-256 signs in passkeys and phones, and one algorithm breaks both curves, so new accounts watch both canaries.
- **`demo-canary`:** identical bytecode deployed with a *known* key derived from the public string `"QUANTASWITCH DEMO — THIS KEY IS PUBLIC"`. `label` = `"SIMULATION"`. A demo run deploys a fresh one each time (a tripped canary stays tripped forever).

---

## 4. `quanta-factory`

```rust
pub fn deploy(env, salt: BytesN<32>, init: InitConfig, pop: Option<PqSig>) -> Address
pub fn predict(env, salt: BytesN<32>, init: InitConfig) -> Address
pub fn count(env) -> u32
pub fn account_wasm(env) -> BytesN<32>
// event ("factory","account_created") → (address, salt)
```
The deployer salt is `sha256(salt ‖ xdr(init))`, so the address commits to the **whole** configuration. The address is known and fundable before deployment, and nobody can deploy something else there first (for example, the same keys with other guardians). No admin.

---

## 5. Break-glass: WOTS over SHA-256

- Parameters: n = 32 bytes, w = 16, message digits ℓ1 = 64, checksum digits ℓ2 = 3, **ℓ = 67 chains**. Signature = 67 × 32 = **2144 bytes**.
- Chain function with domain separation (simplified WOTS+ without bitmasks, as in the "WOTS-T" style): `F(i, j, x) = sha256("QSW" ‖ root_id ‖ u8(i) ‖ u8(j) ‖ x)`.
- Sign `m = payload (32 bytes)` → base-16 digits d₀…d₆₃ + checksum digits. Signature element i = Fᵈⁱ(skᵢ).
- Verify: apply F a further (15 − dᵢ) times per chain to get pkᵢ. `root' = sha256("QSR" ‖ root_id ‖ pk₀ ‖ … ‖ pk₆₆)`. Require `root' == breakglass_root`.
- Worst case ≤ 67 × 15 = **1005 sha256 calls**. Measured: about 3% of the CPU limit, so the Lamport fallback wasn't needed.
- **One-time:** using it requires installing a new root in the same call (`breakglass_rotate`), so reuse is structurally impossible.
- Secret derivation: `skᵢ = HKDF-SHA256(bg_seed, info = "qs-wots" ‖ u8(i))`, `root_id = HKDF-SHA256(bg_seed, info = "qs-wots-id")`. `bg_seed` (32 bytes) prints as 24 BIP-39 words on the break-glass sheet. It is a different seed from the ML-DSA seed.

---

## 6. Off-chain services

### 6.1 `@quantaswitch/sdk`

```ts
const qs = QuantaSwitch.withFeeAccount(rpcUrl, Networks.TESTNET, payer);  // or a Sponsored submitter
const pq = PqKey.fromSeed(seed32);                                        // ML-DSA-65
const init = { classical: ed.rawPublicKey(), genesis: { tag: "Armed", values: [armParams] } };
const { account } = await qs.factory(FACTORY).deploy(salt, init, pq);

await qs.transfer(token, account.id, to, 5n * XLM, signWith.classical(ed));    // within the allowance
await account.call("begin_migration", {}, signWith.hybrid(ed, pq));
await account.call("finalize_migration", {}, signWith.hybrid(ed, pq));
await qs.transfer(token, account.id, to, 5n * XLM, signWith.pq(pq));
```

Internals:
1. Simulate in **record** mode → get the `SorobanAuthorizationEntry` for the account.
2. Set nonce and expiration (`latest + 60` ledgers by default). Build `HashIdPreimage::envelopeTypeSorobanAuthorization` → `payload = sha256(xdr)`.
3. Sign with the needed signers → encode `QuantaSig` as the `ScVal` the contract expects (`Vec[Symbol("Hybrid"), BytesN<64>, Map{pk, sig}]`).
4. **Re-simulate with the signed entry** (mandatory for ML-DSA, Stellar docs) → use those resources and fees.
5. Hand the entry to the sponsor, or submit with the user's own fee account.

Typed errors map contract error codes. `explain(entry)` returns a human-readable invocation tree for **clear signing**: the UI shows *what* you are about to authorize, not a hash.

### 6.2 Sponsor relayer
- `POST /v1/submit { func: base64, auth: base64[] }` → builds the tx with its own G source, simulates in **strict enforce mode**, submits, returns the hash. Strict matters: default simulation adds whatever the source account could authorize, which would let anyone spend the sponsor's own XLM.
- `GET /v1/info` → sponsor address and network.
- Abuse limits: per-account fee budget per day, IP rate limit, allowlist of target contracts (factory, quanta-accounts, SACs, canaries).
- The hot key holds only a fee float. **Quantum note:** forging the sponsor's key steals at most that float. It can't authorize anything for a user account.
- Alternative: OpenZeppelin Relayer (Stellar-supported). Keep the interface identical so either works.

### 6.3 Watchtower
- **Gap-aware ingestion:** before each `getEvents` page, call `getHealth`. If the saved cursor is older than `oldestLedger`, raise **GAP**, never silently clamp. Then **reconcile from state**: `getLedgerEntries` on each account's instance (`Config`, `Recovery`) so a missed `recovery_initiated` is still detected. A missed recovery event = an unvetoed hijack, so this matters for security, not just analytics.
- Page until the cursor reaches `latestLedger`. Never stop on "N empty pages".
- **Actions (all permissionless):** on a tripped canary → call `sync_canaries()` on every registered account (batched). Extend instance TTL for accounts near expiry. On a phase change, record an audit entry.
- **Alerts:** webhook / Telegram / email on `recovery_initiated` (with the veto deadline), `lockdown`, `allowance_spent > 80%`, sunset within 30 days, TTL low, canary bounty change.
- Store: SQLite.
- Only the canary with a provably unknown key is announced as "Ed25519 is broken". Any other tripped canary is reported as a possible simulation.

### 6.4 Radar
- **Scanner** (`GET /scan/:address`): decode the strkey (G/C/M/W). For G: Horizon `/accounts/:id` → signers + weights, thresholds, balances, flags, `last_modified_time`. Verdict = `EXPOSED` (the pubkey is the address; every signer is Ed25519). For C: read the instance. If it's a quanta-account, report phase, lockdown, canaries and quantum-at-risk; otherwise `UNKNOWN CONTRACT ACCOUNT`.
- **Migration planner:** for each balance produce steps:
  - Native XLM → `SAC(native).transfer(G, C, balance − reserves − fee buffer)`.
  - Credit asset → ensure the SAC is deployed (anyone can deploy it) → `transfer`. If the issuer has `AUTH_REQUIRED`, flag: the issuer must authorize the contract balance.
  - Offers, LP shares, claimable balances, data entries, sponsorships → "manual: close/withdraw first", with a link.
  - Output a dry-run with simulated fees, then executable steps (signed by the G key, today's classical key; that's fine before lockdown).
  - **2027 mode (Stage 2 CAP, planned, not built):** in-place `set_options(add PQ signer) → master weight 0`. Same UI, different strategy.
- **Exposure Index:** `npm run exposure:index` downloads one complete ledger state (about 5 GB) from SDF's Mainnet history archive, checks every file against its hash, and counts all classic accounts: how much XLM Ed25519 alone can move, how much sits in accounts that no signature can move any more, how much hasn't moved since Protocol 19 (June 2022), and how concentrated it is. The result is `exposure-index.json`, with the ledger and its closing time. The web app shows it. Not counted: XLM inside contracts, claimable balances, offers and pools, and every other asset.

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
  S->>S: pop = ML-DSA.sign("QS-POP/v1"‖network‖A‖alg‖H(pk))
  S->>R: deploy(salt, init = Armed(params), pop)
  R->>F: tx (simulate → re-simulate signed → send)
  F->>A: __constructor
  A->>A: verify PoP, store H(pk), canaries, sunset, guardians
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
  Note over A: Even without W: every classical-signed auth<br/>reads is_tripped() and is refused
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
  alt Owner can sign as Admin, or has B
    O->>A: recovery_veto() or breakglass_rotate() → cleared
  else delay passes
    G1->>A: recovery_execute() (anyone)
    A->>A: install new PQ key
  end
```

---

## 8. Cost

Measured on testnet: [`docs/BENCHMARKS.md`](./BENCHMARKS.md). Every operation stays under 4% of the network's CPU limit.

| Signature | Bytes | Work |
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
| T7 | PQ key theft (malware) | Pre-lockdown admin, panic and veto included, requires C+P. Guardians can recover. Watchtower alerts | Post-lockdown, P alone suffices (by design) |
| T8 | Malicious guardians | Threshold + delay + owner veto (Admin, or break-glass) + alerts | Owner offline beyond the delay and without B |
| T9 | Lost all keys | Guardians recover. Break-glass sheet | Lose P, B and guardians → funds stuck (documented) |
| T10 | Missed events (indexer gap) → unvetoed recovery | Gap-aware ingest + state reconciliation from the instance | Watchtower downtime > delay |
| T11 | State archival of the account instance | TTL extension on auth + watchtower keeper | Restoration is possible but costs a fee |
| T12 | Sponsor key compromise / outage | Float-only. Users can self-submit with any fee account. OZ Relayer fallback | Fee float |
| T13 | Replay of old auth entries | Host nonces + expiration ledger | None |
| T14 | Cross-protocol signature confusion | Non-empty ML-DSA context `quantaswitch-v1` + payload binds the network | None |
| T15 | Oversized inputs / malformed sig (DoS) | Length checks per alg before hashing. Fuzzed decoding | Fee griefing costs the attacker |
| T16 | Sunset moved later by an attacker | Sunset is monotone (only earlier) | None |
| T17 | Demo canary confused with a real one | Separate contract, `SIMULATION` label, UI badge, never subscribed in non-demo accounts | — |
| T18 | Address squatting: someone deploys at the victim's future address first | The address commits to the whole configuration | None |
| T19 | Tricking the sponsor into spending its own funds | Strict simulation, no source-account credentials, fee ceiling | Fee float |
| T20 | False security claims | `Honest limits` section; envelopes/consensus still Ed25519; testnet; unaudited | — |

**Invariants** (enforced in tests, see [TESTING.md](./TESTING.md)):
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

1. `npm run contracts:build && npm run deploy:testnet` uploads the wasm, deploys and funds the real canary and the factory, and writes `deployments.json`.
2. `npm run demo` runs the ceremony and every attack with fresh Friendbot keys, and writes `proof.json`.
3. `npm run verify` checks both against the chain.
4. `npm run sponsor`, `npm run watchtower` and `npm run radar` start the services. Each runs without secrets.
5. `npm run app:build` writes the web app to `app/dist`. Any static host can serve it.
6. The contracts can't be upgraded. A new version means a new factory, and accounts move through their own ceremony.

---

## 11. Day 0 questions, settled

- ML-DSA-65 with a live canary read costs about 5 M instructions, near 1% of the limit.
- Canaries are read live on every signature that relies on Ed25519. Latching inside a refused `__check_auth` is impossible (§2.4).
- WOTS verification is affordable. No Lamport.
- The SDK encodes through the contracts' own interface specs, and `vectors/interop.json` pins the bytes.
- The Exposure Index reads the history archive instead of Hubble. It is free, complete, and anyone can check it against the ledger's hash.
