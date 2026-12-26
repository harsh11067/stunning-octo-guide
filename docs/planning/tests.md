# QuantaSwitch: tests

> Written before the code, and kept as it was. Open boxes here were settled later. What was built is in the [README](../../README.md), and what wasn't is in [LIMITS.md](../LIMITS.md).

Security code earns trust through adversarial tests, not happy paths. This file defines every test layer, the exact cases, the invariants, and how results become evidence for judges.

> This is the test **plan**. What exists today, with results, is in [`docs/TESTING.md`](../TESTING.md).

## Test pyramid

| Layer | Tool | Runs in | Target |
|---|---|---|---|
| 1. Contract unit | `soroban-sdk` testutils, `cargo test` | CI, every push | Every function, every error, every matrix cell |
| 2. Property / invariant | `proptest` (random op sequences) | CI | Invariants I1–I8 hold under any sequence |
| 3. Crypto interop vectors | Rust `ml-dsa` + `@noble/post-quantum` + host | CI | Bytes signed in TS verify in the host, and vice versa |
| 4. Fuzz | `cargo-fuzz` on `QuantaSig` decoding / WOTS verify | CI smoke 60 s, nightly 1 h | No panics except intended traps. No accept on garbage |
| 5. Mutation | `cargo-mutants` on `quanta-account` | Pre-submission | Surviving mutants ≤ 5%, each one explained |
| 6. TS unit | `vitest` | CI | SDK encoding, payload hashing, planner logic, watchtower gap logic |
| 7. Integration (local) | `stellar` quickstart container / local RPC | CI | SDK ↔ contracts end-to-end |
| 8. Testnet E2E | `scripts/demo.ts` | Manual + nightly | The 18 proof rows land on testnet → `proof.json` |
| 9. UI E2E | Playwright | CI | Critical flows, reduced-motion mode, keyboard-only |
| 10. Benchmarks | simulation resource read-out | Manual | `BENCHMARKS.md` per auth mode |

---

## 1. Fixtures

```rust
struct World {
    env: Env,
    factory: Address,
    canary: Address,        // NUMS key (untrippable in tests except via an "oracle" test key variant)
    demo_canary: Address,   // known key, trippable
    usdc: Address,          // SAC via register_stellar_asset_contract_v2
    acct: Address,
    ed: Ed25519Keypair,
    pq: MlDsa65Keypair,     // ml-dsa crate, deterministic seed
    pq2: MlDsa65Keypair,
    wots: WotsKeypair,
    guardians: [Address; 3],
}
fn world_armed() -> World   // Classical → Armed with allowance 1000, guardians 2-of-3, delay 100 ledgers
fn world_hybrid() -> World
fn world_pq() -> World
```

Helper `sign_and_call(world, signer_set, invocation)` builds the auth entry, computes the payload exactly like the host, signs, and invokes through `env.try_invoke_contract_check_auth` for pure `__check_auth` tests, or with mocked auth entries for full calls.

---

## 2. Contract unit tests — `quanta-account`

### 2.1 Sufficiency matrix (one test per cell, allow and deny)

Phases × classes × signature kinds: 4 phases × 3 classes × 5 kinds = 60 cells, plus the lockdown overlay (×5 kinds × 3 classes = 15). Generated with a table-driven test:

```rust
#[test] fn matrix() {
    for case in MATRIX { // (phase, lockdown, class, sig_kind, expected)
        let w = world_in(case.phase, case.lockdown);
        let r = attempt(&w, case.class, case.sig_kind);
        assert_eq!(r.is_ok(), case.expected, "{case:?}");
    }
}
```

The `MATRIX` constant is generated from the table in `architecture.md §2.5`, so the docs and the tests can't drift apart.

### 2.2 Arming
- `arm_ok_with_valid_pop`
- `arm_rejects_pop_from_other_key` (pq2 signs, pq hash committed) → `PqKeyMismatch`
- `arm_rejects_pop_over_wrong_message` (missing account address in the PoP message)
- `arm_rejects_wrong_length_pk` for each alg
- `arm_twice_rejected` → `WrongPhase`
- `arm_requires_classical_auth` (no auth → fail)
- `arm_sets_canaries_sunset_allowance_guardians` (read back via `config()`)
- `arm_emits_event`

### 2.3 Migration
- `begin_migration_requires_hybrid_sig` (C only ✗, P only ✗, C+P ✓)
- `finalize_before_dwell_rejected` → `HybridDwellNotMet`
- `finalize_after_dwell_deletes_classical` (`config().classical == None`, phase PostQuantum)
- `classical_sig_after_finalize_rejected` → `NoClassicalKey`
- `rotate_pq_requires_current_pq` and `rotate_pq_requires_pop_of_new`
- `phase_never_moves_backwards` (attempt every backward transition)

### 2.4 Allowance and sessions
- `armed_classical_spend_within_allowance_ok`
- `armed_classical_spend_over_allowance_rejected` → `AllowanceExceeded`
- `allowance_window_resets_after_period`
- `allowance_spend_split_across_two_calls_hits_cap`
- `session_spend_ok_in_scope`
- `session_wrong_contract_rejected` → `SessionScope`
- `session_over_cap_rejected` → `SessionCapExceeded`
- `session_expired_rejected` → `SessionExpired`
- `session_cannot_call_admin` (session sig on `add_session`)
- `session_add_requires_admin_sig`
- `classical_sessions_revoked_on_lockdown`, `pq_sessions_survive_lockdown`
- `quantum_at_risk_matches_formula` (several sessions, partial windows)

### 2.5 Lockdown
- `sync_canaries_latches_when_tripped` (demo canary tripped)
- `sync_canaries_noop_when_alive`
- `classical_auth_self_latches_on_tripped_canary` (no sync call first)
- `sunset_latches_at_ledger` (advance ledger with `env.ledger().set`)
- `sunset_can_only_move_earlier` → `SunsetNotMonotone`
- `panic_lockdown_requires_pq`
- `lift_owner_panic_after_delay_ok`, `lift_owner_panic_before_delay_rejected`
- `cannot_lift_canary_or_sunset_lockdown` → `PermanentLockdown`
- `admin_under_lockdown_needs_only_pq` (C+P not required, P alone OK)
- `classical_admin_under_lockdown_rejected`

### 2.6 Guardians and recovery
- `recovery_initiate_requires_threshold` (1 of 2 ✗, 2 of 2 ✓)
- `recovery_initiate_rejects_duplicate_guardian` → `DuplicateGuardian`
- `recovery_initiate_rejects_non_guardian`
- `recovery_execute_before_delay_rejected` → `RecoveryNotReady`
- `recovery_execute_after_delay_ok_and_permissionless`
- `recovery_veto_with_pq_ok`, `recovery_veto_with_breakglass_ok`
- `recovery_veto_with_classical_rejected`
- `recovery_execute_after_veto_rejected` → `RecoveryNone`
- `guardian_panic_requires_threshold`
- `recovery_new_key_works_old_pq_fails`

### 2.7 Break-glass (WOTS)
- `wots_vector_roundtrip` (TS-signed vector verifies in the contract)
- `breakglass_rotate_ok` installs the new PQ key and the new root
- `breakglass_reuse_rejected` (same sheet, second time) → `BreakGlassReused` / mismatch
- `breakglass_cannot_spend` → `BreakGlassScope`
- `wots_single_bit_flip_rejected` (flip each chain element once)
- `wots_checksum_attack_rejected` (advance one chain forward, a classic WOTS forgery attempt without the checksum)

### 2.8 Storage and TTL
- `instance_ttl_extended_on_auth`
- `restored_after_archival_still_enforces_phase` (simulate archival → restore → phase intact)

---

## 3. Contract unit tests — `quantum-canary`

- `nums_point_matches_published_derivation` (hard-coded vector from `derive-nums.ts`)
- `trip_with_invalid_sig_traps`
- `trip_with_valid_sig_demo_key_pays_bounty_and_sets_tripped`
- `trip_twice_rejected` (already tripped)
- `copied_sig_other_claimant_rejected` (front-running test)
- `message_binds_network_and_contract` (a signature for canary A fails on canary B)
- `fund_by_anyone_accumulates`
- `no_admin_functions_exist` (interface snapshot test of the exported spec)
- P-256 variant: the same set using `secp256r1_verify`

## 4. `quanta-factory`

- `predict_equals_deploy_address`
- `same_salt_twice_rejected`
- `count_increments_and_event_emitted`
- `deployed_wasm_hash_matches_expected`

---

## 5. Invariants (property tests)

`proptest` generates random sequences of up to 40 operations from {arm, spend(C/S/P/C+P), add/revoke session, begin, finalize, rotate, panic, lift, trip demo canary, sync, advance ledgers, recovery initiate/veto/execute, breakglass rotate}, with random valid/invalid signatures. After **every** step:

| ID | Invariant |
|---|---|
| I1 | Phase index is non-decreasing |
| I2 | If `lockdown.is_some()`, no operation authorized only by a classical signature succeeded in this step |
| I3 | `lockdown ∈ {CanaryTripped, Sunset}` never returns to `None` |
| I4 | For phase ≥ Armed, any successful Admin op had a valid current P, or B, or a guardian path |
| I5 | `classical.is_none() ⇔ phase == PostQuantum` |
| I6 | Allowance and every session `spent ≤ cap` within its window |
| I7 | No break-glass root accepted twice |
| I8 | Canary `Tripped` ⇔ a valid claimant-bound signature was presented |
| I9 | Total token balance of the account only decreases through successful authorized spends |

Shrinking is on, so a failure prints the minimal operation sequence. Keep the regression seeds in `proptest-regressions/` under version control.

---

## 6. Crypto interop vectors (`vectors/`)

1. **ML-DSA KAT:** for ML-DSA-44/65/87, a few NIST ACVP vectors (keyGen from seed, sigGen deterministic, sigVer) checked against the `ml-dsa` crate *and* noble *and* the host function. All three must agree.
2. **Context vectors:** sign with context `quantaswitch-v1` vs empty vs `nido-mldsa-v1`. Only the matching context verifies in the contract.
3. **Payload vectors:** for 5 fixed invocations, the TS SDK computes `signature_payload`, and a Rust test computes it from the same XDR. Byte-equal.
4. **ScVal encoding vectors:** `QuantaSig` variants encoded by the TS SDK decode correctly in the contract (round trip through `try_invoke_contract_check_auth`).
5. **WOTS vectors:** seed → keys → signature for 3 messages. TS ↔ Rust identical. Include an all-zero message and an all-0xFF message (extreme checksum values).
6. **NUMS vectors:** the published string → point, with `@noble/curves` and an independent implementation (Python `hash_to_curve` reference, or the RFC 9380 test vectors for the suite to prove the library is correct).

---

## 7. Fuzzing

- `fuzz_quantasig_decode`: arbitrary bytes → ScVal → `QuantaSig`. Must never be accepted as valid auth.
- `fuzz_pq_lengths`: random `pk`/`sig` lengths around the boundaries (±1 of 1312/1952/2592 and 2420/3309/4627). Must reject before hashing.
- `fuzz_wots`: random chain values. Never verify against a fixed root.
- `fuzz_contexts`: random `auth_contexts` shapes. The classifier never labels a self-call as Spend.

---

## 8. TypeScript tests (vitest)

### SDK
- Payload hashing equals the Rust vectors.
- Re-simulation is always performed after signing PQ entries (spy on the RPC client; the test fails if `send` follows the first simulation directly).
- Typed error mapping for every contract error code.
- `explain(entry)` renders transfer, admin and nested calls correctly.
- Key derivation: PRF output → HKDF → seed is stable across runs. The password fallback round-trips.

### Watchtower
- **Gap detection:** mock RPC with `oldestLedger` > cursor → state `GAP`, no clamp, alert emitted.
- **Paging:** 5 empty pages then an event → the event is found (no early stop).
- **State reconciliation:** the event stream lacks `recovery_initiated` but the instance has `Recovery` → alert fired.
- Canary tripped → `sync_canaries` called for every registered account, batched, with retries.
- TTL keeper triggers below the threshold.

### Radar / planner
- Strkey decoding for G, C, M (muxed account), W (muxed contract, CAP-84).
- Planner: native XLM leaves reserves + fee buffer. AUTH_REQUIRED issuer flagged. Offers/LP/claimables flagged as manual. A missing SAC gets a deploy step.
- Exposure Index: the JSON schema is validated, and the snapshot date is required.

### Sponsor
- Rejects non-allowlisted contracts.
- Per-account daily budget enforced.
- Always re-simulates before sending.

---

## 9. Testnet E2E (`scripts/demo.ts` → `proof.json`)

Each row runs, captures the tx hash (or, for an expected failure, the failing tx hash plus the decoded error), and asserts the expected outcome. The script fails loudly if a "should fail" row succeeds.

```json
{
  "network": "testnet",
  "generated_at": "2026-12-28T…Z",
  "contracts": { "factory": "C…", "canary_ed25519": "C…", "canary_p256": "C…" },
  "rows": [
    { "id": 1,  "name": "deploy via factory",            "expect": "ok",   "tx": "…", "explorer": "https://stellar.expert/explorer/testnet/tx/…" },
    { "id": 4,  "name": "classical-only admin in Armed", "expect": "fail", "error": "InsufficientSignature", "tx": "…" },
    { "id": 17, "name": "front-run canary trip",         "expect": "fail", "error": "Crypto/InvalidInput", "tx": "…" }
  ]
}
```

The 18 rows are listed in `readme.md`. Nightly CI runs the script against testnet and diffs outcomes (not hashes).

---

## 10. UI E2E (Playwright)

- Landing: paste a G-address → the bytes/curve reveal completes → the exposure card shows.
- Genesis with the password fallback → arm → Proof Ledger shows a new row.
- Ceremony: Hybrid → PostQuantum. The old-key replay button shows a red failed tx.
- Observatory: demo trip → the account card flips to LOCKDOWN within 1 refresh.
- Red Room: each scenario button yields the expected verdict.
- `prefers-reduced-motion`: no WebGL canvas mounted. The 2D fallback is visible.
- Keyboard-only run of Genesis and Ceremony.
- Axe accessibility scan: zero serious violations.
- Visual regression snapshots for the 6 key screens (light noise tolerance).

---

## 11. Benchmarks (`BENCHMARKS.md`)

For each row, record from the final simulation: CPU instructions, memory bytes, read bytes, write bytes, tx size, inclusion fee + resource fee, and wall-clock proving/signing time in the browser.

| Operation | Alg | CPU | Mem | Tx bytes | Fee (stroops) |
|---|---|---|---|---|---|
| Spend, Classical | — | | | | |
| Spend, Pq | 44 / 65 / 87 | | | | |
| Spend, Hybrid | 65 | | | | |
| Spend, Session | — | | | | |
| Arm (PoP) | 65 | | | | |
| Finalize | 65 | | | | |
| Recovery initiate (2 PQ guardians) | 65 | | | | |
| Break-glass rotate (WOTS) | — | | | | |
| Canary trip | — | | | | |
| sync_canaries | — | | | | |

Show the table in the UI's "Cost of safety" panel as well. Honesty about cost is a market-fit argument.

---

## 12. CI

```yaml
jobs:
  contracts: cargo fmt --check · cargo clippy -D warnings · cargo test · proptest (256 cases) · fuzz smoke 60s
  vectors:   cargo test -p vectors · vitest vectors
  ts:        pnpm lint · vitest · tsc --noEmit
  e2e-local: start stellar quickstart · deploy · run SDK integration
  ui:        playwright (chromium) · axe
  nightly:   testnet demo.ts · fuzz 1h · cargo-mutants (weekly)
```

Badges for contracts, ts, ui and nightly go at the top of the readme.

## 13. Pre-submission checklist
- [ ] All CI green on `main`.
- [ ] `proof.json` regenerated within 24 h of submission.
- [ ] Mutation report attached, with explanations for survivors.
- [ ] Fresh-clone run recorded (`asciinema` or a screen capture).
- [ ] No test relies on a secret or on network state other than testnet + Friendbot.
