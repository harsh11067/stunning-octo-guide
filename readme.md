<div align="center">

# QuantaSwitch

### Commit to post-quantum today. Switch in one ledger when Q-Day comes.

**A quantum-migration system for Stellar:** a pre-committed ML-DSA smart account, an on-chain **Quantum Canary** that trips when Ed25519 is publicly broken, a guarded migration ceremony, and a radar that measures how much of Stellar is still exposed.

`Stellar Hacks: Full Orbit` · Soroban · Protocol 30 (CAP-87 ML-DSA) · Testnet

[Live app](#) · [90-second video](#) · [Proof ledger](./proof.json) · [Architecture](./architecture.md) · [Learn the concepts](./teach.md)

</div>

---

> **Built during Full Orbit.** All code in this repository was written during the submission period (first commit: `2026-12-21`). See the commit history.

## The problem in one picture

```
G A B C . . .   ← your Stellar address
└─────────────── is literally your Ed25519 public key.
                 A quantum computer running Shor's algorithm turns it into your secret key.
                 And once that's possible, your account can't migrate safely:
                 the attacker signs the "migration" first.
```

## What QuantaSwitch does

| | |
|---|---|
| 🧬 **Armed mode** | Commit `H(ML-DSA pubkey)` on-chain today, with proof of possession. Keep your normal signing flow. Admin actions already need the PQ key, so a future attacker can't re-key you. |
| 🐤 **Quantum Canary** | A bounty locked behind an Ed25519 key that **no one knows** (RFC 9380 nothing-up-my-sleeve point). A valid signature can exist only if Ed25519 is broken. When it trips, every subscribed account locks out classical signatures — no oracle, no admin. |
| 🔁 **Migration ceremony** | `Classical → Armed → Hybrid → PostQuantum`. Hybrid needs Ed25519 **and** ML-DSA, so you're safe if either one holds. Finalize deletes the Ed25519 key on-chain. |
| 🛡️ **Guardians + veto** | M-of-N guardians (which can be other QuantaSwitch PQ accounts) recover your key after a delay. You veto with your PQ key or break-glass key. |
| 🧯 **Hash-based break-glass** | A one-time WOTS key (SHA-256 only) on a printed sheet. If lattice cryptography ever breaks, you still have a way back. |
| 🛰️ **Quantum-bounded sessions** | Daily spending via short-lived capped keys. The UI shows your maximum quantum exposure as a number: *cap × lifetime*. |
| 📡 **Q-Radar** | Paste any address: see its exposure, value at risk and a step-by-step migration plan. Plus a network-wide **Exposure Index** of exposed and dormant value. |

## Quick start (judges)

```bash
git clone https://github.com/<you>/quantaswitch && cd quantaswitch
npm ci
npm run demo          # uses pre-deployed testnet contracts, Friendbot-funds fresh keys,
                      # runs the whole ceremony + every attack, prints tx links, writes proof.json
npm run app           # http://localhost:5173  (no wallet extension needed)
```

Requirements: Node ≥ 20. Optional for rebuilding contracts: Rust stable, `wasm32v1-none` target, Stellar CLI ≥ 30.0.1.

```bash
npm run contracts:test    # cargo test (all contracts)
npm run test              # TS unit + integration (local)
npm run deploy -- --network testnet   # full redeploy, rewrites deployments.json
```

No secrets are needed. `.env.example` documents optional settings (your own RPC, sponsor URL).

## What the demo proves (each row = a testnet transaction)

| # | Step | Expected | Tx |
|---|---|---|---|
| 1 | Deploy account via factory (deterministic address) | ✅ | `…` |
| 2 | Spend 10 XLM with Ed25519 (Classical) | ✅ | `…` |
| 3 | **Arm**: commit ML-DSA-65 key hash + proof of possession, subscribe to canary, sunset 2030 | ✅ | `…` |
| 4 | Ed25519 tries to rotate the PQ key (Admin) without ML-DSA | ❌ `InsufficientSignature` | `…` |
| 5 | Ed25519 spends above the allowance | ❌ `AllowanceExceeded` | `…` |
| 6 | Session key buys 5 USDC within its cap | ✅ | `…` |
| 7 | Session key exceeds its cap | ❌ `SessionCapExceeded` | `…` |
| 8 | **Begin migration** (Ed25519 + ML-DSA) → Hybrid | ✅ | `…` |
| 9 | Ed25519 alone tries to spend in Hybrid | ❌ | `…` |
| 10 | **Finalize** → PostQuantum, Ed25519 key deleted | ✅ | `…` |
| 11 | Old Ed25519 key signs a fresh transfer | ❌ `NoClassicalKey` | `…` |
| 12 | Replay of an old signed auth entry | ❌ (nonce consumed) | `…` |
| 13 | Guardians start recovery → owner vetoes with ML-DSA | ✅ / ✅ | `…` |
| 14 | Guardians start recovery → delay passes → executes | ✅ | `…` |
| 15 | **Demo canary trip** (SIMULATION key) → `sync_canaries` → Armed account locks down | ✅ | `…` |
| 16 | Ed25519 spend after lockdown | ❌ | `…` |
| 17 | Front-run: copied canary signature submitted by another claimant | ❌ | `…` |
| 18 | Break-glass WOTS rotate, then reuse of the same sheet | ✅ / ❌ | `…` |

All hashes are also in [`proof.json`](./proof.json) with Stellar Expert links.

## Deployed contracts (testnet)

| Contract | ID |
|---|---|
| `quanta-factory` | `C…` |
| `quantum-canary` (Ed25519 NUMS, **real**) | `C…` |
| `quantum-canary-p256` (P-256 NUMS) | `C…` |
| demo-canary (known key, **SIMULATION**) | per-run, see `proof.json` |
| Example `quanta-account` (PostQuantum) | `C…` |

**Verify the canary key yourself:** `npm run verify:nums` recomputes the target point from the published string with RFC 9380 `edwards25519_XMD:SHA-512_ELL2_RO_` and compares it to the on-chain value.

## How it maps to the judging criteria

| Criterion | Where to look |
|---|---|
| **Working product (30%)** | `npm run demo` + the table above. The web app runs the same flows. Every claim has a tx hash |
| **Innovation (25%)** | Canary contract (`contracts/quantum-canary`), Armed-mode pre-commitment, lattice + hash algorithm diversity, Exposure Index |
| **Market fit (25%)** | Follows SDF's Quantum Preparedness Plan stage by stage: contract accounts in 2026, classic PQ signers in 2027 (the planner already has an in-place mode stub), the dormant-account question (Radar + `docs/LAZARUS-RFC.md`). Wallets integrate via the SDK or the OZ Adapter Kit |
| **Code quality (20%)** | `tests.md`: phase invariants as property tests, noble ↔ host ML-DSA interop vectors, fuzzed signature decoding, `BENCHMARKS.md` with CPU/memory/fee per auth mode, CI badges |

## Architecture at a glance

```
browser / CLI ── @quantaswitch/sdk ── sponsor (fee payer) ──► Stellar RPC
     │                                                         │
  key vault (passkey PRF → ML-DSA seed; WOTS sheet)            ├─ quanta-factory ─► quanta-account (C…)
                                                               │                     │ __check_auth: phase × class × signature
watchtower ── gap-aware events · sync_canaries · TTL keeper ───┤                     └─ reads ─► quantum-canary(ies)
radar ── Horizon + RPC + Hubble ── scanner · planner · index   └─ SACs (XLM, USDC)
```

Full design: [`architecture.md`](./architecture.md).

## Honest limits

- **Testnet only. Not audited.** Do not use with real funds.
- **Only the account's own authorization is post-quantum.** Transaction source/fee payer signatures and consensus remain Ed25519 on Stellar today. The sponsor relayer means *you* hold no Ed25519 key, but the network envelope is still Ed25519 until SDF's later stages.
- **The canary detects public breaks.** A silent attacker may never trip it. That's why sunset, panic and Hybrid/PostQuantum exist independently of it.
- **Armed accounts can lose up to their classical allowance** to a quantum attacker before lockdown latches. That number is shown in the UI.
- ML-DSA (FIPS 204) is young. The break-glass path is hash-based for that reason.
- The passkey-derived PQ root is only as strong as your authenticator.
- Exposure Index numbers are a dated snapshot of SDF's Hubble data; method and query are in `scripts/exposure-index.sql`.

## Prior art and credits

- Stellar's ML-DSA account example (CAP-87 host functions, sizes, context, re-simulation).
- Strongroom and mldsa-smart-account-demo: ML-DSA vaults/accounts in this hackathon. QuantaSwitch differs by the canary, pre-commitment phases, guardians with veto, hash-based break-glass, capped sessions, migration planner and exposure index.
- Nebula (SCF): XMSS hash-based wallet on Stellar.
- Sattath & Wyborski, *Protecting Quantum Procrastinators with Signature Lifting* (quantum canaries concept).
- `@noble/post-quantum`, `@noble/curves` by Paul Miller. OpenZeppelin Stellar Contracts.

## License

Apache-2.0
