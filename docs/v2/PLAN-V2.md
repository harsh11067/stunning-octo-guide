# QuantaSwitch v2 — PLAN-V2.md

## Clock
- Now: Sat Dec 26, early morning IST.
- **Personal deadline: Tue Dec 29, 19:00 IST.** Hard deadline: Dec 29, 20:00 UTC = Dec 30, 01:30 IST.
- About **3.5 build days**. v1 is complete and verified. That's the asset to protect.

## The rule for these 3.5 days
**v2 is added beside v1, never on top of it.** New Wasm, new factory, new contracts, a `v2` section in `proof.json`. `npm run verify` must stay green for v1 at every commit. If any v2 piece isn't solid by Dec 29 morning, it ships as design + tests + "roadmap", and v1's submission is untouched.

---

## Do first (15 minutes)
- [ ] **Revoke the Telegram bot token** (@BotFather `/revoke`), run `npm run telegram:link`, and check git history for the old token. If it was ever committed, it's public. Rotate before anything else.

---

## Hackathon cut: what ships by Dec 29

Chosen for the biggest judge-visible jump per hour, all testable on testnet:

| # | Feature | Why it's in the cut | Est. |
|---|---|---|---|
| 1 | **Rescue Vault**: queue, cancel, execute, haven, `sweep_to_haven`, `deploy_pair` | The headline: "keys stolen, money saved" | 1 day |
| 2 | **Signature envelope v2**: epoch + contract-enforced expiry, `bump_epoch` | Small, high-value, closes phishing | 0.5 day |
| 3 | **Ladder tiers** (tier argument checked in `__check_auth`) + pending changes with dual-clock delays + freeze (auto-expiring) + Sentinel role | Makes #1 deterministic | 0.75 day |
| 4 | **Release Guard on CAP-85**: registry, factory v2 following/pinned, `pin`, `pin_if_policy_violated`, rollback | Answers "what about upgrades?" with the protocol's newest primitive | 1 day |
| 5 | **Dormancy Plan** for G-accounts (CAP-21, SDK + one UI card) | Classic-account story with zero contract risk | 0.25 day |

**Kill switches:**
- CAP-85 wrappers missing from soroban-sdk 30.1 and not reachable via env bindings by **Dec 27, 12:00 IST** → Release Guard ships per-account: registry-gated `update_current_contract_wasm` with the same council, notice and policy checks. CAP-85 rings move to the roadmap.
- The vault breaks any v1 test → stop, fix or cut. v1 green is non-negotiable.

---

## Day by day

### Sat Dec 26: spikes, then the vault
- [ ] Spike 1: CAP-85 in testutils: registry contract writes a tag; factory creates an `ExternalRef` instance; the instance calls `pin` (→ Wasm) and `follow` (→ ref). Confirm `get_address_executable` resolves the ref.
- [ ] Spike 2: `execute_queued` transfers via the contract's own invoker auth, without calling `__check_auth`.
- [ ] Shared types: `Tier`, `Delay`, `Stamp`, `QuantaSigV2`, `QueuePolicy`, `Queued`, `PendingChange`, `Freeze`, `Role`, `CodeMode`.
- [ ] `quanta-account` v2 as a **separate crate** (`contracts/quanta-account-v2`) re-using v1 modules. Lazy schema migration only matters later, since v2 is born schema 2.
- [ ] Vault: `set_queue_policy`, `queue_transfer`, `queue_approve`, `cancel_queued`, `execute_queued`, `UseQueue` in `__check_auth`.
- [ ] Haven: genesis haven, `propose_change(Haven)`, `apply_pending`, `cancel_pending`, `sweep_to_haven`.
- [ ] Tests: vault unit + J1, J2, J5.

### Sun Dec 27: envelope, ladder, freeze, registry
- [ ] Envelope v2 in `__check_auth` + `bump_epoch`; SDK signer; tests J6.
- [ ] Tier argument checking; delay table; tests J3, J4.
- [ ] Freeze + roles + Sentinel mask; contested detection; tests J7, J8.
- [ ] `release-registry` + `quanta-factory-v2` (`deploy`, `deploy_pair`); account `follow`, `pin`, `unpin_to`, `set_release_policy`, `pin_if_policy_violated`; tests J9–J11.
- [ ] Property test: random sequences over all v2 operations (extend the v1 invariant harness).
- [ ] Deploy v2 to testnet → `deployments.json` `v2` block.

### Mon Dec 28: demo, services, UI
- [ ] `scripts/demo-v2.ts` → `proof.json` v2 rows (list below).
- [ ] Watchtower: queue/pending/freeze alerts (Telegram), registry watcher, automatic `pin_if_policy_violated` for followers.
- [ ] Sentinel v0: rules only (new destination + large queue, haven proposal, burst of spends). The model comes later.
- [ ] SDK `legacy.dormancyPlan` + `rescue.itWasntMe`.
- [ ] UI (in the existing design language): **Rescue** tab, **Releases** page, Stage badge, Dormancy card (`FRONTEND-V2.md`).
- [ ] Fuzz target: the v2 envelope decoder and tier checks. Short mutation run on the new modules.

### Tue Dec 29 (until 19:00 IST): ship
- [ ] Readme: add "v2: Rescue & Release Guard" with the proof table; keep v1 first.
- [ ] Update `docs/SUBMISSION.md` (v2 paragraph, honest limits), `DECISIONS.md` (new decisions 16+), `TESTING.md` (new counts).
- [ ] Fresh clone: `npm ci && npm run verify` (v1 + v2).
- [ ] Decide hosting (recommended: host the app, since judges click links more than they clone).
- [ ] Optional 2–3 min video: v1 canary moment + v2 "stolen keys, money saved" moment.
- [ ] Submit on DoraHacks. Stop changing code.

---

## v2 proof rows (target)

| # | Step | Expected |
|---|---|---|
| 35 | `deploy_pair`: hot account + cold haven | ✅ |
| 36 | Classical spend above budget directly | ❌ `UseQueue` |
| 37 | Queue 500 XLM with T1 (simulated thief) | ✅ queued |
| 38 | Thief tries `execute_queued` early | ❌ `QueueNotReady` |
| 39 | Owner (T2) cancels the thief's item | ✅ |
| 40 | Thief (T1) tries to cancel an owner (T2) item | ❌ `QueueTierTooLow` |
| 41 | Thief proposes a haven change with T1 | ❌ |
| 42 | Stolen-P scenario: haven change proposed at T2 → guardians cancel | ✅ / ✅ |
| 43 | `sweep_to_haven` by Sentinel | ✅ funds in haven |
| 44 | Phished signature used after `bump_epoch` | ❌ `StaleEpoch` |
| 45 | Signature with 1-day validity on a spend | ❌ `ValidityTooLong` |
| 46 | Sentinel tries to transfer anywhere but the haven | ❌ |
| 47 | Freeze by one guardian → thief's instant spend | ❌ `Frozen` |
| 48 | Freeze auto-expires → owner spends | ✅ |
| 49 | Registry: v2.1 approved by council + auditor → activate → follower A and B switch, pinned C doesn't | ✅ |
| 50 | v2.2 without the required auditor → `pin_if_policy_violated(B)` | ✅ B pinned |
| 51 | Same call on A (no policy) | ❌ `PolicyNotViolated` |
| 52 | Emergency rollback → A back to v2.1 | ✅ |
| 53 | `unpin_to(revoked hash)` | ❌ `HashRevoked` |
| 54 | Dormancy Plan tx submitted before `minSeqAge` | ❌ (precondition) |

---

## After the hackathon (roadmap, the big dream)

| When | What |
|---|---|
| Jan 2027 | Hidden guardians + CAP-71 one-entry quorums; verified guardians (CAP-68); Sentinel anomaly model; full DAR runner in CI |
| Feb 2027 | `incident-registry` + publish the Compromise Attestation SEP draft for discussion; SEP-45 PQ sign-in with a partner anchor; OZ `queue-policy` adapter |
| Q1 2027 | Audit (account v2, registry, factory) → mainnet canary + registry with a public council; SCF Build Award application |
| When CAP-72 lands | Shield mode for G-accounts: rescue for classic accounts without moving funds |
| When CAP-89/90 land (P31) | `require_external_auth` on admin paths; move the envelope into the native custom payload |
| When SDF's Stage 2 PQ CAP lands | In-place classic migration + Shield together: every G-account can become Stage 2 |
| Ongoing | Security Stage dashboard for the whole network; a quarterly "State of Stellar account security" report from Hubble data |

## Risk register (v2 additions)

| Risk | Mitigation |
|---|---|
| v2 destabilizes v1 | Separate crates and deployments; v1 verify in CI on every commit |
| CAP-85 tooling gaps | Kill switch at Dec 27 noon (per-account fallback) |
| Scope creep in 3.5 days | Hackathon cut is 5 items; everything else is docs/roadmap, honestly labelled |
| Judges see "upgradeable" as a weakness | Default pinned; Release Guard explained as *opt-in* with an exit window; self-pinning demo |
| Telegram token leak | Revoke first |
