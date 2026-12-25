<div align="center">

# QuantaSwitch

### Commit to post-quantum today. Switch in one ledger when Q-Day comes.

**A quantum-migration system for Stellar:** a pre-committed ML-DSA smart account, an on-chain **Quantum Canary** that trips when Ed25519 is publicly broken, a guarded migration ceremony, and a radar that measured how much of Stellar is still exposed: **49.1 billion XLM**.

`Stellar Hacks: Full Orbit` · Soroban · Protocol 30 (CAP-87 ML-DSA) · Testnet

[Proof ledger](./proof.json) · [Architecture](./architecture.md) · [Design decisions](./docs/DECISIONS.md) · [Benchmarks](./docs/BENCHMARKS.md) · [Submission](./docs/SUBMISSION.md) · [Learn the concepts](./teach.md)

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
| 🐤 **Quantum Canary** | A bounty locked behind an Ed25519 key that **no one knows** (RFC 9380 nothing-up-my-sleeve point). A valid signature can exist only if Ed25519 is broken. When it trips, every subscribed account locks out classical signatures — no oracle, no admin. A second canary does the same for P-256, the curve in passkeys. |
| 🔁 **Migration ceremony** | `Classical → Armed → Hybrid → PostQuantum`. Hybrid needs Ed25519 **and** ML-DSA, so you're safe if either one holds. Finalize deletes the Ed25519 key on-chain. |
| 🛡️ **Guardians + veto** | M-of-N guardians (which can be other QuantaSwitch PQ accounts) recover your key after a delay. You veto with both your keys, or with the break-glass phrase. |
| 🧯 **Hash-based break-glass** | A one-time WOTS key (SHA-256 only), written down as 24 words. If lattice cryptography ever breaks, you still have a way back. |
| 🛰️ **Quantum-bounded sessions** | Daily spending via short-lived capped keys. `quantum_at_risk()` returns your maximum exposure as a number. |
| 📡 **Q-Radar** | Paste any address: see its exposure, value at risk and a step-by-step migration plan. |
| 📊 **Exposure Index** | Every classic account on Mainnet, counted from one complete ledger state. See [below](#how-exposed-is-stellar). |
| 🧩 **OpenZeppelin adapter** | `mldsa-verifier` and `canary-policy` give an existing OpenZeppelin smart account an ML-DSA signer and canary protection. OpenZeppelin's code stays untouched. |

## Quick start (judges)

```bash
git clone <this repository> quantaswitch && cd quantaswitch
npm ci
npm run verify        # checks every claim below against testnet: canary keys, code, all transactions
npm run demo          # about 2 minutes: runs the whole ceremony and every attack with fresh keys
```

Node ≥ 22.13 is all you need. No secrets, no wallet, no local network.

### The web app

```bash
npm run app           # http://localhost:5173
```

Press **My account → Create a test account**, or **Connect wallet** to bring an account from Freighter, now called Varial ([how to test that](./docs/WALLET.md)). About two minutes later you have an armed account on testnet, and you can attack it yourself in the **Attack** tab: replace its key, drain it, replay a payment, try the real canary's bounty. Each attack is a real transaction with a link. One of them succeeds on purpose: taking 1 XLM fits inside the daily Ed25519 allowance, and the app says so. In **Switch** you can rehearse Q-Day with a simulation canary and then delete the Ed25519 key for good.

| Page | What you can do there |
|---|---|
| **Radar** | Scan any address on testnet or Mainnet, get a migration plan, read the Exposure Index |
| **Canary** | Recompute both canary keys in your browser, send a forgery to the real contracts, break a simulation canary of your own |
| **Recovery** | Look up an account's guardians, ask them for a new key, sign as a guardian |
| **Network** | Live events of every account from our factory, read from the ledger |
| **Learn** | What breaks, what it costs, and where this stops |
| **Build** | Code for the SDK, OpenZeppelin accounts and your own contract. The two TypeScript examples run as they are |
| **Proof** | The demo's transactions, checked again from your browser against Horizon |
| **My account** | The ceremony, payments, attacks and the switch |

The page talks to Stellar RPC, Horizon and Friendbot directly. We run no server for it. Keys stay in the browser. They are encrypted with a password, or derived from a passkey: this device's, or one on your phone that you use by scanning a QR code.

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

## How exposed is Stellar?

We counted all 11,351,113 classic accounts on Mainnet, from the complete state of ledger 66,159,231 (closed 2026-12-24 04:46 UTC).

| | Accounts | XLM |
|---|---|---|
| **Ed25519 alone can move it** | 11,196,551 | 49,143,984,181 |
| … of which nothing sent since Protocol 19 (June 2022) | 8,393,886 | 15,718,971,663 |
| … of which the 100 largest accounts | 100 | 35,807,770,425 |
| No signature can move it any more, mostly the 2019 burn | 153,451 | 55,443,619,132 |

So Ed25519 alone guards more than 99.99% of the XLM that classic accounts can still move. The second row matters most for Stellar's open question about dormant accounts: their owners may never come back to migrate.

Not counted: XLM inside contracts, claimable balances, offers and pools, and all other assets. "Nothing sent" means the account's sequence number hasn't changed since; it may have received payments. To repeat the count, run `npm run exposure:index` (needs Rust, downloads about 5 GB). The numbers are in [`exposure-index.json`](./exposure-index.json).

## Add it to an OpenZeppelin account

```ts
const pq = ozMlDsa(d.mldsa_verifier, PqKey.random());
const policy = canaryPolicyParams({
  canaries: [d.canary_ed25519, d.canary_p256],
  pq_verifiers: [d.mldsa_verifier],
  threshold: 1,       // while the canaries live, any one signer is enough
  pq_threshold: 1,    // after a trip, only an ML-DSA signer counts
});
```

The full example is [`app/src/snippets/openzeppelin.ts`](./app/src/snippets/openzeppelin.ts). It runs with `npx tsx`. Install the policy on **every** rule that a classical key can satisfy, because an attacker picks the weakest rule.

## What the demo proves

Every row is a testnet transaction. The attacks are really submitted, with valid fees and enough resources, and the script only accepts them if they fail on chain with exactly this error.

<!-- proof:start -->
Run of 2026-12-24 05:09 UTC.

| # | Step | Outcome on chain | Tx |
|---|---|---|---|
| 1 | deploy via factory at the predicted address | ✅ | [`46460a6f…`](https://stellar.expert/explorer/testnet/tx/46460a6fea4c8e43c95bdf586d9726cafe4de16098a01882082db6c8ee96509b) |
| 2 | Classical: Ed25519 spends 10 XLM | ✅ | [`638b5301…`](https://stellar.expert/explorer/testnet/tx/638b53015a68d7cff5e7a1229992325c1419068e6cceb7f586510480596dfff8) |
| 3 | ARM: commit ML-DSA-65 key with proof of possession, both canaries, sunset 2030 | ✅ | [`ed07c3fd…`](https://stellar.expert/explorer/testnet/tx/ed07c3fdb61f7f90e92f9cc4a8dfe99810fe5f319a234f692948d9bf2cfbd089) |
| 4 | Armed: forged Ed25519 tries to replace the PQ key | ❌ `InsufficientSignature` | [`bc98ff57…`](https://stellar.expert/explorer/testnet/tx/bc98ff57f712f28b4a7d60334049cd9b76930e422e3cc29ed360ca3bf70c4fb4) |
| 5 | Armed: Ed25519 spends above its allowance | ❌ `AllowanceExceeded` | [`e62ca204…`](https://stellar.expert/explorer/testnet/tx/e62ca20477818fa0c6825424e65790fec2540dd90cd80ff0cf69c644eecd9672) |
| 6 | session key spends 5 XLM within its cap | ✅ | [`d51d4eea…`](https://stellar.expert/explorer/testnet/tx/d51d4eea29dc34673952597c6112340bda19861d4ee4277efd86b4f3b4379237) |
| 6a | add a session key capped at 5 XLM per hour | ✅ | [`d852316c…`](https://stellar.expert/explorer/testnet/tx/d852316c3abd54dc2b65a7244f9b8cac227ceddf23c83e00ffdc47aff8b02ba7) |
| 7 | session key exceeds its cap | ❌ `SessionCapExceeded` | [`2b837dd1…`](https://stellar.expert/explorer/testnet/tx/2b837dd17f7d62729300809098d2681b8f9d3d5f1093008bb2ae6b3019d2d3d1) |
| 8 | begin migration with Ed25519 + ML-DSA → Hybrid | ✅ | [`5c16519f…`](https://stellar.expert/explorer/testnet/tx/5c16519f72ba239408a0e2a9b248d1f122d1fdf0329723dd8e857ef3553c9963) |
| 9 | Hybrid: Ed25519 alone tries to spend | ❌ `InsufficientSignature` | [`f26d9b4e…`](https://stellar.expert/explorer/testnet/tx/f26d9b4e0c8cd4d147b08535787e4ea96b9245d3d3d6e9ff7f27dc576ff82f63) |
| 9b | Hybrid: Ed25519 + ML-DSA spend | ✅ | [`1a208235…`](https://stellar.expert/explorer/testnet/tx/1a208235434d224b0bdb767bfae154f208216a5306bfa18b66476b54a9b65995) |
| 10 | finalize → PostQuantum, Ed25519 key deleted on chain | ✅ | [`3b88b63f…`](https://stellar.expert/explorer/testnet/tx/3b88b63f2a0ba647eaf29399a5028984f6af90e1f383da60abfda2c80438d769) |
| 11 | the old Ed25519 key signs a fresh transfer | ❌ `NoClassicalKey` | [`6db9a6fa…`](https://stellar.expert/explorer/testnet/tx/6db9a6fa069cea602246b440d4358090a2796897f56f94debe1eb67ac8ff8dac) |
| 12 | replay of that exact signed authorization | ❌ `NonceUsed` | [`2d5e9990…`](https://stellar.expert/explorer/testnet/tx/2d5e999046ad39861b2bb96e0b40ea163910155a115c84b83efb1be7a81e2ab5) |
| 12a | PostQuantum: ML-DSA-65 spends 1 XLM | ✅ | [`e905683f…`](https://stellar.expert/explorer/testnet/tx/e905683f3176b0feb90126cdc27ab10b4e485869d48114b7c0c8750cee1fd233) |
| 13a | 2 of 2 post-quantum guardians start a recovery | ✅ | [`dc060168…`](https://stellar.expert/explorer/testnet/tx/dc060168f6c9fb593783653dd69ad64a6108aec811adfb9870dc3d71e233a6b1) |
| 13b | the owner vetoes it | ✅ | [`d79ee401…`](https://stellar.expert/explorer/testnet/tx/d79ee40152af1275a0e5c210f9b59d1e234dc489ee2795b908ddf3b6697bb587) |
| 14 | anyone executes it after the delay | ✅ | [`9a93bd36…`](https://stellar.expert/explorer/testnet/tx/9a93bd3635314f6893860697d7847b594044c1edeffa7758cd67f8e6ea230e4b) |
| 14a | guardians start a second recovery | ✅ | [`21edc0b3…`](https://stellar.expert/explorer/testnet/tx/21edc0b3e4f1e2095c283b4575397de4f76c6c4eea6a5dce7e7bd34cfba11b81) |
| 14b | executing before the delay has passed | ❌ `RecoveryNotReady` | [`3226422d…`](https://stellar.expert/explorer/testnet/tx/3226422dae4d4e96ff537e896ee9d651f95078d2c6ecaee822af903c1fb7883b) |
| 14c | the recovered key spends | ✅ | [`24c13199…`](https://stellar.expert/explorer/testnet/tx/24c13199fdf1f053d24580323ac725aa35d533a23979b75e821f40bd3ac74788) |
| 15 | sync_canaries (permissionless) → LOCKDOWN | ✅ | [`a2ff66b3…`](https://stellar.expert/explorer/testnet/tx/a2ff66b3b009cafeb693bb138927877328fd4e9d338591ef3ccd396de9307217) |
| 15a | Armed: Ed25519 works while the canary is alive | ✅ | [`75acfd35…`](https://stellar.expert/explorer/testnet/tx/75acfd35d6cb0f211f0ad91f5fa42517dc8c62e1225a826df6fe9d2f8c370786) |
| 15b | SIMULATION canary trips and pays its bounty | ✅ | [`f6797c50…`](https://stellar.expert/explorer/testnet/tx/f6797c50e0b7a74b9c11fad92539b47c744c954bbe3096c1d53b4e6bfe20fda0) |
| 16 | Ed25519 spend after lockdown | ❌ `LockedDown` | [`8c2b2cbe…`](https://stellar.expert/explorer/testnet/tx/8c2b2cbe369943c5388845780ef2b0fe0574990e035f7277feb69b3335f2ca84) |
| 16b | ML-DSA still controls the account | ✅ | [`90053985…`](https://stellar.expert/explorer/testnet/tx/9005398592bfe7de45c947b1b3f6ff1a50d52662de08624f243d7bcda90fb559) |
| 17 | front-runner submits a copied canary signature | ❌ `InvalidSignature` | [`22a8f7bf…`](https://stellar.expert/explorer/testnet/tx/22a8f7bf497cf37bb6d1cf5ec12ca2b80ddf99694f41816573efedf8ad988973) |
| 18 | the same sheet is used a second time | ❌ `BreakGlassInvalid` | [`71bb064e…`](https://stellar.expert/explorer/testnet/tx/71bb064e6dad9fbcf8cceea6be8afb1cbbc7a58608209c56fae2d29ceb249eaf) |
| 18a | break-glass: WOTS signature installs a new PQ key and sheet | ✅ | [`76088d81…`](https://stellar.expert/explorer/testnet/tx/76088d819abdac0959f27e9a53f5f36eb8645e0733108fc425949f417ff68b07) |
| 19 | OpenZeppelin account: Ed25519 spends after the trip | ❌ `PostQuantumRequired` | [`61b7e0c2…`](https://stellar.expert/explorer/testnet/tx/61b7e0c29a91c2aea0cf8070c51601d7daefc080b0afe30afa390574712dbc04) |
| 19a | deploy a stock OpenZeppelin account with Ed25519, ML-DSA and the canary policy | ✅ | [`c953807e…`](https://stellar.expert/explorer/testnet/tx/c953807e7b95c96821028f24d4744d7d484c96dc1793daa88f48c7cc4ac5f391) |
| 19b | OpenZeppelin account: Ed25519 spends while the canaries are alive | ✅ | [`b9a000dd…`](https://stellar.expert/explorer/testnet/tx/b9a000dd70d2865cb609503b8253507a4d0931fe90dfba3dee44a70c30e19b4b) |
| 19c | SIMULATION canary on P-256 trips | ✅ | [`a79caeaa…`](https://stellar.expert/explorer/testnet/tx/a79caeaa4de1bad3e0caf20ddb6ad84ac7a16cb5171d59d8c57b25d728f458fb) |
| 20 | OpenZeppelin account: ML-DSA still spends | ✅ | [`f006d045…`](https://stellar.expert/explorer/testnet/tx/f006d045a791bf42412f445739c6f80b5a29f272fe7bbad0b2a53156f89e30c0) |
<!-- proof:end -->

The delays are shortened so that the demo finishes: the guardian delay is 10 ledgers and the hybrid phase 1 ledger. Rows 15 to 17 and 19 to 20 use **simulation** canaries whose keys are public. Nobody has broken Ed25519 or P-256.

## Deployed contracts (testnet)

<!-- contracts:start -->
| Contract | ID |
|---|---|
| `quanta-factory` | [`CAYOG47XRDUNGHNQYTPRRCSESUKC4MEUD45QYJDLPBQ7ZCIYLW2G3ACH`](https://stellar.expert/explorer/testnet/contract/CAYOG47XRDUNGHNQYTPRRCSESUKC4MEUD45QYJDLPBQ7ZCIYLW2G3ACH) |
| `quantum-canary` on Ed25519, **real**: nobody knows its key | [`CC45MX6FIAD55IMHJ77YY5U2TPN3FS5V5ZCRHVGCICZMPS4EDKJ7BFEC`](https://stellar.expert/explorer/testnet/contract/CC45MX6FIAD55IMHJ77YY5U2TPN3FS5V5ZCRHVGCICZMPS4EDKJ7BFEC) |
| `quantum-canary` on P-256, **real**: nobody knows its key | [`CD7DC2NEZTWQVLTZFU66HJ5LOFC2SDWJCPZB3QU6VYZYLGFSD4CX2XUA`](https://stellar.expert/explorer/testnet/contract/CD7DC2NEZTWQVLTZFU66HJ5LOFC2SDWJCPZB3QU6VYZYLGFSD4CX2XUA) |
| `mldsa-verifier`, for OpenZeppelin accounts | [`CD7I2TVHL5G6IUUAEZ7GG56ZMB4ESA6VIZNS4G3GEDJAFBRPZBA7UVLG`](https://stellar.expert/explorer/testnet/contract/CD7I2TVHL5G6IUUAEZ7GG56ZMB4ESA6VIZNS4G3GEDJAFBRPZBA7UVLG) |
| `canary-policy`, for OpenZeppelin accounts | [`CANN6JJH7VPPOJTBXYKQQM72IF7XDG3WBIJ535WR3VFTY7HK3T7QNYHK`](https://stellar.expert/explorer/testnet/contract/CANN6JJH7VPPOJTBXYKQQM72IF7XDG3WBIJ535WR3VFTY7HK3T7QNYHK) |
| Example `quanta-account`, now PostQuantum | [`CC4ZUZUXCSKBTVCONZN3BBALPT4MKQ5IWSK6HRHAMRHOG4DSCRLRRRVS`](https://stellar.expert/explorer/testnet/contract/CC4ZUZUXCSKBTVCONZN3BBALPT4MKQ5IWSK6HRHAMRHOG4DSCRLRRRVS) |
| Example OpenZeppelin account that uses both | [`CDKEFTPXCXRHEJO5LRWXMQMKKEAKYU7I2YOEQVGM5GBS6NH7JJDSJS2T`](https://stellar.expert/explorer/testnet/contract/CDKEFTPXCXRHEJO5LRWXMQMKKEAKYU7I2YOEQVGM5GBS6NH7JJDSJS2T) |
| Demo canary, **SIMULATION**: its key is public | [`CC5YKCLGS7CQBRQPTOY466PZTQBWQNBNTVWXFB4MUXK5FIQ2YJJNG4H6`](https://stellar.expert/explorer/testnet/contract/CC5YKCLGS7CQBRQPTOY466PZTQBWQNBNTVWXFB4MUXK5FIQ2YJJNG4H6) |
| Demo canary on P-256, **SIMULATION**: its key is public | [`CAMMONOWLAKVZ4HVGDGVPT6NUYC4NQTPCKFZ5YCBZIH3EDF7K2AMINWP`](https://stellar.expert/explorer/testnet/contract/CAMMONOWLAKVZ4HVGDGVPT6NUYC4NQTPCKFZ5YCBZIH3EDF7K2AMINWP) |
<!-- contracts:end -->

**Verify the canary keys yourself:** `npm run verify` recomputes both target points from their published strings with RFC 9380 (`edwards25519_XMD:SHA-512_ELL2_RO_` and `P256_XMD:SHA-256_SSWU_RO_`) and compares them to the on-chain values. The **Canary** page does the same in your browser.

## How it maps to the judging criteria

| Criterion | Where to look |
|---|---|
| **Working product** | `npm run verify`, `npm run demo`, and the table above |
| **Innovation** | The canary (`contracts/quantum-canary`), pre-commitment in Armed mode, lattice **and** hash-based keys in one account |
| **Market fit** | Works for accounts today, ahead of native post-quantum signers on Stellar, and plugs into OpenZeppelin accounts that already exist. The Exposure Index puts a number on the need. The planner moves a classic account's balances over, and the sponsor means users need no Ed25519 fee key |
| **Code quality** | [`docs/TESTING.md`](./docs/TESTING.md): the authorization table in `architecture.md` *is* the test, property tests of the invariants, TypeScript ↔ Rust ↔ host vectors, fuzzing, mutation testing |

## Architecture at a glance

```
web app / CLI ─ @quantaswitch/sdk ── sponsor (fee payer) ──► Stellar RPC
     │                                                         │
  ML-DSA seed · 24-word break-glass phrase                     ├─ quanta-factory ─► quanta-account (C…)
                                                               │                     │ __check_auth: phase × class × signature
watchtower ── gap-aware events · sync_canaries · TTL keeper ───┤                     └─ reads ─► quantum-canary (Ed25519, P-256)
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
- **Only partly tested:** passkeys, on this device or on a phone, are tested with Chrome's virtual authenticators, not with physical devices. The wallet connection is tested with the real extension, version 5.55.0, in Chromium on Linux. Other browsers, the mobile app and hardware wallets are untested.
- **Guardians with a classic `G…` address** can't sign on the Recovery page. They need the SDK, and they stop counting after Q-Day.
- **Not finished:** the packages aren't on npm, and there is no Mainnet deployment.

## Prior art and credits

- Stellar's ML-DSA account example (CAP-87 host functions, sizes, context, re-simulation).
- Strongroom and mldsa-smart-account-demo: ML-DSA vaults/accounts in this hackathon. QuantaSwitch adds the canary, pre-commitment phases, guardians with veto, hash-based break-glass, capped sessions and a migration planner.
- Nebula (SCF): XMSS hash-based wallet on Stellar.
- Sattath & Wyborski, *Protecting Quantum Procrastinators with Signature Lifting* (quantum canaries concept).
- `@noble/post-quantum`, `@noble/curves` by Paul Miller. OpenZeppelin Stellar Contracts.
- The web app's 3D scene uses three.js and GSAP. See [`app/readme.md`](./app/readme.md).

## License

Apache-2.0
