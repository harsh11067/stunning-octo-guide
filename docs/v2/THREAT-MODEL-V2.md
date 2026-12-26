# QuantaSwitch v2 — THREAT-MODEL-V2.md

v1's threat model (T1–T18, invariants I1–I9) stays in force. This file adds the attackers v2 is built for and the invariants that prove the defences.

## 1. Attackers

| ID | Attacker | Holds | Goal |
|---|---|---|---|
| A1 | Hot-key thief | T0 and/or T1 | Drain fast |
| A2 | Device thief | T2 (± T1) | Take over: change haven, guardians, keys |
| A3 | Full-hot thief | T0–T2 | Take over and outlast the owner |
| A4 | Colluding guardians | T3 quorum | Steal through recovery |
| A5 | Phisher | One signed authorization entry | Use it before the owner notices |
| A6 | Rogue helper | Sentinel / freezer role | Lock the owner out or steal |
| A7 | Malicious or compromised release council | Council quorum | Push drain code to followers |
| A8 | Quantum adversary | Can forge Ed25519/P-256 | Everything v1 covers + upgrade keys |
| A9 | Griefer | Nothing | Abuse permissionless functions |
| A10 | Legacy thief | G-account secret | Drain a classic account |

## 2. Threat table

| # | Threat | Defence | Residual |
|---|---|---|---|
| V1 | A1 drains via instant lane | Per-token budgets + session caps (v1) | ≤ instant budget |
| V2 | A1 moves a large amount | `UseQueue`: direct large transfers rejected. The queue delay gives T2+ time to cancel | — |
| V3 | A1/A2 grants a huge `approve` | Approvals above threshold go through the queue (v1 already requires PQ for approve) | — |
| V4 | A2 changes the haven to their own address | Haven change = 14 d at T2, cancellable by T2 (owner), T3, T4. Sentinel alert. Contested → sweep to the **old** haven | — |
| V5 | A2 swaps guardians | 7 d at T2, cancellable; guardians and break-glass override | — |
| V6 | A3 vetoes recovery forever | Contested state → fail-to-haven; break-glass ends it | ≤ instant budget |
| V7 | A4 steals through recovery | v1 delay + owner veto; break-glass overrides; haven can't be changed by recovery faster than T3 delay | Owner offline > delay **and** no break-glass **and** no Sentinel alert |
| V8 | A5 uses a phished signature | Contract-enforced expiry (≤ 120 s for spends), `bump_epoch`, queue for large amounts | Within expiry, ≤ instant budget |
| V9 | A6 freezes forever | Freeze auto-expires (24 h), rate limit 1/7 d per freezer, extension needs a quorum | 24 h of inconvenience |
| V10 | A6 steals | Role mask allows only freeze/sweep/epoch/pin. Sweep only goes to the haven | None |
| V11 | A7 pushes malicious code | Default pinned; followers protected by notice + `pin_if_policy_violated` + auditors; PQ council | Followers without a policy (see RELEASE-GUARD U10) |
| V12 | A8 forges the upgrade key | Council members are PQ accounts; no Ed25519 key anywhere in the upgrade path | None for the upgrade path |
| V13 | A9 spams `sweep_to_haven` | Only callable by anyone when frozen/contested/locked; destination fixed; costs the caller fees | Inconvenience |
| V14 | A9 spams `pin_if_policy_violated` | No-op unless the account's own policy is violated | None |
| V15 | A9 spams `execute_queued` | Only after unlock, only as queued | None |
| V16 | A9 fills the queue (DoS) | Queueing needs owner-side authorization; queue bounded (32); cancel frees slots | — |
| V17 | Ledger-time manipulation / fast ledgers shrink delays | Dual-clock delays (seconds and ledgers) | Validator-agreed close time trust (same as all of Stellar) |
| V18 | A10 drains a G-account | Detection via CAP-67 events + move-the-rest flow; Dormancy Plans don't stop thieves (honest); CAP-72 Shield when available | Whatever moves before detection |
| V19 | Haven itself compromised | Haven is cold: no hot keys, outflows ≥ 72 h queued, hidden guardians, break-glass | Physical theft of break-glass + guardian collusion |
| V20 | Registry tag archived → ring bricked | TTL keeper (CAP-78), alerts, restoration runbook | Restoration fee and time |
| V21 | Cross-account signature confusion | Address-bound payloads (CAP-71-02) + v2 `msg` domain tag | — |
| V22 | Incident registry abused to defame | Only the account's ladder can file; records are disputes, not verdicts; appeal field; no "thief" labels | Social misuse off-chain |

## 3. Invariants (property-tested, see TESTS-V2)

| ID | Invariant |
|---|---|
| J1 | A token outflow from the account above the instant budget happens only through `execute_queued`, `release_early`, or `sweep_to_haven` |
| J2 | `execute_queued(id)` succeeds only if both clocks reached unlock, the item wasn't cancelled, and the account isn't frozen |
| J3 | A pending item or change created at tier *t* is never cancellable by a tier < *t* |
| J4 | Every loosening change waits at least `delay(change, tier)` on both clocks; every tightening change takes effect in the same call |
| J5 | `sweep_to_haven` transfers only to `cfg.haven` as it stood at the start of the call |
| J6 | A signature with `epoch ≠ cfg.epoch`, or `now > expires_at`, or `expires_at − now > max_validity(class)` never authorizes anything |
| J7 | A helper can never cause a transfer to any address other than the haven, nor change any config except freeze/epoch/pin state |
| J8 | A freeze ends by `until` unless extended by a quorum or T2 |
| J9 | `pin_if_policy_violated` changes code only if the stored policy is violated by the pending release, and only to the currently resolved hash |
| J10 | `unpin_to(h)` succeeds only if `h ∈ registry.approved_hashes()` and `h` is not revoked |
| J11 | The registry writes a tag only in `activate` (after notice + quorum) or `rollback` (emergency rule) |
| J12 | Lazy migration is idempotent: migrating twice equals migrating once, and a schema-1 account behaves identically on v2 code for every v1 action (checked by DAR) |

## 4. Out of scope
Off-chain compromise of exchanges/anchors, legal recovery, validator collusion, bugs in the Soroban host itself, and users who disable every protection and follow an unknown ring.
