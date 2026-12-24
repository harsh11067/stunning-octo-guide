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

### The web app

```bash
npm run app           # http://localhost:5173
```

Press **My account → Create a test account**. About two minutes later you have an armed account on testnet, and you can attack it yourself in the **Attack** tab: replace its key, drain it, replay a payment, try the real canary's bounty. Each attack is a real transaction with a link. One of them succeeds on purpose: taking 1 XLM fits inside the daily Ed25519 allowance, and the app says so. In **Switch** you can rehearse Q-Day with a simulation canary and then delete the Ed25519 key for good.

The page talks to Stellar RPC, Horizon and Friendbot directly. We run no server for it. Keys stay in the browser, encrypted with a password or derived from a passkey.

Or from the command line:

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
npm test                  # SDK, sponsor, watchtower, radar, CLI, app
```

Services (each works without configuration; options in `.env.example`): `npm run sponsor`, `npm run watchtower`, `npm run radar`. For watchtower alerts on Telegram, put a bot token in `.env` and run `npm run telegram:link`.

## What the demo proves

Every row is a testnet transaction. The attacks are really submitted, with valid fees and enough resources, and the script only accepts them if they fail on chain with exactly this error.

<!-- proof:start -->
Run of 2026-12-24 00:20 UTC.

| # | Step | Outcome on chain | Tx |
|---|---|---|---|
| 1 | deploy via factory at the predicted address | ✅ | [`0354d227…`](https://stellar.expert/explorer/testnet/tx/0354d227efb44b71174ef177edf2842a3a2d998bdb592fe397a240233a0aee2c) |
| 2 | Classical: Ed25519 spends 10 XLM | ✅ | [`2b888d09…`](https://stellar.expert/explorer/testnet/tx/2b888d09963361e3146072c5d20d6abf1f330d695b66a06a4bcf3e7309a2816c) |
| 3 | ARM: commit ML-DSA-65 key with proof of possession, canary, sunset 2030 | ✅ | [`86c56fcb…`](https://stellar.expert/explorer/testnet/tx/86c56fcbe813ec8bb41784892a6bfdf16ec8be3bdb92e1806236b4030300c248) |
| 4 | Armed: forged Ed25519 tries to replace the PQ key | ❌ `InsufficientSignature` | [`c8ce5c8e…`](https://stellar.expert/explorer/testnet/tx/c8ce5c8e14f8ab005326894d3293296cc4b7b9cfc0adc53198f099ffcf242085) |
| 5 | Armed: Ed25519 spends above its allowance | ❌ `AllowanceExceeded` | [`872b5646…`](https://stellar.expert/explorer/testnet/tx/872b5646851c3f5ecb26b1372dbad64657023cde34ce08d4d247425f42b1a420) |
| 6 | session key spends 5 XLM within its cap | ✅ | [`8e1b72d8…`](https://stellar.expert/explorer/testnet/tx/8e1b72d8a403f4acf5eaa3f732ab605898ccc7e93dc4f982fc04b8fb2b2ebca2) |
| 6a | add a session key capped at 5 XLM per hour | ✅ | [`1fd2acf0…`](https://stellar.expert/explorer/testnet/tx/1fd2acf0a788a4f1dca65de30d4b6c52015a63ebd50047abc6b167fed4c6afe8) |
| 7 | session key exceeds its cap | ❌ `SessionCapExceeded` | [`7b88215f…`](https://stellar.expert/explorer/testnet/tx/7b88215f56a4373564a8fe18156fe2bccb6616693ccf1ba5098f44edefe5aa8b) |
| 8 | begin migration with Ed25519 + ML-DSA → Hybrid | ✅ | [`a27de923…`](https://stellar.expert/explorer/testnet/tx/a27de923cd1da32b7b53051f039a52b50202b87b0c73434ed05cea733ee34bfb) |
| 9 | Hybrid: Ed25519 alone tries to spend | ❌ `InsufficientSignature` | [`025fe896…`](https://stellar.expert/explorer/testnet/tx/025fe896b3ec6b24c044cdfe628e0c9304aa03aaad68bf14caae851c19a6af2d) |
| 9b | Hybrid: Ed25519 + ML-DSA spend | ✅ | [`407c95d8…`](https://stellar.expert/explorer/testnet/tx/407c95d81e31dc4cad60c44eb8a6151082304bdb4443e5630228c040e692bc86) |
| 10 | finalize → PostQuantum, Ed25519 key deleted on chain | ✅ | [`8611b091…`](https://stellar.expert/explorer/testnet/tx/8611b091d73f0a81e72fe2c60effcf7d06cbf98a259eebad36d2e55fb7a0be67) |
| 11 | the old Ed25519 key signs a fresh transfer | ❌ `NoClassicalKey` | [`99f9c8d4…`](https://stellar.expert/explorer/testnet/tx/99f9c8d41580a555b53ff8622d87384ee5e3fd3b0c1ad4c953c0c6acaa07e946) |
| 12 | replay of that exact signed authorization | ❌ `NonceUsed` | [`b23243fd…`](https://stellar.expert/explorer/testnet/tx/b23243fd71058ac347e9b00117c70925ca50ad753577d61bd100f0de5bebd46c) |
| 12a | PostQuantum: ML-DSA-65 spends 1 XLM | ✅ | [`dd4e9d72…`](https://stellar.expert/explorer/testnet/tx/dd4e9d729d4cb541f7907f9e1f5cbeb9aec5e80ebd129ccc9a72a7fbf93b29c0) |
| 13a | 2 of 2 post-quantum guardians start a recovery | ✅ | [`7ad91b27…`](https://stellar.expert/explorer/testnet/tx/7ad91b27f671bee00b3a29295f11f1204865aff3fce80c0b8cfd819c5cc4a4e6) |
| 13b | the owner vetoes it | ✅ | [`af05aa35…`](https://stellar.expert/explorer/testnet/tx/af05aa35663c65739407047bd3e84c1ac4d07d3fbcd03dcc5cc6828f7b9bd6ac) |
| 14 | anyone executes it after the delay | ✅ | [`e8573a7a…`](https://stellar.expert/explorer/testnet/tx/e8573a7a058258c90f5282e16bd59169bb1b6e71e7f983fce1962ff96f416bf2) |
| 14a | guardians start a second recovery | ✅ | [`4027ed74…`](https://stellar.expert/explorer/testnet/tx/4027ed743e18ed9fcd53290b75a1c28ff6bf1016852b3d8095e78fd2c367b411) |
| 14b | executing before the delay has passed | ❌ `RecoveryNotReady` | [`beb78c82…`](https://stellar.expert/explorer/testnet/tx/beb78c82845d85a4b3145cf05e5ca27df7428e7b3b7d599ba85ae2de588a66e5) |
| 14c | the recovered key spends | ✅ | [`a0160c33…`](https://stellar.expert/explorer/testnet/tx/a0160c3321d8f3d1b9f99983e2edc3ab73590550358fa3c39ea488dafda43cc8) |
| 15 | sync_canaries (permissionless) → LOCKDOWN | ✅ | [`7d8e131f…`](https://stellar.expert/explorer/testnet/tx/7d8e131f83dcc291fa9461b33244158992324357895daceaf414d1e4eec061e6) |
| 15a | Armed: Ed25519 works while the canary is alive | ✅ | [`4b164f3f…`](https://stellar.expert/explorer/testnet/tx/4b164f3fd9d9954a2430b89474469ae7902ca84eecffd598f6baf32db63acafd) |
| 15b | SIMULATION canary trips and pays its bounty | ✅ | [`b910c432…`](https://stellar.expert/explorer/testnet/tx/b910c4324d17da24311342c905cccc845883cd7b9e072be5ec1ad432dc97ffe4) |
| 16 | Ed25519 spend after lockdown | ❌ `LockedDown` | [`30210ea1…`](https://stellar.expert/explorer/testnet/tx/30210ea15f2793a1f0cbe1db94396ff0e136257855f7bfb0807a2882a90f68f4) |
| 16b | ML-DSA still controls the account | ✅ | [`6f815630…`](https://stellar.expert/explorer/testnet/tx/6f8156303b08119edee1ee4d28726ffc48758b4056a69116036a311f47ee10cd) |
| 17 | front-runner submits a copied canary signature | ❌ `InvalidSignature` | [`8594f697…`](https://stellar.expert/explorer/testnet/tx/8594f6977b473923421a500eefa851c225fa903a9f18489e9556dd7d26d1f947) |
| 18 | the same sheet is used a second time | ❌ `BreakGlassInvalid` | [`c759d082…`](https://stellar.expert/explorer/testnet/tx/c759d08278b9c356c5966168711fd594e4062b8ec4cdb7160f9e6047102c6906) |
| 18a | break-glass: WOTS signature installs a new PQ key and sheet | ✅ | [`ba01cf27…`](https://stellar.expert/explorer/testnet/tx/ba01cf270b88e3ac20945022659280c93f9400c7cf9a8506f51edfa8c2c14372) |
<!-- proof:end -->

The delays are shortened so that the demo finishes: the guardian delay is 10 ledgers and the hybrid phase 1 ledger. Rows 15 to 17 use a **simulation** canary whose key is public. Nobody has broken Ed25519.

## Deployed contracts (testnet)

<!-- contracts:start -->
| Contract | ID |
|---|---|
| `quanta-factory` | [`CBGLUBI6UJHE74OBEB3PPS46Z44X7AJUJSA2EJNVTZQCP2YVNKA3DJL6`](https://stellar.expert/explorer/testnet/contract/CBGLUBI6UJHE74OBEB3PPS46Z44X7AJUJSA2EJNVTZQCP2YVNKA3DJL6) |
| `quantum-canary`, the **real** one: nobody knows its key | [`CCGU5SBDES6XP3AGTPAOSLBWLR6UUQSQJHFSKAEBXFJNFI7U3D524FDG`](https://stellar.expert/explorer/testnet/contract/CCGU5SBDES6XP3AGTPAOSLBWLR6UUQSQJHFSKAEBXFJNFI7U3D524FDG) |
| Example `quanta-account`, now PostQuantum | [`CCZXQO3GT2IMEUHIG6MOMDGJ32ZEDBX7WWYTGO74EMGMKXQJ2OOJ24DJ`](https://stellar.expert/explorer/testnet/contract/CCZXQO3GT2IMEUHIG6MOMDGJ32ZEDBX7WWYTGO74EMGMKXQJ2OOJ24DJ) |
| Demo canary, **SIMULATION**: its key is public | [`CC73R6QDDBPRPVU74LVDG6N56RPK4V7GHOOZFHYFHJ3RUDZIDWAPFDRE`](https://stellar.expert/explorer/testnet/contract/CC73R6QDDBPRPVU74LVDG6N56RPK4V7GHOOZFHYFHJ3RUDZIDWAPFDRE) |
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
web app / CLI ─ @quantaswitch/sdk ── sponsor (fee payer) ──► Stellar RPC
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
- **The web app is a testnet tool.** Whoever can run code in the page while it is unlocked can use the keys. It pays fees from its own Friendbot account, not through the sponsor.
- **Only partly tested:** passkeys are tested with Chrome's virtual authenticator, not with physical devices. Connecting Freighter is written but was never run with the real extension.
- **Not finished:** a P-256 canary, an OpenZeppelin adapter, and the Exposure Index numbers (`scripts/exposure-index.sql` is written but not run).

## Prior art and credits

- Stellar's ML-DSA account example (CAP-87 host functions, sizes, context, re-simulation).
- Strongroom and mldsa-smart-account-demo: ML-DSA vaults/accounts in this hackathon. QuantaSwitch adds the canary, pre-commitment phases, guardians with veto, hash-based break-glass, capped sessions and a migration planner.
- Nebula (SCF): XMSS hash-based wallet on Stellar.
- Sattath & Wyborski, *Protecting Quantum Procrastinators with Signature Lifting* (quantum canaries concept).
- `@noble/post-quantum`, `@noble/curves` by Paul Miller. OpenZeppelin Stellar Contracts.
- The web app's 3D scene uses three.js and GSAP. See [`app/readme.md`](./app/readme.md).

## License

Apache-2.0
