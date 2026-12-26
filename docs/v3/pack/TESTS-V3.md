# QuantaSwitch v3 — TESTS-V3.md

The v1 bar applies: every defense has unit tests, property tests, a fuzz target where input parsing is involved, mutation testing on the security core, and a failing testnet transaction in the Replay Lab.

## 1. Invariants (property-tested over random operation sequences)

| ID | Invariant |
|---|---|
| K1 | No authorization containing a token `approve` succeeds unless an `approve_rules` entry matches amount and expiry |
| K2 | No authorization touching a contract outside `fn_rules` succeeds except through `execute` |
| K3 | Per-asset outflow within any window never exceeds `hard_bps` of the tracked value at window start |
| K4 | Once the breaker trips, no outflow succeeds until expiry or a colder-key unfreeze; sweep-to-haven always remains possible |
| K5 | A transfer to a `New` destination above dust happens only via the queue after its delay |
| K6 | No authorization flagged `required_for` succeeds without a valid verifier signature whose flags ⊇ computed flags, within its lifetime |
| K7 | A verifier signature alone never authorizes anything |
| K8 | After `execute`, for every tracked or bounded asset: `after − before ≥ bound` (0 for unbounded tracked assets) |
| K9 | The first successful use of a honey key leaves the account frozen; no second outflow by any hot key succeeds afterwards |
| K10 | Signatures with a stale epoch or lifetime above the class maximum never authorize |
| K11 | Absence of any security entry (freeze, epoch, policy, queue item) is never more permissive than its presence (fail-closed) |

## 2. Unit tests by defense

**A1 EBA:** `approve_rejected_by_default`, `approve_allowed_by_rule_within_amount_and_expiry`, `unknown_contract_rejected`, `allowlisted_fn_value_cap`, `viaebx_fn_rejected_direct`, `new_dest_requires_queue`, `known_dest_after_delayed_payment`, `global_window_across_destinations`, `policy_loosening_delayed_and_flagged`.

**A2 EBX:** `honest_router_ok`, `router_pulls_2x_reverts`, `simulation_evasion_mock_reverts_on_execution`, `undeclared_sub_auth_fails`, `unbounded_tracked_asset_decrease_reverts`, `self_call_in_calls_rejected`, `approve_in_sub_auth_rejected`, `queued_execute_rechecks_bounds_at_run`, `reentry_attempt_fails`.

**A3 Verifier:** `flags_computed_match_contexts`, `missing_verifier_sig_rejected_for_flagged`, `verifier_flags_subset_rejected`, `verifier_lifetime_300s`, `wrong_verifier_key_rejected`, `verifier_alone_rejected`, `verifier_key_rotation_delayed`.

**A4 Breaker:** `trip_on_crossing_outflow_success`, `next_outflow_frozen`, `hard_cap_enforced`, `new_dest_burst_trips`, `auto_expiry`, `unfreeze_needs_colder_key`, `sweep_open_when_tripped`.

**A5 Honey keys:** `sessions_stored_as_commitments_only`, `honey_first_use_succeeds_and_freezes`, `honey_error_indistinguishable`, `real_session_unaffected_until_trip`, `honey_trip_event_carries_key_id`.

**A6 Destinations:** `lookalike_detector` (TS + Rust, shared vectors incl. G/C/M/W prefixes), `w_address_pinned_with_id`.

**A7 Lifetime:** `per_class_max_lifetime`, `stale_epoch`, `presigned_admin_week_old_rejected`.

**Fail-closed (A12):** for each persistent security key, a test deletes it from storage in testutils and asserts the account refuses outflows or stays frozen rather than becoming more permissive.

## 3. Fuzzing
- `fuzz_policy_contexts`: random auth-context trees (nested sub-invocations, odd argument types) → K1, K2, K5 never violated.
- `fuzz_ebx_calls`: random `Call` lists against adversarial mock contracts → K8.
- `fuzz_verifier_decode` (Rust CLI): random/mutated XDR → no panic; decoder A vs B differential (when B exists).
- `fuzz_lookalike`: random address pairs → detector matches the reference model.

## 4. Mutation testing
`cargo-mutants` on `policy.rs`, `ebx.rs`, `breaker.rs`, `verifier.rs`, `sessions.rs`. Same bar as v1: every compiling mutant caught or explained.

## 5. Benchmarks (add to `BENCHMARKS.md`)
CPU/memory/fee for: policy evaluation with 1/4/8 contexts; EBX with 2/6/16 tracked assets; verifier co-signature (one extra ML-DSA-65 verify); honey-key commitment lookup.

## 6. Replay Lab as tests
`npm run lab` asserts each scenario's expected outcome (`REPLAY-LAB.md`) and fails CI if a "should fail" attack succeeds or if the defended account loses more than its bound. Nightly against testnet.

## 7. Verifier CLI tests
Golden tests: 20 recorded XDR samples (including every lab scenario) → expected decoded tree, flags and bounds. RPC disagreement simulated → refusal.
