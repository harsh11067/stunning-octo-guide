# QuantaSwitch: plan

> Written before the code, and kept as it was. Open boxes here were settled later. What was built is in the [README](../../README.md), and what wasn't is in [LIMITS.md](../LIMITS.md).

## Clock
- **Hard deadline:** Dec 29, 2026, 20:00 UTC = **Dec 30, 01:30 IST**.
- **Personal deadline:** Dec 29, **19:00 IST** (6.5 h buffer for a fresh-clone test and DoraHacks form issues).
- **Start:** Mon Dec 21, afternoon IST. That's about 8 build days.
- Only work done during the submission period counts. Keep the git history honest and dense (small commits, real messages).

## How to read this plan
The design is deliberately big. This plan doesn't cut it. It **orders** it so that whatever exists at any moment is a coherent, demoable product:

- **P0 — the spine.** Without it there's no submission: account phases + ML-DSA + canary + lockdown + guardians + sessions + SDK/CLI + sponsor + demo script + the core UI screens + proof.json.
- **P1 — the differentiators that make it win:** WOTS break-glass, watchtower, migration planner, Exposure Index, passkey-PRF keys, OZ Adapter Kit, P-256 canary, Red Room polish.
- **P2 — the grand vision**, written as docs and stubs: Lazarus RFC, graduated canaries, 2027 in-place mode, HSM, FN-DSA.

If a day slips, P1 items move later in the queue. They don't vanish: each ships as "designed + stubbed + documented" if it can't ship as code.

---

## Day 0 — Mon Dec 21 (afternoon/evening): Spike and kill gates

Goal: kill every technical unknown before investing in UI.

- [ ] Scaffold the monorepo (`contracts/`, `packages/`, `app/`, `scripts/`), pin `soroban-sdk = "=30.x"`, Stellar CLI ≥ 30.0.1, and the TS versions.
- [ ] **Spike A — ML-DSA on testnet:** minimal custom account storing `sha256(pk)`; `QuantaSig::Pq{pk,sig}`; sign with `@noble/post-quantum` `ml_dsa65` with context `quantaswitch-v1`; record-simulate → sign → **re-simulate** → submit a SAC transfer. Record CPU/mem/fee.
- [ ] **Spike B — Hybrid + cross-contract read:** the same account also verifies Ed25519 and calls a stub `canary.is_tripped()` inside `__check_auth`. Measure.
- [ ] **Spike C — NUMS canary:** `derive-nums.ts` with `@noble/curves` `hashToCurve` (edwards25519 ELL2 RO). Deploy a canary. Deploy a demo canary with a known key and trip it with a claimant-bound signature. Confirm a copied signature with another claimant fails.
- [ ] **Spike D — WOTS cost:** contract that runs 1005 `sha256` calls on 32-byte inputs. Measure.

**Kill gates (decide tonight):**
| If… | Then… |
|---|---|
| ML-DSA-65 Hybrid + canary read doesn't fit comfortably | Default to ML-DSA-44 (Strongroom ships it). Latch the canary only via `sync_canaries()` and a periodic check, not on every auth |
| Re-simulation flow fails in the JS SDK | Use Stellar CLI for the demo script on Day 1–2 and fix the SDK path on Day 3 |
| WOTS > budget | Switch break-glass to Lamport (bigger signature, fewer hashes) |
| Hash-to-curve point rejected by `ed25519_verify` (encoding) | Fix the encoding (compressed y + sign bit). It must work, since the canary is the headline |

Commit: `spike: ml-dsa-65 on testnet, nums canary trip, wots cost` + `BENCHMARKS.md` v0.

---

## Day 1 — Tue Dec 22: `quanta-account` core

- [ ] Types (`Phase`, `PqAlg`, `Config`, `QuantaSig`, errors). Length checks per alg.
- [ ] `__check_auth` with the classification (Admin / Spend / Other) and the sufficiency matrix (architecture §2.5).
- [ ] `arm` with proof of possession. `begin_migration`, `finalize_migration` with dwell. `rotate_pq`.
- [ ] Allowance accounting in Armed.
- [ ] Events for every transition. TTL extension.
- [ ] Unit tests: every matrix cell (allow + deny), PoP failure, wrong pk hash, wrong length, dwell not met, finalize deletes classical (tests.md §2).
- [ ] Generate TS bindings.

End of day: `cargo test` green on the matrix.

## Day 2 — Wed Dec 23: Lockdown, canary integration, guardians, sessions

- [ ] `quantum-canary` final (fund, trip, status, info, message_for). No admin.
- [ ] Account: canaries list, `sync_canaries`, live check on classical paths, `Sunset`, `panic_lockdown`, `lift_owner_panic`, permanent lockdown rule, classical session revocation at latch.
- [ ] Guardians: `set_guardians`, `recovery_initiate` (threshold of `require_auth`), `recovery_veto` (P or B only), `recovery_execute` (permissionless after delay), `guardian_panic`.
- [ ] Sessions: `add_session`, `revoke_session`, scope + cap + expiry checks, `quantum_at_risk()`.
- [ ] `quanta-factory` with `predict` and deterministic deploy.
- [ ] Property tests for invariants I1–I8 (proptest).
- [ ] **Deploy all contracts to testnet.** Write `deployments.json`.

## Day 3 — Thu Dec 24: SDK, CLI, sponsor, demo script

- [ ] `@quantaswitch/sdk`: `PqKey`, `ClassicalKey`, `SessionKey`, auth-entry builder, `QuantaSig` ScVal encoding, re-simulation, typed errors, `explain(entry)` for clear signing.
- [ ] `quanta` CLI: `init`, `arm`, `spend`, `session add`, `migrate begin|finalize`, `guardians set`, `recover start|veto|exec`, `canary status|trip-demo`, `scan`.
- [ ] Sponsor relayer (Hono): `/v1/submit`, rate limits, budget, allowlist.
- [ ] `scripts/demo.ts`: all 18 rows of the readme table, including **failing** attacks submitted on-chain (submit with `skipPreflight`-style handling where needed so failures land as real failed txs, or record the simulation error plus a submitted failing tx where the RPC allows). Write `proof.json`.
- [ ] WOTS break-glass: Rust verifier + TS signer + `breakglass_rotate` + tests (or Lamport per the Day 0 gate).

End of day: `npm run demo` works from a fresh clone. **This is the minimum winning submission. Commit and tag `v0.1-spine`.**

## Day 4 — Fri Dec 25: Watchtower, Radar, planner

- [ ] Watchtower: gap-aware ingest (getHealth check, page to latest, GAP state), state reconciliation via `getLedgerEntries`, `sync_canaries` fan-out, TTL keeper, alerts (webhook + Telegram).
- [ ] Radar scanner: strkey decoding (G/C/M/W), Horizon signers/balances/flags/last activity, quanta-account introspection, verdicts.
- [ ] Migration planner: per-balance steps, SAC deploy check, AUTH_REQUIRED and non-migratable flags, dry-run simulation, execute. Stub the 2027 in-place mode behind a flag.
- [ ] Exposure Index: write `exposure-index.sql`, run it once on Hubble (BigQuery), save `exposure-2026-12-25.json` with the query hash. (Check the BigQuery scan cost first.)

## Day 5 — Sat Dec 26: Frontend I (design system + hero + ceremony)

See `frontend.md`.
- [ ] Design tokens, fonts, layout grid, motion tokens, sound toggle.
- [ ] **Exposure hero:** address → bytes → curve animation.
- [ ] **Genesis:** key creation (passkey PRF with password fallback), lattice crystallization, break-glass sheet (printable).
- [ ] **Ceremony Console:** phase orbits, signature-size comparator, clear-sign drawer, tx toasts → Proof Ledger.

## Day 6 — Sun Dec 27: Frontend II (observatory, red room, constellation, satellites)

- [ ] **Observatory:** canary cards (bounty, NUMS proof, live ledger heartbeat), demo trip with the SIMULATION banner.
- [ ] **Red Room:** one-click attack scenarios with on-chain results.
- [ ] **Constellation (guardians)** and **Satellites (sessions)** with the quantum-at-risk gauge.
- [ ] **Proof Ledger** page. **Exposure Index** page.
- [ ] OZ Adapter Kit: `mldsa-verifier` + `canary-policy` + one test against an OZ smart account (P1; if short on time, ship the verifier only).
- [ ] P-256 canary (P1).

## Day 7 — Mon Dec 28: Hardening, docs, video

- [ ] CI: cargo test, proptest, fuzz smoke (60 s), TS tests, Playwright E2E, lint. Badges.
- [ ] Fresh-clone test on a clean machine/VM. Fix anything that needs manual steps.
- [ ] Final docs: readme (fill every tx hash), architecture, teach, tests, BENCHMARKS, `docs/LAZARUS-RFC.md`, `JUDGE.md` (5-minute evaluation path).
- [ ] Accessibility and performance pass (Lighthouse ≥ 90 perf on the landing page with reduced 3D, reduced-motion mode).
- [ ] Record the **90-second video** (script below). Upload unlisted.
- [ ] Deploy the app (Vercel) and services (Fly/Render). Add the live links.

## Day 8 — Tue Dec 29: Buffer and submit

- [ ] Morning: re-run `npm run demo` on testnet, refresh `proof.json`, check every link.
- [ ] Check that the Astral, AegisPQ and VEIL-30 repos don't already ship a canary. If one does, sharpen the README's differentiation table.
- [ ] Write the DoraHacks BUIDL: title, one-liner, the 20-second pitch, rubric table, contract IDs, video, repo.
- [ ] **Submit by 19:00 IST.** Then stop changing code (judges clone what's there).
- [ ] Prepare Didit ID + W-8BEN in case you place.

---

## 90-second demo video script

| Time | Screen | Voice |
|---|---|---|
| 0–8 s | Hero: a G-address types itself, decodes into 32 bytes, becomes a point on a curve | "Every Stellar address *is* a public key. Quantum computers turn public keys into private keys." |
| 8–18 s | The curve tries to "migrate"; a red ghost signature arrives first | "And after Q-Day, you can't migrate: the attacker signs your migration first." |
| 18–32 s | Genesis: passkey touch, lattice crystallizes, Arm tx lands | "QuantaSwitch commits your post-quantum key today. One passkey touch. Nothing about daily use changes." |
| 32–45 s | Observatory: canary card, NUMS derivation, bounty | "This canary holds a bounty behind a key no one knows. Only someone who breaks Ed25519 can claim it." |
| 45–60 s | Demo trip (SIMULATION) → every account card flips to LOCKDOWN; a classical spend fails with a tx hash | "When it trips, every QuantaSwitch account stops trusting Ed25519 in the same ledger." |
| 60–75 s | Ceremony: Hybrid → PostQuantum, old key replay fails | "Or switch whenever you like: hybrid first, then pure ML-DSA. The old key is deleted on-chain." |
| 75–85 s | Radar: Exposure Index numbers | "Our radar measures how much of Stellar is still exposed, so nobody migrates blind." |
| 85–90 s | Proof Ledger scroll | "Every claim here has a testnet hash. QuantaSwitch." |

---

## Risk register

| Risk | Likelihood | Impact | Mitigation |
|---|---|---|---|
| ML-DSA cost too high for Hybrid + reads | Medium | High | Day 0 gate. ML-DSA-44 default. Lazy canary latch |
| JS SDK enum encoding friction | Medium | Medium | Generated bindings. CLI fallback for the demo |
| Failing attack txs can't be "landed" on-chain | Medium | Medium | Record both the simulation error and, where possible, a submitted failing tx. Show both in Proof Ledger |
| UI scope explodes | High | High | Build screens in priority order (Hero → Ceremony → Observatory → Red Room → rest). 3D has a 2D fallback from day one |
| Passkey PRF not supported on the demo browser | Medium | Low | Password fallback is the default path in the demo. PRF is shown as an option |
| Hubble query costs/time | Low | Low | Sample by account range, cache the JSON, show the date |
| A competitor ships a canary | Low | Medium | Check on Dec 29. Lead with the *combination* (pre-commitment + canary + break-glass + index) |
| Solo burnout | Medium | High | Sleep ≥ 6 h. The spine is done Day 3, so later days are upside |

## Definition of done (submission)
- Fresh clone → `npm ci && npm run demo` works with no keys.
- 18-row proof table filled with testnet hashes, attacks included.
- App deployed with Hero, Genesis, Ceremony, Observatory, Red Room, Proof Ledger at minimum.
- All seven docs + BENCHMARKS + JUDGE.md in the repo.
- An honest limits section, a built-during statement, a license.
