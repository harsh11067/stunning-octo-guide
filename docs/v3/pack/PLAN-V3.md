# QuantaSwitch v3 — PLAN-V3.md

## The honest re-plan
- **Now:** Sat Dec 26, midday IST. **Personal deadline:** Tue Dec 29, 19:00 IST (hard: Dec 30, 01:30 IST). About **3¼ build days**.
- The v2 cut (vault, envelope, ladder, Release Guard, dormancy) **plus** the v3 research recommendations don't both fit. This plan **replaces PLAN-V2's hackathon cut**. The research shows the 2024–2026 losses come from *authority abuse*, so v3's defenses beat CAP-85 Release Guard for judge impact and real-world relevance. Release Guard moves to the roadmap. (v1 contracts are non-upgradeable, so there's no upgrade risk to defend against yet.)
- **Rule unchanged:** v1 stays deployed and verified. New work lives in a new crate (`quanta-account-v3`), a new factory and a `v3` + `lab` section in `proof.json`.

## Hackathon cut, in priority order
Ship top-down. Whatever is solid by Dec 29 morning ships; the rest stays as design.

| P | Item | From | Why first | Est. |
|---|---|---|---|---|
| 1 | **Envelope v3:** epoch + contract-enforced lifetime per class | v2 + A7 | Small; kills pre-signed authority (Drift/WazirX/Binance-7702 class) | 0.25 d |
| 2 | **EBA core:** approve ban, function allowlist, destination classes, global velocity windows | A1 | Bitget/BigONE/drainer class; the base for everything else | 0.75 d |
| 3 | **Minimal queue + genesis haven + `sweep_to_haven`** | v2 (simplified) | New-destination delay and breaker need somewhere to put money | 0.5 d |
| 4 | **Breaker** (trip on the successful outflow that crosses the line) | A4 | Binance/Coincheck class at machine speed | 0.25 d |
| 5 | **Minimal Intent Verifier** (Rust CLI, one decoder, 2-RPC agreement, ML-DSA co-sign) + contract flags | A3 | The only answer to Bybit-class | 0.75 d |
| 6 | **Honey keys** (committed sessions, bait budget, trip-on-use) | A5 | Novel; demo-friendly | 0.5 d |
| 7 | **Destination integrity** (first-time delay via queue; lookalike blocker in app + verifier) | A6 | Poisoning class; mostly client-side | 0.25 d |
| 8 | **EBX `execute`** with bounds | A2 | Most innovative; stretch | 0.5 d |
| 9 | **Replay Lab** scenarios 1–9 + Lab page | REPLAY-LAB | The judging moment | 0.5 d |

Total ≈ 4.25 d. **Cut line:** if behind on the evening of Dec 27, drop P8 (EBX stays fully specified) and lab #9. If behind on Dec 28, drop P6 to a scripted demo with one honey key.

## Day by day

### Sat Dec 26 (afternoon → night)
- [ ] Revoke the Telegram bot token (still pending from the v1 report).
- [ ] Crate `quanta-account-v3` (copy the v1 core; v1 untouched). Envelope v3 (P1) + tests.
- [ ] EBA policy types and `__check_auth` classification (P2): approve ban, fn allowlist, destination classes, global windows. Tests for every rejection path.
- [ ] Spike: `authorize_as_current_contract` + `invoke_contract` from inside the account (needed for P8; decide go/no-go for EBX by tonight).

### Sun Dec 27
- [ ] Queue (transfer only) + genesis haven + `sweep_to_haven` (P3).
- [ ] Breaker (P4). Property test: windows and the trip never exceed `hard_bps`.
- [ ] Verifier contract side: `VerifierCfg`, flag computation, co-signature check (P5a).
- [ ] `qs-verify` Rust CLI: decode, flags, 2-RPC agreement, ML-DSA-65 sign (P5b).
- [ ] Deploy v3 to testnet.

### Mon Dec 28
- [ ] Honey keys (P6) + destination integrity (P7).
- [ ] EBX (P8) if the spike passed.
- [ ] Lab harness + scenarios 1–8 (+9 with EBX). Record tx hashes.
- [ ] UI: Lab page, Policy panel, verifier handoff (QR/file), breaker and honey status (`FRONTEND-V3.md`).

### Tue Dec 29 (until 19:00 IST)
- [ ] Readme: add **"v3: Authority Integrity — 9 historical attacks replayed on testnet"** with the lab table. Keep v1 first and v3 second; v2 is a design doc.
- [ ] `SUBMISSION.md`: a one-paragraph v3 story + honest limits. `DECISIONS.md`: decisions 16+ (approve ban, trip-on-success, committed sessions, verifier can't authorize alone).
- [ ] Fresh clone: `npm ci && npm run verify && npm run lab`.
- [ ] Optional video: v1 canary moment → v3 Bybit replay (verifier shows the truth, the contract refuses).
- [ ] Submit. Stop changing code.

## The pitch after v3
"Ten years of crypto theft taught one lesson: the money is lost through *valid signatures*, produced by lying screens, lying servers and deceived people. QuantaSwitch lets the **contract** say no. It enforces what a signature is allowed to mean, needs a second independently built verifier to agree before anything dangerous, freezes itself at machine speed, and sets honey keys that attackers can't tell from real ones. We replayed Coincheck, Binance, Bybit, Bitget, Drift, Ronin, address poisoning and drainers on testnet. Here's every failed attack transaction. And it's post-quantum."

## Roadmap after Dec 29

| When | What |
|---|---|
| Jan 2027 | EBX if not shipped; second verifier decoder; mobile verifier; Agent Mandates (A8); recovery probation + haven landing (A9) |
| Feb 2027 | Use-time executable verification (A10); Release Guard on CAP-85 (v2 design) incl. frontend bundle registry (A12); fail-closed storage test suite |
| Q1 2027 | Coercion features (A11) with user research; entropy assurance + cohort tripwire; audit; mainnet |
| 2027 | SEPs: Soroban clear-signing/intent summary, Effect Bounds, Compromise Attestation; CAP proposal for classic outflow limits (see `RESEARCH-AGENDA.md`) |
