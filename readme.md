<div align="center">

# QuantaSwitch

### Commit to post-quantum today. Switch in one ledger when Q-Day comes.

**A quantum-migration system for Stellar:** a pre-committed ML-DSA smart account, an on-chain **Quantum Canary** that trips when Ed25519 is publicly broken, a guarded migration ceremony, and a radar that measures how much of Stellar is still exposed.

`Stellar Hacks: Full Orbit` · Soroban · Protocol 30 (CAP-87 ML-DSA) · Testnet

[Proof ledger](./proof.json) · [Architecture](./architecture.md) · [Design decisions](./docs/DECISIONS.md) · [Benchmarks](./docs/BENCHMARKS.md) · [Learn the concepts](./teach.md)

</div>

---

> **Built during Full Orbit.** All code in this repository was written during the submission period (first commit: `2026-12-23`). See the commit history.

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
| 🛡️ **Guardians + veto** | M-of-N guardians (which can be other QuantaSwitch PQ accounts) recover your key after a delay. You veto with both your keys, or with the break-glass phrase. |
| 🧯 **Hash-based break-glass** | A one-time WOTS key (SHA-256 only), written down as 24 words. If lattice cryptography ever breaks, you still have a way back. |
| 🛰️ **Quantum-bounded sessions** | Daily spending via short-lived capped keys. `quantum_at_risk()` returns your maximum exposure as a number. |
| 📡 **Q-Radar** | Paste any address: see its exposure, value at risk and a step-by-step migration plan. A query for a network-wide Exposure Index is written but not run yet. |

## Quick start (judges)

```bash
git clone <this repository> quantaswitch && cd quantaswitch
npm ci
npm run verify        # checks every claim below against testnet: canary key, code, all transactions
npm run demo          # about 2 minutes: runs the whole ceremony and every attack with fresh keys
```

Node ≥ 22.13 is all you need. No secrets, no wallet, no local network.

Try it by hand:

```bash
npm run quanta -- init                        # a new account, armed with ML-DSA-65
npm run quanta -- status
npm run quanta -- spend <G… or C…> 101 --with classical    # refused: over the Ed25519 allowance
npm run quanta -- migrate begin
npm run quanta -- migrate finalize            # deletes the Ed25519 key
npm run quanta -- scan <any Stellar address>  # how exposed is it?
```

Rebuild and test the contracts:

```bash
npm run setup             # installs Rust 1.93.0 and Stellar CLI 30.1.0 into $HOME
npm run contracts:build
npm run contracts:test    # the suite in contracts/tests
npm test                  # SDK, sponsor, watchtower, radar, CLI
```

Services (each works without configuration; options in `.env.example`): `npm run sponsor`, `npm run watchtower`, `npm run radar`.

## What the demo proves

Every row is a testnet transaction. The attacks are really submitted, with valid fees and enough resources, and the script only accepts them if they fail on chain with exactly this error.

<!-- proof:start -->
Run of 2026-12-23 04:36 UTC.

| # | Step | Outcome on chain | Tx |
|---|---|---|---|
| 1 | deploy via factory at the predicted address | ✅ | [`b98f4cea…`](https://stellar.expert/explorer/testnet/tx/b98f4ceab65bfe49dc80fb5d71a20607374d1ba088cf1f05505a8678bb674e5b) |
| 2 | Classical: Ed25519 spends 10 XLM | ✅ | [`3132dd4e…`](https://stellar.expert/explorer/testnet/tx/3132dd4ef9e0a8e0347e4266d0e551f650b1142f72fb2998011f2c46c3a0c838) |
| 3 | ARM: commit ML-DSA-65 key with proof of possession, canary, sunset 2030 | ✅ | [`549c1930…`](https://stellar.expert/explorer/testnet/tx/549c1930dd59808299e8992d3d1485285ffc8bb2fa0f4c36b2d6cdad132d1dd4) |
| 4 | Armed: forged Ed25519 tries to replace the PQ key | ❌ `InsufficientSignature` | [`2784968a…`](https://stellar.expert/explorer/testnet/tx/2784968abab964d2e0da8fc78ecdfa1c7100a8e450ff817b6434534a9f0eae90) |
| 5 | Armed: Ed25519 spends above its allowance | ❌ `AllowanceExceeded` | [`db70761b…`](https://stellar.expert/explorer/testnet/tx/db70761bcc5e9ba9690360188685101d2cf14fe7d7cec8f5d7a1996b8fa27170) |
| 6 | session key spends 5 XLM within its cap | ✅ | [`d133e55b…`](https://stellar.expert/explorer/testnet/tx/d133e55bf1abfb2a4062662e7716c60a9a284c38c6ed7c014353eb276d8e251c) |
| 6a | add a session key capped at 5 XLM per hour | ✅ | [`46a065a3…`](https://stellar.expert/explorer/testnet/tx/46a065a342c164368f026a45a22887fe214e41731f06a8643f10b1598b4f9ab0) |
| 7 | session key exceeds its cap | ❌ `SessionCapExceeded` | [`fb80453f…`](https://stellar.expert/explorer/testnet/tx/fb80453f0528034a3a10bed4ae84648535c8fb8eb9b9443acd8d1326c2126221) |
| 8 | begin migration with Ed25519 + ML-DSA → Hybrid | ✅ | [`7d162f1a…`](https://stellar.expert/explorer/testnet/tx/7d162f1a12e0d02e065d8551f22c4bed7d01d8c711a82217c2cc3ed5203760af) |
| 9 | Hybrid: Ed25519 alone tries to spend | ❌ `InsufficientSignature` | [`9325dc4a…`](https://stellar.expert/explorer/testnet/tx/9325dc4a6a11872c56e58811f31fb7b1e936f7954830e374b03dd29cda2a7dc9) |
| 9b | Hybrid: Ed25519 + ML-DSA spend | ✅ | [`bb8aea72…`](https://stellar.expert/explorer/testnet/tx/bb8aea72b72bea3f0ea4046e5dc1b8875175d9b18a1302c7dd683f0b0aa76653) |
| 10 | finalize → PostQuantum, Ed25519 key deleted on chain | ✅ | [`abe740e3…`](https://stellar.expert/explorer/testnet/tx/abe740e3739fa92b6ff02a77fef6dbb642e0aac9e6ed7d3a43fd23dbcb0636e2) |
| 11 | the old Ed25519 key signs a fresh transfer | ❌ `NoClassicalKey` | [`4641d3ed…`](https://stellar.expert/explorer/testnet/tx/4641d3ed7fe57c4ce00030a2fe9275ea9e21a59e2a7839970e772fa3085af494) |
| 12 | replay of that exact signed authorization | ❌ `NonceUsed` | [`c6074438…`](https://stellar.expert/explorer/testnet/tx/c60744381df4aabc16f6d10d43048075befa4be6a15b9408dd36aa9ef25549b4) |
| 12a | PostQuantum: ML-DSA-65 spends 1 XLM | ✅ | [`ca27b3a1…`](https://stellar.expert/explorer/testnet/tx/ca27b3a1388b5c170ac206ae00ebce260c0f4a6be25d5740425a75a8b84da258) |
| 13a | 2 of 2 post-quantum guardians start a recovery | ✅ | [`b6eae701…`](https://stellar.expert/explorer/testnet/tx/b6eae70116bdd5f5a99e005607fe999e56c04aec68e90878fee8aa39c062d383) |
| 13b | the owner vetoes it | ✅ | [`1c553a5c…`](https://stellar.expert/explorer/testnet/tx/1c553a5cb45419a458b38047bf1ce0318e4ada8aaf9d94edcc30fe1ebf2b2873) |
| 14 | anyone executes it after the delay | ✅ | [`6c98c2d0…`](https://stellar.expert/explorer/testnet/tx/6c98c2d07c98b66461b8dbfffc9fc804eb5713e5ca357bf87d9f84e1a0b2d2af) |
| 14a | guardians start a second recovery | ✅ | [`15b7ab0c…`](https://stellar.expert/explorer/testnet/tx/15b7ab0c0970ee51c92fa996e5d76c212690b891cb64567f7761cdab0e270c11) |
| 14b | executing before the delay has passed | ❌ `RecoveryNotReady` | [`f82a9188…`](https://stellar.expert/explorer/testnet/tx/f82a918807021d3dd237ba31342a312a362c09bb3976449c1c826348ae303a73) |
| 14c | the recovered key spends | ✅ | [`d7dbde7a…`](https://stellar.expert/explorer/testnet/tx/d7dbde7afb7086ebc35e2b5155de06c3e189b77801d4a1a7a06365c81920eaaa) |
| 15 | sync_canaries (permissionless) → LOCKDOWN | ✅ | [`cb6472b5…`](https://stellar.expert/explorer/testnet/tx/cb6472b58f3b31a409c7118c2710365643bddf6489da9babe762a08ecf157c02) |
| 15a | Armed: Ed25519 works while the canary is alive | ✅ | [`bfe460c4…`](https://stellar.expert/explorer/testnet/tx/bfe460c45305ab1ca94d708cc2f2a0903f9cdd0cfaafae774e825ed7f0946595) |
| 15b | SIMULATION canary trips and pays its bounty | ✅ | [`41fbdf87…`](https://stellar.expert/explorer/testnet/tx/41fbdf87e98a5c827741e05ae3d2c414e24a3de23e2e9c0d4a8a822a3db2ff70) |
| 16 | Ed25519 spend after lockdown | ❌ `LockedDown` | [`94ec2bf1…`](https://stellar.expert/explorer/testnet/tx/94ec2bf1071c6dd42f4f17f906cef6e5b4ecb988fdc997762b90a0b216bb881e) |
| 16b | ML-DSA still controls the account | ✅ | [`582b8ba8…`](https://stellar.expert/explorer/testnet/tx/582b8ba8435359b8fed00fa65f538abcc6d8ce71cfb174ec1a3f309173c77575) |
| 17 | front-runner submits a copied canary signature | ❌ `InvalidSignature` | [`084f58de…`](https://stellar.expert/explorer/testnet/tx/084f58de912013d0f343ede36caf718787312f28b899e138e5a40c576a2c0260) |
| 18 | the same sheet is used a second time | ❌ `BreakGlassInvalid` | [`bf94911d…`](https://stellar.expert/explorer/testnet/tx/bf94911dd4cdbfa473fdcb11b3d127fdb9263e4ef42db6b0c03b4a672a6f8888) |
| 18a | break-glass: WOTS signature installs a new PQ key and sheet | ✅ | [`c59ea831…`](https://stellar.expert/explorer/testnet/tx/c59ea831a233180373b4067581ba18164bd5400a3913a918abbe90592e0f5692) |
<!-- proof:end -->

The delays are shortened so that the demo finishes: the guardian delay is 10 ledgers and the hybrid phase 1 ledger. Rows 15 to 17 use a **simulation** canary whose key is public. Nobody has broken Ed25519.

## Deployed contracts (testnet)

<!-- contracts:start -->
| Contract | ID |
|---|---|
| `quanta-factory` | [`CBGLUBI6UJHE74OBEB3PPS46Z44X7AJUJSA2EJNVTZQCP2YVNKA3DJL6`](https://stellar.expert/explorer/testnet/contract/CBGLUBI6UJHE74OBEB3PPS46Z44X7AJUJSA2EJNVTZQCP2YVNKA3DJL6) |
| `quantum-canary`, the **real** one: nobody knows its key | [`CCGU5SBDES6XP3AGTPAOSLBWLR6UUQSQJHFSKAEBXFJNFI7U3D524FDG`](https://stellar.expert/explorer/testnet/contract/CCGU5SBDES6XP3AGTPAOSLBWLR6UUQSQJHFSKAEBXFJNFI7U3D524FDG) |
| Example `quanta-account`, now PostQuantum | [`CC6BUVGEQVILUKZQA46DRRV7GL6OUQTMCWBYHACSWQPAKWPZIFJ6NTHH`](https://stellar.expert/explorer/testnet/contract/CC6BUVGEQVILUKZQA46DRRV7GL6OUQTMCWBYHACSWQPAKWPZIFJ6NTHH) |
| Demo canary, **SIMULATION**: its key is public | [`CC6DMBVKBHKYDAWUZEYZBJGOPT2SXKBN5UWEKAUAU6IU4IIUXW6RDC6Y`](https://stellar.expert/explorer/testnet/contract/CC6DMBVKBHKYDAWUZEYZBJGOPT2SXKBN5UWEKAUAU6IU4IIUXW6RDC6Y) |
<!-- contracts:end -->

**Verify the canary key yourself:** `npm run verify` recomputes the target point from the published string with RFC 9380 `edwards25519_XMD:SHA-512_ELL2_RO_` and compares it to the on-chain value.

## How it maps to the judging criteria

| Criterion | Where to look |
|---|---|
| **Working product** | `npm run verify`, `npm run demo`, and the table above |
| **Innovation** | The canary (`contracts/quantum-canary`), pre-commitment in Armed mode, lattice **and** hash-based keys in one account |
| **Market fit** | Works for accounts today, ahead of native post-quantum signers on Stellar. The planner moves a classic account's balances over, and the sponsor means users need no Ed25519 fee key |
| **Code quality** | [`docs/TESTING.md`](./docs/TESTING.md): the authorization table in `architecture.md` *is* the test, property tests of the invariants, TypeScript ↔ Rust ↔ host vectors, mutation testing |

## Architecture at a glance

```
your app / CLI ─ @quantaswitch/sdk ── sponsor (fee payer) ──► Stellar RPC
     │                                                         │
  ML-DSA seed · 24-word break-glass phrase                     ├─ quanta-factory ─► quanta-account (C…)
                                                               │                     │ __check_auth: phase × class × signature
watchtower ── gap-aware events · sync_canaries · TTL keeper ───┤                     └─ reads ─► quantum-canary(ies)
radar ── Horizon + RPC ── scanner · migration planner          └─ token contracts
```

Full design: [`architecture.md`](./architecture.md).

## Honest limits

- **Testnet only. Not audited.** Do not use with real funds.
- **Only the account's own authorization is post-quantum.** Transaction source/fee payer signatures and consensus remain Ed25519 on Stellar today. The sponsor relayer means *you* hold no Ed25519 key, but the network envelope is still Ed25519 until SDF's later stages.
- **The canary detects public breaks.** A silent attacker may never trip it. That's why sunset, panic and Hybrid/PostQuantum exist independently of it.
- **Armed accounts can lose up to their classical allowance** to a quantum attacker before lockdown latches. `quantum_at_risk()` returns that number.
- ML-DSA (FIPS 204) is young. The break-glass path is hash-based for that reason.
- The CLI keeps testnet keys unencrypted in `.quanta/`, readable only by you.
- **Not finished:** the web app, passkey-derived keys in a browser (the SDK has the derivation, nothing uses it yet), a P-256 canary, an OpenZeppelin adapter, and the Exposure Index numbers (`scripts/exposure-index.sql` is written but not run).

## Prior art and credits

- Stellar's ML-DSA account example (CAP-87 host functions, sizes, context, re-simulation).
- Strongroom and mldsa-smart-account-demo: ML-DSA vaults/accounts in this hackathon. QuantaSwitch adds the canary, pre-commitment phases, guardians with veto, hash-based break-glass, capped sessions and a migration planner.
- Nebula (SCF): XMSS hash-based wallet on Stellar.
- Sattath & Wyborski, *Protecting Quantum Procrastinators with Signature Lifting* (quantum canaries concept).
- `@noble/post-quantum`, `@noble/curves` by Paul Miller. OpenZeppelin Stellar Contracts.

## License

Apache-2.0
