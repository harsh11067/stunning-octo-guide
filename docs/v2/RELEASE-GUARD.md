# QuantaSwitch v2 — RELEASE-GUARD.md

## Upgrade protection for a security-critical account (FleetGuard, built on CAP-85)

> A smart account is only as safe as the code it runs tomorrow. Release Guard makes "tomorrow's code" something an account can inspect, refuse and roll back.

---

## 1. The problem, stated precisely

1. **v1 has no upgrades** (DECISIONS.md: "No upgrades and no admin in any contract"). That is the safest possible choice, but every bug fix means every user runs a migration ceremony to a new factory. Most won't, so old bugs live forever.
2. **The usual alternative is worse.** An `upgrade()` function guarded by an admin key means the admin key *is* the account. If that key is Ed25519, a quantum computer upgrades every "post-quantum" account to a drain contract. A post-quantum account with a classical upgrade key is not post-quantum.
3. **CAP-85 (Final, Protocol 28) makes fleets atomic, and makes the trust explicit.** A contract can run code referenced by `(owner contract, tag)`. The owner updates one storage entry and every instance switches in the same ledger. The CAP's security section is blunt: the owner "can update the executable reference entry at any time and get arbitrary access to the contract".

Release Guard's job: give users the benefits of (3) — atomic security fixes, no stragglers — with **less** trust than (2), and keep (1) as a first-class choice.

---

## 2. CAP-85 mechanics we rely on (from the CAP text)

| Mechanism | Detail |
|---|---|
| Executable type | `ContractExecutable::ExternalRef { owner: Address, tag: String }` |
| Reference entry | A **persistent** contract-data entry of the owner, keyed by an `ExecutableTagObject` (created with `create_executable_tag`) |
| Write rules | `put` validates the value is a 32-byte hash of an **existing** Wasm. `del` always panics, so a reference can't be deleted |
| Create | `create_external_ref_contract(deployer, owner, tag, salt, ctor_args)`, or `CREATE_CONTRACT(_V2)` with the new executable variant |
| Switch | `update_current_contract_executable_ref(owner, tag)`. Contracts may freely switch between a direct Wasm hash and a reference (that's how an account **pins** or **follows**) |
| Events | Instance switches emit the system `executable_update` event. **Updating the owner's tag entry is a plain storage write with no per-instance event**, so watchers must watch the owner contract's own events |
| Introspection | `get_address_executable(addr)` resolves a reference to the **current** Wasm hash (CAP-68) |
| TTL | Instance+code TTL extensions also extend the reference entry and the referenced Wasm. If the reference entry archives, every follower stops until it's restored |
| Custom accounts | Creation contexts may carry `ExternalRef`. Accounts that parse contexts must handle the new variant |

---

## 3. Two modes per account

| Mode | Code | Who can change it | Default? |
|---|---|---|---|
| **Pinned** | Direct Wasm hash | Only the account itself (admin tier), to a registry-approved hash | ✅ Default |
| **Following(ring)** | `ExternalRef { owner = release-registry, tag = "quanta-account/<ring>" }` | The registry, only through the release pipeline below, **and** subject to the account's own release policy | Opt-in |

- `follow(ring, tier)`: admin, delayed like any security-reducing change (§RESCUE 2.2: 14 d at T2). Joining a ring means trusting it.
- `pin(tier)`: **instant**, any tier ≥ T1 and the Sentinel. Pins to the Wasm hash currently resolved (`get_address_executable(self)`), i.e. "freeze my code as it is right now". Tightening is always instant.
- `pin_if_policy_violated()`: **permissionless**. Described in §6.
- `unpin_to(hash, tier)`: admin, delayed, only to hashes the registry lists as approved and not revoked.

---

## 4. The release registry (the only contract allowed to own the reference)

**Non-upgradeable. No admin.** It is the root of trust, so it follows v1's rule.

```rust
struct ReleaseMeta {
    version: String,                 // semver
    wasm_hash: BytesN<32>,
    git_commit: BytesN<20>,
    sep46_meta_hash: BytesN<32>,     // contract meta embedded in the wasm
    sep55_attestation: Bytes,        // CI attestation reference (e.g. GitHub artifact attestation digest)
    sep58_rebuild_hash: BytesN<32>,  // independent reproducible rebuild produced this hash
    spec_diff_hash: BytesN<32>,      // SEP-48 interface diff vs previous release
    schema: u32,                     // storage schema version written by this code
    reads_schemas: Vec<u32>,         // schemas this code can read (lazy migration)
    rollback_safe: bool,             // previous release can read data this one writes
    dar_report_hash: BytesN<32>,     // Differential Authorization Replay report
    notes_uri: String,
}

enum Stage { Proposed, Approved, Scheduled, Active, Superseded, Revoked, Cancelled }

// council: members are Addresses (QuantaSwitch PQ accounts), threshold k-of-n
// auditors: independent reviewer Addresses; approvals recorded by address
fn propose(env, ring: String, meta: ReleaseMeta, proposer: Address) -> u32;   // proposer ∈ council
fn approve(env, id: u32, approver: Address);                                 // approver.require_auth(); council or auditor
fn schedule(env, id: u32);              // permissionless once council threshold met → activate_at = now + notice(ring)
fn activate(env, id: u32);              // permissionless at activate_at → put(tag(ring), wasm_hash); emits release_activated
fn cancel(env, id: u32, approvers: Vec<Address>);    // council threshold, any time before activation
fn revoke(env, hash: BytesN<32>, approvers: Vec<Address>); // marks a hash unsafe: unpin_to refuses it; accounts may auto-pin away
fn rollback(env, ring: String, approvers: Vec<Address>);   // emergency quorum; only to the previous Active release if rollback_safe; short notice
fn rotate_council(env, new: Council, approvers: Vec<Address>); // council threshold + long delay (30 d)

// views
fn current(env, ring) -> (u32, BytesN<32>);
fn pending(env, ring) -> Option<(u32, ReleaseMeta, u64 activate_at, Vec<Address> approvals)>;
fn approved_hashes(env) -> Vec<BytesN<32>>;
fn release(env, id) -> (ReleaseMeta, Stage, Vec<Address>);
```

**Notice periods (the exit window), dual clock:**

| Ring | Notice | Who's in it |
|---|---|---|
| `canary` | 3 days | Team accounts, volunteers, test fleets |
| `stable` | 14 days, and the same Wasm must have been `Active` on `canary` for ≥ 7 days | Users who opted in |
| Emergency rollback | 6 hours, only to the previous rollback-safe release | Both |

**Council is post-quantum by construction.** Members are QuantaSwitch accounts in PostQuantum phase, verified via CAP-68 against the approved account Wasm. Their approval is `member.require_auth()`, so each member's own `__check_auth` verifies ML-DSA. With CAP-71 delegation, a whole council approval fits in one authorization entry.

---

## 5. The release pipeline (what must exist before `propose`)

```
commit ──► reproducible build (stellar contract build, pinned toolchain)
       ├─► SEP-46 contract meta: source repo, commit, toolchain (embedded in wasm)
       ├─► SEP-55 CI attestation (signed by CI)            ── "CI built these bytes"
       ├─► SEP-58 independent rebuild by a 2nd party       ── "someone else got the same bytes"
       ├─► SEP-48 spec diff vs current (functions, types)  ── "this is the exact interface change"
       ├─► storage schema check (reads_schemas ⊇ current schema; rollback_safe computed)
       ├─► full test suite + invariants (J1–J12, see THREAT-MODEL-V2)
       ├─► Differential Authorization Replay (DAR) report   ── "these decisions changed"
       └─► formal checks on the auth core (optional: Certora Sunbeam for Soroban, if available)
                     │
                     ▼
   propose(ring=canary) → approvals (council k-of-n + ≥1 auditor) → schedule → 3 d notice → activate
                     │                                      ▲
                     ▼                                      │ any time: cancel / accounts pin
   soak ≥ 7 d on canary (Sentinel + watchtower monitor rejection rates, errors)
                     │
                     ▼
   propose(ring=stable) → approvals → 14 d notice → activate
```

### 5.1 Differential Authorization Replay (DAR)
The new review artifact Release Guard introduces.

1. **Corpus:** every `__check_auth` invocation on QuantaSwitch accounts we can reconstruct from testnet/mainnet history (tx envelopes + result meta via RPC/Galexie, or the Hubble dataset), plus the full adversarial corpus from the test suite and fuzzing (476k+ inputs already exist).
2. **State:** for each, a ledger snapshot of the account's entries at that ledger (`stellar snapshot create` / `getLedgerEntries` at the point in time from archives).
3. **Replay:** run the **old** Wasm and the **new** Wasm on the same `(payload, signature, contexts, state)` inside `soroban-env-host` test harness.
4. **Report:** counts of `same-allow`, `same-deny`, `allow→deny`, `deny→allow`, each changed case with a human label. **Any `deny→allow` must be listed in the release notes and explicitly approved by auditors.** That's where security regressions hide.
5. **Hash the report** → `dar_report_hash` in `ReleaseMeta`. The report itself is published (IPFS/GitHub release).

### 5.2 Storage compatibility and lazy migration
CAP-85 switches code for every follower at once **without** calling a per-instance `migrate`. So:
- Every release must read every schema in `reads_schemas` and migrate lazily on the first write (idempotent, version-tagged `Config.schema`).
- **Additive-only rule** for rollback-safe releases: new fields optional, nothing renamed or reinterpreted. Otherwise `rollback_safe = false` and emergency rollback to it is refused.
- DAR also replays **old code on new-written state** for rollback-safe releases.

---

## 6. Self-defending accounts: `pin_if_policy_violated()`

Each account stores a **release policy**:

```rust
struct ReleasePolicy {
    min_notice_secs: u64,              // e.g. 14 days
    required_auditors: Vec<Address>,   // at least one of these must have approved
    min_auditor_approvals: u32,
    require_rollback_safe: bool,
    require_dar: bool,                 // dar_report_hash must be non-zero
    max_deny_to_allow: u32,            // policy on DAR results, as declared in meta (see note)
    auto_pin_on_revoke: bool,
}
```

`pin_if_policy_violated()` can be called by **anyone** (watchtower, Sentinel, a friend, a stranger):
1. Reads `registry.pending(ring)` for the account's ring.
2. Evaluates the policy **with the account's current code**: notice too short? Required auditor missing? Not rollback-safe when required? Pending hash revoked?
3. If violated: `update_current_contract_wasm(current_resolved_hash)`. The account is now pinned to the code it trusts, **before** the new code activates. Emits `pinned(reason)`.
4. If not violated: no-op (so griefing is impossible: it only pins when your own rules say so).

Why this matters: the trust decision moves from "the release council" to "the code you already run plus rules you wrote". A malicious council can't push code onto an account whose policy requires an auditor it didn't convince, as long as *someone* calls the function during the notice period (the watchtower does it automatically; anyone can).

> Note: DAR result numbers are declared by the proposer in metadata. On-chain the account can check that a report exists and who approved it, not recompute it. That's why `required_auditors` (independent parties who did recompute it) is the real enforcement.

---

## 7. Rollback

- **Emergency rollback** (`rollback(ring)`): a smaller emergency quorum (e.g. 2-of-5 council, or 1 council + 1 auditor), 6 h notice, **only** to the immediately previous Active release, and only if that release declared `rollback_safe`. Activating it writes the old hash to the tag, and all followers return atomically.
- **Per-account rollback:** an account can always `pin` (instant) and later `unpin_to(previous_hash)` (delayed admin).
- **Revocation:** `revoke(hash)` marks a Wasm unsafe. `unpin_to` refuses it. Accounts with `auto_pin_on_revoke` pinned to it can be moved by `pin_if_policy_violated()` to the latest approved rollback-safe hash. That's the one case where a pinned account changes code without its owner, and it requires the owner's own policy flag.

---

## 8. Threats specific to upgrades

| # | Threat | Mitigation | Residual |
|---|---|---|---|
| U1 | Council keys stolen (classical or quantum) | Council = PQ QuantaSwitch accounts (their own ladders, vaults, guardians); k-of-n; notice; account policies | Followers without a policy, after notice, if nobody objects |
| U2 | Malicious code with a clean-looking diff | SEP-58 independent rebuild, DAR (deny→allow surfaced), auditors in account policies | Auditor collusion |
| U3 | Reference entry archived → fleet bricked | Keeper extends the tag + wasm TTL (CAP-78 bounded extensions); alerts; restoration runbook | Fee to restore |
| U4 | Silent tag change (no per-instance event) | Only the registry can write the tag; the registry emits `release_activated`; the watchtower watches the registry and reconciles via `get_address_executable` | — |
| U5 | Storage corruption after a switch | reads_schemas + lazy idempotent migration + rollback_safe rule + DAR on new state | Bugs in migration code |
| U6 | Account can't parse `ExternalRef` creation contexts | v2 `__check_auth` handles the variant; a test covers it | — |
| U7 | Downgrade attack (push an old vulnerable hash) | `unpin_to` only to approved, non-revoked hashes; registry refuses re-activation of superseded releases except via the emergency rollback rule | — |
| U8 | Registry bug | Registry is tiny, non-upgradeable, fully tested and fuzzed; formal verification target #1 | Registry redeploy = new ring, users opt in again |
| U10 | Malicious release detaches followers (its code calls `update_current_contract_wasm` to a private hash, escaping the reference, so a later rollback no longer reaches them) | That's why the exit window and account policies are the real defence: **rollback fixes honest bugs, not malice**. Followers without a policy are exposed for as long as malicious code runs | Followers without a policy |
| U9 | Social engineering "please follow this ring" | `follow` is a delayed admin action (14 d at T2), shown as a big warning | User choice |

---

## 9. Demo plan (testnet)

1. Deploy `release-registry` with a 3-member PQ council (three QuantaSwitch accounts) and 1 auditor. Shortened notices: canary 20 ledgers, stable 40.
2. Factory v2 deploys **A (following stable)**, **B (following stable, policy requires auditor X)**, **C (pinned)**.
3. Release **v2.1** (adds a harmless view function): full metadata, council + auditor X approve → activates → A and B switch atomically (one tx), C stays. Proof: `get_address_executable` for A, B, C.
4. Release **v2.2-evil**: council approves, auditor X does not. Watchtower calls `pin_if_policy_violated()` on B → B pins. Activation → A switches, B doesn't. (A had no policy: shows why policies matter.)
5. Council cancels v2.2 / emergency `rollback` → A returns to v2.1.
6. Every step's tx hash goes into `proof.json` and the Proof page.
