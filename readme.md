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
Run of 2026-12-23 03:57 UTC.

| # | Step | Outcome on chain | Tx |
|---|---|---|---|
| 1 | deploy via factory at the predicted address | ✅ | [`b9900b17…`](https://stellar.expert/explorer/testnet/tx/b9900b17e40b992b152fc32e7f52384d3ff679d122969dc672a1ab80a9f8c920) |
| 2 | Classical: Ed25519 spends 10 XLM | ✅ | [`d59ace74…`](https://stellar.expert/explorer/testnet/tx/d59ace742b91d230416d937535d786a7e38e7e9c98c21d7ee5ea08f234bcbb27) |
| 3 | ARM: commit ML-DSA-65 key with proof of possession, canary, sunset 2030 | ✅ | [`975a3af3…`](https://stellar.expert/explorer/testnet/tx/975a3af3aa6fd68339f2721046bc8b196e9b5b77c2712bf2af23ad5c6e094fbb) |
| 4 | Armed: forged Ed25519 tries to replace the PQ key | ❌ `InsufficientSignature` | [`e86fa28c…`](https://stellar.expert/explorer/testnet/tx/e86fa28c8222fb50e31176425957c7f76265902f78822a07c3362fbcac067c4c) |
| 5 | Armed: Ed25519 spends above its allowance | ❌ `AllowanceExceeded` | [`210212ae…`](https://stellar.expert/explorer/testnet/tx/210212ae22f7cace51021332bbd88ce6fe9118f098ced8b0a5f711b46a5e8944) |
| 6 | session key spends 5 XLM within its cap | ✅ | [`93a65f3d…`](https://stellar.expert/explorer/testnet/tx/93a65f3df9f59d9ba16924d0e26c40b8d19c2d6694bedd171efbb38a751266bd) |
| 6a | add a session key capped at 5 XLM per hour | ✅ | [`c9ebfb44…`](https://stellar.expert/explorer/testnet/tx/c9ebfb443d53cc57f43963841bf2e3a377df1df5095a925bb17c35d5419d363c) |
| 7 | session key exceeds its cap | ❌ `SessionCapExceeded` | [`672003a3…`](https://stellar.expert/explorer/testnet/tx/672003a336d254d2f7ca6c640594b03bc7c1f4515521a56a39edca5c8ea7eee2) |
| 8 | begin migration with Ed25519 + ML-DSA → Hybrid | ✅ | [`c606e96b…`](https://stellar.expert/explorer/testnet/tx/c606e96bedeaf7721666640d75bee24ef1f853244e0ee87b2c0ec9d679973cfc) |
| 9 | Hybrid: Ed25519 alone tries to spend | ❌ `InsufficientSignature` | [`5c1721f6…`](https://stellar.expert/explorer/testnet/tx/5c1721f619098eb7f21346d911d05c95dd645bc29babd375285cb84c4dfb57ef) |
| 9b | Hybrid: Ed25519 + ML-DSA spend | ✅ | [`47b014e4…`](https://stellar.expert/explorer/testnet/tx/47b014e4db6a2ef9a5a2d92bc93f4f325490c3be87df3965ce3c2eae9b5707d6) |
| 10 | finalize → PostQuantum, Ed25519 key deleted on chain | ✅ | [`09b134af…`](https://stellar.expert/explorer/testnet/tx/09b134af62474b0a688521806b292c9b8499524dab7c3456fca4c57da3fb09a0) |
| 11 | the old Ed25519 key signs a fresh transfer | ❌ `NoClassicalKey` | [`e32752af…`](https://stellar.expert/explorer/testnet/tx/e32752af1dfbcb69caa912edaa509f35da2cecd44dcb8517f8a6f0ac8584db66) |
| 12 | replay of that exact signed authorization | ❌ `NonceUsed` | [`4ca04e04…`](https://stellar.expert/explorer/testnet/tx/4ca04e04d109256ad9fd4e4c8c55e8aa1dda50413efd9c45739f9c1dcfe1277e) |
| 12a | PostQuantum: ML-DSA-65 spends 1 XLM | ✅ | [`b4715b96…`](https://stellar.expert/explorer/testnet/tx/b4715b96de14ee0d6b2f55f4b9d89224941268f4912b3c425c0395010994ea40) |
| 13a | 2 of 2 post-quantum guardians start a recovery | ✅ | [`bce6fedd…`](https://stellar.expert/explorer/testnet/tx/bce6fedd2b7828dfef3e40b68ecb49d5bb2ddd5f084dd55b1aa08b9b62dee974) |
| 13b | the owner vetoes it | ✅ | [`0b131620…`](https://stellar.expert/explorer/testnet/tx/0b1316205a20695305476be8badf45c122217ebfc01239dc1df243340cb8d30b) |
| 14 | anyone executes it after the delay | ✅ | [`50a79573…`](https://stellar.expert/explorer/testnet/tx/50a7957344c40ff6a227923e8421f209d0980dd0cf6a14d0618133af902596b9) |
| 14a | guardians start a second recovery | ✅ | [`bb0cf5d7…`](https://stellar.expert/explorer/testnet/tx/bb0cf5d7329abf53c4ccef90ca0c4740680f137e40a4d258fd684b2498887796) |
| 14b | executing before the delay has passed | ❌ `RecoveryNotReady` | [`bcf85950…`](https://stellar.expert/explorer/testnet/tx/bcf859507ec5c4817dca4c83b2b2a7a64d9b495c73fcb8f2dd7fbbc916d324fb) |
| 14c | the recovered key spends | ✅ | [`44ba276e…`](https://stellar.expert/explorer/testnet/tx/44ba276ea03ee84607cda0ae0633a6c8baf6a2eac0da04f8d92ac8ecef8c8e91) |
| 15 | sync_canaries (permissionless) → LOCKDOWN | ✅ | [`e4aa7684…`](https://stellar.expert/explorer/testnet/tx/e4aa768436b71d0e677b4cf469a38601badbe206fa1659f2ade5ec77028a8279) |
| 15a | Armed: Ed25519 works while the canary is alive | ✅ | [`35c3b6aa…`](https://stellar.expert/explorer/testnet/tx/35c3b6aaf92ae42ce0678388aa56fd328cb220ecd5a968e6d54a99b615c4bbbc) |
| 15b | SIMULATION canary trips and pays its bounty | ✅ | [`da1a86b1…`](https://stellar.expert/explorer/testnet/tx/da1a86b12d8b3a6f6b0c41164737c930e60e49b81d182b10798a5a33050b5817) |
| 16 | Ed25519 spend after lockdown | ❌ `LockedDown` | [`5cc61031…`](https://stellar.expert/explorer/testnet/tx/5cc61031565a3ecfd4fd545212901defbca31c313a5995319c08841b3a403438) |
| 16b | ML-DSA still controls the account | ✅ | [`c0f9012b…`](https://stellar.expert/explorer/testnet/tx/c0f9012b2b3731ef7567b04072d5e024b8ff26da05da277d52c90221d9cc44f6) |
| 17 | front-runner submits a copied canary signature | ❌ `InvalidSignature` | [`96d7a675…`](https://stellar.expert/explorer/testnet/tx/96d7a675d195fb53004d0d6facfffaf8424c22f97f045a0687b5f6d3ae9970e4) |
| 18 | the same sheet is used a second time | ❌ `BreakGlassInvalid` | [`324fa7ab…`](https://stellar.expert/explorer/testnet/tx/324fa7ab80e70bb0c7da842761c0ff246b6f4427cb225fc4f8451b13feeb43a9) |
| 18a | break-glass: WOTS signature installs a new PQ key and sheet | ✅ | [`150ca4fe…`](https://stellar.expert/explorer/testnet/tx/150ca4fe2fdad497fee54edb560d58e72f172a7a379b47ab987c8ca5b0524246) |
<!-- proof:end -->

The delays are shortened so that the demo finishes: the guardian delay is 10 ledgers and the hybrid phase 1 ledger. Rows 15 to 17 use a **simulation** canary whose key is public. Nobody has broken Ed25519.

## Deployed contracts (testnet)

<!-- contracts:start -->
| Contract | ID |
|---|---|
| `quanta-factory` | [`CBGLUBI6UJHE74OBEB3PPS46Z44X7AJUJSA2EJNVTZQCP2YVNKA3DJL6`](https://stellar.expert/explorer/testnet/contract/CBGLUBI6UJHE74OBEB3PPS46Z44X7AJUJSA2EJNVTZQCP2YVNKA3DJL6) |
| `quantum-canary`, the **real** one: nobody knows its key | [`CCGU5SBDES6XP3AGTPAOSLBWLR6UUQSQJHFSKAEBXFJNFI7U3D524FDG`](https://stellar.expert/explorer/testnet/contract/CCGU5SBDES6XP3AGTPAOSLBWLR6UUQSQJHFSKAEBXFJNFI7U3D524FDG) |
| Example `quanta-account`, now PostQuantum | [`CAYVUBD7Q5QSUTHHXM6RW2LDZ6DU4OBA4O22XMPKEE2JKMDXIHX5VKPF`](https://stellar.expert/explorer/testnet/contract/CAYVUBD7Q5QSUTHHXM6RW2LDZ6DU4OBA4O22XMPKEE2JKMDXIHX5VKPF) |
| Demo canary, **SIMULATION**: its key is public | [`CD535ASKDDPZ4VLVMQ6SS4KAHM4DPUZMRZSUAKVVFANDJQMW5AW53XW7`](https://stellar.expert/explorer/testnet/contract/CD535ASKDDPZ4VLVMQ6SS4KAHM4DPUZMRZSUAKVVFANDJQMW5AW53XW7) |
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
