# QuantaSwitch v2 — TESTS-V2.md

v1's suite (105 contract tests, 84 TS, 19 browser, 3 fuzz targets with 476,621 inputs, mutation runs fully caught) must stay green. v2 adds the following. Same layers, same rule: **every attack is a test and a failing testnet transaction.**

## 1. Contract unit tests: `quanta-account-v2`

### Vault
- `direct_transfer_above_budget_rejected_UseQueue` (per token, including after a partial instant spend)
- `queue_transfer_creates_item_with_band_delay` (each band, allowlisted destination shorter)
- `queue_approve_above_threshold_required`
- `execute_before_unlock_rejected` (secs ok but ledgers not, and vice versa: **dual clock**)
- `execute_after_unlock_permissionless_transfers_exact_amount`
- `execute_while_frozen_rejected`
- `cancel_by_higher_or_equal_tier_ok`, `cancel_by_lower_tier_rejected`
- `release_early_needs_colder_tier_and_different_signer_kind`
- `queue_bounded_32`, `cancel_frees_slot`
- `execute_does_not_invoke_check_auth` (instrumented test)

### Haven and sweep
- `genesis_haven_from_deploy_pair`
- `haven_change_delay_per_tier` (T1 refused, T2 14 d, T3 7 d, T4 3 d)
- `haven_change_cancel_by_tier_ge_creator`
- `sweep_by_any_tier_and_sentinel`
- `sweep_by_stranger_only_when_frozen_contested_or_locked`
- `sweep_goes_to_haven_at_call_start` (a haven change applied in the same tx can't redirect it)
- `sweep_cancels_queue_revokes_sessions_bumps_epoch`
- `unverified_contract_haven_needs_long_delay` (CAP-68 check)

### Envelope
- `stale_epoch_rejected`, `expired_rejected`, `validity_too_long_rejected_per_class`
- `bump_epoch_by_any_tier_and_sentinel`
- `wots_signs_v2_message` (break-glass is epoch-bound too)
- `v1_signature_format_rejected_on_v2` (no downgrade)

### Ladder and pending changes
- `tier_arg_must_match_signature` (claiming T2 with a T1 signature → `TierNotProvided`)
- `tightening_is_instant` (each tightening function)
- `loosening_waits_delay_both_clocks` (each `Change` variant)
- `pending_cancel_rules`

### Freeze, roles, contested
- `freeze_by_single_guardian_ok`, `freeze_rate_limited`, `freeze_auto_expires`
- `extend_freeze_needs_quorum_or_owner`
- `unfreeze_needs_t2_after_cooldown`
- `sentinel_mask_enforced` (can't queue, spend, change config)
- `contested_entered_on_cross_cancel_pattern`, `contested_opens_sweep_to_all`, `contested_exit_paths`

### Release mode
- `born_pinned_by_default`
- `follow_is_delayed_loosening`
- `pin_instant_and_resolves_current_wasm`
- `pin_if_policy_violated_noop_when_ok`, `pins_when_notice_too_short`, `pins_when_auditor_missing`, `pins_when_not_rollback_safe`, `pins_when_hash_revoked`
- `unpin_to_only_approved_non_revoked`
- `external_ref_creation_context_parsed` (CAP-85 variant in `__check_auth`)

## 2. `release-registry`
- `propose_only_council`, `approve_records_address`, `schedule_requires_threshold`
- `activate_only_after_notice_both_clocks`, `activate_writes_tag_and_followers_switch` (two instances switch in one tx; a pinned one doesn't)
- `stable_requires_canary_soak`
- `cancel_before_activation`, `cannot_activate_cancelled`
- `rollback_only_to_previous_rollback_safe`, `rollback_refused_if_not_rollback_safe`
- `revoke_marks_hash`, `no_admin_functions` (spec snapshot), `tag_cannot_be_deleted` (CAP-85: `del` panics)
- `rotate_council_delay_30d`, `council_members_must_be_verified_pq`

## 3. `quanta-factory-v2`
- `deploy_pinned_and_following_addresses_commit_to_init` (v1 decision #1 preserved)
- `deploy_pair_links_haven`
- `following_instance_resolves_to_ring_wasm` (CAP-68)

## 4. Property tests (extend the v1 harness)
Random sequences (≤ 60 ops) mixing v1 and v2 operations, random tiers and signers, random clock advances where **ledgers and seconds advance independently** (to model CAP-88). After every step, assert I1–I9 (v1) and **J1–J12** (`THREAT-MODEL-V2.md`). Keep the shrunk regression seeds.

## 5. Differential Authorization Replay (DAR)
- Corpus v0 = every authorization in the v1 testnet demo + the full adversarial corpus + fuzz corpus samples.
- Replay v1 account Wasm vs v2 on all **v1-class** actions: expect only documented differences (the envelope format is new, so the corpus is re-signed in v2 format with the same intent). Report committed to `docs/DAR-v2.0.md`.
- For each registry release in the demo (v2.1, v2.2-evil): DAR report generated in CI; the evil release must show at least one `deny→allow`, and the test asserts it's detected.

## 6. Fuzzing (new targets)
- `fuzz_envelope_v2`: arbitrary `QuantaSigV2` → never authorizes with a wrong epoch/expiry/validity.
- `fuzz_tier_contexts`: arbitrary contexts with tier arguments → never accepts an under-provided tier.
- `fuzz_queue_ops`: random queue/cancel/execute/clock sequences vs a reference model.

## 7. Mutation testing
`cargo-mutants` on `vault.rs`, `ladder.rs`, `envelope.rs`, `release.rs` and the registry. Target: every compiling mutant caught (v1 bar), explained where not.

## 8. TypeScript
- SDK: envelope builder (epoch/expiry/msg bytes vs Rust vectors), address-bound credentials (CAP-71-02), `itWasntMe` composition, `dormancyPlan` (correct `minSeqAge`, sequence, ops per trustline, reserve math).
- Watchtower: registry watcher calls `pin_if_policy_violated` for every follower whose policy is violated, once; queue alerts; G-account CAP-67 event parsing; reconciliation from state when events are missing.
- Sentinel v0: rule hits produce the right action and reason code; it never calls a forbidden function (static check over its client).

## 9. Testnet E2E
`scripts/demo-v2.ts` runs rows 35–54 (see `PLAN-V2.md`) and appends them to `proof.json` under `v2`. `npm run verify` checks v1 and v2 independently: v1 must pass even if v2 isn't deployed.

## 10. Browser (Playwright)
Rescue tab: queue → cancel; It-wasn't-me; sweep confirm; frozen and contested banners. Code tab: policy edit → pin. Releases dossier renders a DAR report. Legacy: a Dormancy Plan signed with the test wallet extension. Reduced motion and keyboard-only paths for all of the above.
