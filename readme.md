<div align="center">

# QuantaSwitch

### Commit to post-quantum today. Switch in one ledger when Q-Day comes.

**A quantum-migration system for Stellar:** a pre-committed ML-DSA smart account, an on-chain **Quantum Canary** that trips when Ed25519 is publicly broken, a guarded migration ceremony, and a radar that measured how much of Stellar is still exposed: **49.1 billion XLM**.

`Stellar Hacks: Full Orbit` · Soroban · Protocol 30 (CAP-87 ML-DSA) · Testnet

[Proof ledger](./proof.json) · [Architecture](./architecture.md) · [Design decisions](./docs/DECISIONS.md) · [Benchmarks](./docs/BENCHMARKS.md) · [Version 2](#version-2-when-the-key-is-already-stolen) · [Submission](./docs/SUBMISSION.md) · [Learn the concepts](./teach.md)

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
| **Recovery** | Look up an account's guardians, ask them for a new key, sign as a guardian. Leave a dormancy plan, or open one |
| **Network** | Live events of every account from our factory, read from the ledger |
| **Rescue** | Hand your key to a thief on testnet, and stop them before the clock runs out. Or sleep through it, and let the Sentinel handle it. Look up how safe an account is |
| **Releases** | One bad release and three accounts. Judge it with your own rules, and check the reports against the chain |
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
Run of 2026-12-26 00:08 UTC.

| # | Step | Outcome on chain | Tx |
|---|---|---|---|
| 1 | deploy via factory at the predicted address | ✅ | [`62a497ee…`](https://stellar.expert/explorer/testnet/tx/62a497eeda7a89f0c7eccb5715e6179ba2694c11f4d3cac72de138f969de146b) |
| 2 | Classical: Ed25519 spends 10 XLM | ✅ | [`f4b69190…`](https://stellar.expert/explorer/testnet/tx/f4b691902a8bdc71b573b4023638b83bfe4b3fb1d410aaa069780bd366c6b461) |
| 3 | ARM: commit ML-DSA-65 key with proof of possession, both canaries, sunset 2030 | ✅ | [`4f5abe46…`](https://stellar.expert/explorer/testnet/tx/4f5abe4615c603363a4a378cdb30b8da8db650415a9d1fb6c2484daecf14d2d5) |
| 4 | Armed: forged Ed25519 tries to replace the PQ key | ❌ `InsufficientSignature` | [`4e864c13…`](https://stellar.expert/explorer/testnet/tx/4e864c13ecb6343edcbdce87a1059a91cf722a0cb6a977fdeac7551a379e546b) |
| 5 | Armed: Ed25519 spends above its allowance | ❌ `AllowanceExceeded` | [`14c2c40a…`](https://stellar.expert/explorer/testnet/tx/14c2c40a5abda6c7b4f6977125c7ab56750530693c0b2d72324135fdfa33d598) |
| 6 | session key spends 5 XLM within its cap | ✅ | [`f72b1974…`](https://stellar.expert/explorer/testnet/tx/f72b197450a23b2e50fd0e1842368449dee6923d1f5d532c424885efd1741bcc) |
| 6a | add a session key capped at 5 XLM per hour | ✅ | [`94ec3efe…`](https://stellar.expert/explorer/testnet/tx/94ec3efe14a8c81e328e32c46849d8e5b0ef3afa489ee3f67aff96aaa03ccdb1) |
| 7 | session key exceeds its cap | ❌ `SessionCapExceeded` | [`a577e19c…`](https://stellar.expert/explorer/testnet/tx/a577e19c18dafd0a9f1d9b7580f629d5b3ec8ce9a19594798836707e2189ce77) |
| 8 | begin migration with Ed25519 + ML-DSA → Hybrid | ✅ | [`bca5b217…`](https://stellar.expert/explorer/testnet/tx/bca5b217de7b6846998cdeb4b33e1dc0335aa1f6796743b4c431934ac413a196) |
| 9 | Hybrid: Ed25519 alone tries to spend | ❌ `InsufficientSignature` | [`672d5312…`](https://stellar.expert/explorer/testnet/tx/672d5312649fe51a126edd0b8a8fe67345378fb8339b00e05a55eac656ab3c1b) |
| 9b | Hybrid: Ed25519 + ML-DSA spend | ✅ | [`4e93e6d0…`](https://stellar.expert/explorer/testnet/tx/4e93e6d0fb8ad0fece8d0e34ebaee6d11f5d248bbcdd99a806f23ad8a2168300) |
| 10 | finalize → PostQuantum, Ed25519 key deleted on chain | ✅ | [`ef063dbc…`](https://stellar.expert/explorer/testnet/tx/ef063dbcd07059884cbbda41832c95a8ca496711c7355d7d958095c965f6d1e9) |
| 11 | the old Ed25519 key signs a fresh transfer | ❌ `NoClassicalKey` | [`6a5d0c2b…`](https://stellar.expert/explorer/testnet/tx/6a5d0c2b883e0d5e5298bb159ab35cd06765004265097661f1831578b290c959) |
| 12 | replay of that exact signed authorization | ❌ `NonceUsed` | [`ea3fae34…`](https://stellar.expert/explorer/testnet/tx/ea3fae346c6c6dcfd47c0cad315499f8cd245b8394a33841b2060a9fd0084f5e) |
| 12a | PostQuantum: ML-DSA-65 spends 1 XLM | ✅ | [`348f8858…`](https://stellar.expert/explorer/testnet/tx/348f8858cb333ec2798bf1222713bb13a81c310e6f341a7917eaa23d49ceb8d8) |
| 12b | a genuine signature that was never used, after it expired | ❌ `AuthorizationExpired` | [`f40431a0…`](https://stellar.expert/explorer/testnet/tx/f40431a0b63a85137d760b8fca514106494e00883d51902904a338b86e918454) |
| 13a | 2 of 2 post-quantum guardians start a recovery | ✅ | [`a1fd9cfb…`](https://stellar.expert/explorer/testnet/tx/a1fd9cfb33ec8cff8196a28f2d774b661ad5f0dd21ebddf16c1dce020376d73c) |
| 13b | the owner vetoes it | ✅ | [`aeac74bb…`](https://stellar.expert/explorer/testnet/tx/aeac74bb6afd948b23171a2ab05b5687d93cf0ac50c2fe958eb1322378c2f80a) |
| 14 | anyone executes it after the delay | ✅ | [`00396880…`](https://stellar.expert/explorer/testnet/tx/00396880c53c0fe5bb684b0d41364c2db12ad7cd542f288a0b7a175167492e38) |
| 14a | guardians start a second recovery | ✅ | [`a3ee7ba3…`](https://stellar.expert/explorer/testnet/tx/a3ee7ba386c4aaee80b758569e4bfd905e6cd14c879edcc0b7d1b217e6563cad) |
| 14b | executing before the delay has passed | ❌ `RecoveryNotReady` | [`e625137f…`](https://stellar.expert/explorer/testnet/tx/e625137f030a4ea35d8a67ebeddf281f4d3e7e0ee512827493c34f32bbf98557) |
| 14c | the recovered key spends | ✅ | [`d05e7feb…`](https://stellar.expert/explorer/testnet/tx/d05e7feb1fa2d086aaaad482b3857b21d83ba11900b6385307ecedec22bd30c0) |
| 15 | sync_canaries (permissionless) → LOCKDOWN | ✅ | [`f18a608e…`](https://stellar.expert/explorer/testnet/tx/f18a608e2b929d4ecd38f76ee468707de51ae6d127b78351a90c0b5bdf01edd5) |
| 15a | Armed: Ed25519 works while the canary is alive | ✅ | [`5973dcd6…`](https://stellar.expert/explorer/testnet/tx/5973dcd6ac88698fc122082f2e298005e1dee408b27c73258024623068f5e19c) |
| 15b | SIMULATION canary trips and pays its bounty | ✅ | [`e9e0357c…`](https://stellar.expert/explorer/testnet/tx/e9e0357c5ad74d9209c4ab1adfddee1b82896cbc792ee53de7ef1fd859e976eb) |
| 16 | Ed25519 spend after lockdown | ❌ `LockedDown` | [`9e5e1b8a…`](https://stellar.expert/explorer/testnet/tx/9e5e1b8aa8abebf3723b2f0ee8ee95485232dedde6b05ef8d4767a1fe0fc1456) |
| 16b | ML-DSA still controls the account | ✅ | [`83adbd1a…`](https://stellar.expert/explorer/testnet/tx/83adbd1aa2192c7b7e91296b39da0b71fba877d14f37a02902d2c98dbe351f6f) |
| 17 | front-runner submits a copied canary signature | ❌ `InvalidSignature` | [`10bc5524…`](https://stellar.expert/explorer/testnet/tx/10bc55247ab4bddf8ee5f9a8aca25d8653fea7bdda7a1ec8a2c16ab88929d8ed) |
| 18 | the same sheet is used a second time | ❌ `BreakGlassInvalid` | [`9266b334…`](https://stellar.expert/explorer/testnet/tx/9266b334bd18f5f1b2a0200c8d34b389ad164449e7d5494f16bb11c20620b600) |
| 18a | break-glass: WOTS signature installs a new PQ key and sheet | ✅ | [`bb52ed58…`](https://stellar.expert/explorer/testnet/tx/bb52ed58f5e75801442812354ae066cd1b365da15d933920c2c80ed58b48088d) |
| 19 | OpenZeppelin account: Ed25519 spends after the trip | ❌ `PostQuantumRequired` | [`682189fa…`](https://stellar.expert/explorer/testnet/tx/682189fa38922df125d8674fb21778993feaacf36b17d638edd52638ba1d9671) |
| 19a | deploy a stock OpenZeppelin account with Ed25519, ML-DSA and the canary policy | ✅ | [`8ca5faf1…`](https://stellar.expert/explorer/testnet/tx/8ca5faf1b68ecdb3f6562bef07e0c712f0f376d6d5e90aab861738601437a9ef) |
| 19b | OpenZeppelin account: Ed25519 spends while the canaries are alive | ✅ | [`89d8aa7e…`](https://stellar.expert/explorer/testnet/tx/89d8aa7e33a15ad05f2a02441a3ecdcef0ae66882aa625d0dc2ed03d4c61e687) |
| 19c | SIMULATION canary on P-256 trips | ✅ | [`84a454ec…`](https://stellar.expert/explorer/testnet/tx/84a454ec285d7af7af711473bd4b24deb9c63efb3256cbaab181e8438a3a46ad) |
| 20 | OpenZeppelin account: ML-DSA still spends | ✅ | [`fd86a25c…`](https://stellar.expert/explorer/testnet/tx/fd86a25c89affafef513966c1679340007b8adcfa076126da6a637e867f8d667) |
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
| Example `quanta-account`, now PostQuantum | [`CAGFQFFZ4FIGNUPYNCH624MPRLLC35QHYF64XYK7A7CLOJQ4OEBLTYYV`](https://stellar.expert/explorer/testnet/contract/CAGFQFFZ4FIGNUPYNCH624MPRLLC35QHYF64XYK7A7CLOJQ4OEBLTYYV) |
| Example OpenZeppelin account that uses both | [`CDMLGRSJABJQXOOTGAJYZZZO3ST6R62JRV36TN3ANKQ7LYDWTIWVTBER`](https://stellar.expert/explorer/testnet/contract/CDMLGRSJABJQXOOTGAJYZZZO3ST6R62JRV36TN3ANKQ7LYDWTIWVTBER) |
| Demo canary, **SIMULATION**: its key is public | [`CCVLSSHHFU2Y2W2KPOU6TUWYW4L3XSCJ5LK7HQTVYUE4FQWAA5T4CDTH`](https://stellar.expert/explorer/testnet/contract/CCVLSSHHFU2Y2W2KPOU6TUWYW4L3XSCJ5LK7HQTVYUE4FQWAA5T4CDTH) |
| Demo canary on P-256, **SIMULATION**: its key is public | [`CAQ2DRXD6MQ6YH4EOI2OGHOPRPWEXJRFF3ZCL5Y4LNKDTZOWFIGATLIN`](https://stellar.expert/explorer/testnet/contract/CAQ2DRXD6MQ6YH4EOI2OGHOPRPWEXJRFF3ZCL5Y4LNKDTZOWFIGATLIN) |
<!-- contracts:end -->

**Verify the canary keys yourself:** `npm run verify` recomputes both target points from their published strings with RFC 9380 (`edwards25519_XMD:SHA-512_ELL2_RO_` and `P256_XMD:SHA-256_SSWU_RO_`) and compares them to the on-chain values. The **Canary** page does the same in your browser.

## Version 2: when the key is already stolen

Version 1 protects an account *before* its key breaks. Version 2 assumes that the thief already has it. It is a separate account contract with its own factory, and version 1 stays as it is.

| | |
|---|---|
| **Queue** | Small amounts leave at once, from a daily budget. Anything bigger waits in public for 6 hours to 3 days, whoever signs it |
| **It wasn't me** | One signature calls off everything the thief started, voids every signature made before and freezes the account |
| **Haven** | In an emergency the money can go to one place only: a second account whose key is offline |
| **Ladder** | Session key < Ed25519 < ML-DSA < guardians < printed sheet. A colder key can always undo what a warmer one did |
| **Release Guard** | Upgrades through CAP-85 references. Each account checks every release against its own rules and stays where it is if they are broken. Anyone can trigger that check |
| **Replay** | `tools/dar` asks the old and the new code the same 19,696 questions and lists every no that became a yes. It finds 98 in the drill's bad release and none in the good one |
| **Incident registry** | A theft report on chain that a stolen Ed25519 key can't file |
| **Sentinel** | Part of the watchtower. Fixed rules that freeze, rescue or pin, if the owner allowed it. If a theft is about to go through and the owner still sleeps, it moves the money to the haven. It can never send money anywhere but to the haven |
| **Dormancy plan** | For ordinary G accounts, today: a signed payment that Stellar accepts only after, say, a year of silence |

```bash
npm run app           # then open Rescue, and let a thief rob you
npm run demo:v2       # about 8 minutes: the heist, a dispute, two releases, a dormancy plan
scripts/release-dossier.sh   # makes the replay reports again (needs Rust)
```

In the demos of version 2 a "day" lasts seconds, so that the waiting times pass. That setting is part of the account, it is visible on chain, and an account that uses it can never reach the last security stage. The council, the auditor and the bad release are made up for the drill.

[What is built and what is not](./docs/v2/README.md) · [Design](./docs/v2/ARCHITECTURE-V2.md) · [Threat model](./docs/v2/THREAT-MODEL-V2.md) · [Decisions 16 to 28](./docs/DECISIONS.md#version-2)

<!-- proof-v2:start -->
Run of 2026-12-26 00:17 UTC.

| # | Step | Outcome on chain | Tx |
|---|---|---|---|
| 35 | a hot account and its cold haven are born in one transaction | ✅ | [`b71665d9…`](https://stellar.expert/explorer/testnet/tx/b71665d916dea17b73918e074515c8ccccd63b5ca8efaa965cdaffcdf8763ca3) |
| 35a | the Ed25519 key pays 10 XLM at once, from the instant budget of 100 a day | ✅ | [`6f314c32…`](https://stellar.expert/explorer/testnet/tx/6f314c32c06039ef536483da6ff3e866cb0b2fa474fe5559071880eefa9c7164) |
| 36 | the thief pays out 101 XLM | ❌ `UseQueue` | [`2fa0485b…`](https://stellar.expert/explorer/testnet/tx/2fa0485b1b16d9dad10b2a041028a722b88850da8af19641d97c06f36dfac8e9) |
| 37 | the thief queues 600 XLM instead, for everyone to see | ✅ | [`5e2ecc4e…`](https://stellar.expert/explorer/testnet/tx/5e2ecc4e7457bf423a2db767db9e9a718bb342d3d527b237b9a957dec4b4829f) |
| 38 | the thief executes it before the delay is over | ❌ `QueueNotReady` | [`c29aa01e…`](https://stellar.expert/explorer/testnet/tx/c29aa01e30b21133944d12803204f7223cf6176c1ff27fa9572c19ab5a6f26f6) |
| 39 | the owner calls it off with ML-DSA | ✅ | [`22233715…`](https://stellar.expert/explorer/testnet/tx/22233715f825cdbe3f03bfcdb2c7fad8ff1ae97b55a98d9163fe0deebcbf5a0c) |
| 39a | the thief executes it all the same | ❌ `NotFound` | [`db881c65…`](https://stellar.expert/explorer/testnet/tx/db881c658200313ead1e3aae1b47dd18c7cb98b7eaed6ace8d339bff27a9da4a) |
| 40 | the thief calls off the owner's payment | ❌ `TierTooLow` | [`347fd37c…`](https://stellar.expert/explorer/testnet/tx/347fd37c7751bff11927326f81630126b65bbe73bd272010effc6ddb106ec76b) |
| 40a | the owner queues 200 XLM | ✅ | [`53279b8b…`](https://stellar.expert/explorer/testnet/tx/53279b8ba6a9d97de0bd8e8656137c92b71545876852df8bff5d9c406d5745b0) |
| 40b | after the delay anyone can execute the owner's payment | ✅ | [`b0b41ada…`](https://stellar.expert/explorer/testnet/tx/b0b41adacc4ae43e690b31e2312b5c6c5ba8a810a24827dd8d89438d54885590) |
| 41 | the thief makes themself the haven | ❌ `InsufficientSignature` | [`f209cb9d…`](https://stellar.expert/explorer/testnet/tx/f209cb9d7889b4a6318bf10d013e603346379279b2f07665c8d84a30df706c36) |
| 42 | two guardians call it off | ✅ | [`95a5b5f3…`](https://stellar.expert/explorer/testnet/tx/95a5b5f391d412a943c909518911720f110b896c8d1f0ca29ac92461501034ce) |
| 42a | a thief with BOTH keys proposes it: it has to wait 14 days | ✅ | [`53c86dbc…`](https://stellar.expert/explorer/testnet/tx/53c86dbc545d240f14c0cb4a0c36559535b72a5d65ecc6ddc34b1c956ad7d45d) |
| 43 | the helper moves everything to the haven, the only place it can | ✅ | [`11d40b16…`](https://stellar.expert/explorer/testnet/tx/11d40b168bbfda0e09c9b8bb6491e94b9117d882bc64ddc924749a9fb6809aea) |
| 44 | a phished ML-DSA signature that was still valid | ❌ `StaleEpoch` | [`43908460…`](https://stellar.expert/explorer/testnet/tx/439084603d19d177ace5fce7a98315de3b4faafa7a08eac4f77478b5bf8406ca) |
| 44a | the owner voids every signature made so far | ✅ | [`b4481d78…`](https://stellar.expert/explorer/testnet/tx/b4481d78f157920280c737dfa40e3b404adade327d2f0eecc2a2588d935b65c9) |
| 45 | a wallet is tricked into signing for a whole day | ❌ `ValidityTooLong` | [`b438401b…`](https://stellar.expert/explorer/testnet/tx/b438401be8ab0026541501e4816985f63ff55e578c80dbf7ba9ed190a3fee929) |
| 45a | a genuine ML-DSA signature, seconds after it expired | ❌ `SignatureExpired` | [`935d9dbd…`](https://stellar.expert/explorer/testnet/tx/935d9dbdda4fbc9109d390bd5b2248643f017bd16ab91c0b5b73881b6dbe2e29) |
| 46 | the helper tries to pay itself | ❌ `InvalidSignature` | [`70c9337c…`](https://stellar.expert/explorer/testnet/tx/70c9337c798a78d7025b57f32c9ba0d76961d16827ab522c9319339cfeeafaeb) |
| 47 | the thief pays from a frozen account | ❌ `Frozen` | [`843c7812…`](https://stellar.expert/explorer/testnet/tx/843c7812a496031f0f9873eb18cac6ccb806fa900b5b78d5e113de46426346ad) |
| 47a | one guardian freezes the account | ✅ | [`909e6b97…`](https://stellar.expert/explorer/testnet/tx/909e6b975498811d513f2f07b4b0c0dce4733d8102b9c007b76c0722ea0450b3) |
| 48 | the freeze ends by itself, and the owner pays | ✅ | [`1f8a8b07…`](https://stellar.expert/explorer/testnet/tx/1f8a8b077e89d02e9ae42564105b76970a7e38645454118575e28a5fbd869338) |
| 49 | 2.1.0 goes live: the followers A and B switch in one ledger, pinned C doesn't | ✅ | [`62c43def…`](https://stellar.expert/explorer/testnet/tx/62c43def757416fa4b38a34d90afec2c8abc256a369c637559f50ad70c8fd9ce) |
| 49a | a release registry whose council is three post-quantum accounts | ✅ | [`2133fc3f…`](https://stellar.expert/explorer/testnet/tx/2133fc3f6ab44d9e3aec631179589102ed38d3ae7cb358511efc1b62d003e09e) |
| 49b | release 2.1.0 is audited, soaked on the canary ring, and scheduled with 14 days' notice | ✅ | [`b319621a…`](https://stellar.expert/explorer/testnet/tx/b319621acb04562c8f8fd110d3d5f9fa70d3ae5141414d6560819771e467917e) |
| 50 | anyone has the strict account B pin itself in time | ✅ | [`747ac6fd…`](https://stellar.expert/explorer/testnet/tx/747ac6fd819a075c7e0648c86e4ab6d3a64a2dadee6687e13b95e3f1b59f3cab) |
| 50a | a hacked council schedules 2.2.0, which drops the instant budget. No auditor approved it | ✅ | [`321823e6…`](https://stellar.expert/explorer/testnet/tx/321823e659ac433fb8d930fdce9daa5c425788e1896b94fad2b5f86f772b7e81) |
| 50b | 2.2.0 goes live: only A runs it | ✅ | [`12c664c8…`](https://stellar.expert/explorer/testnet/tx/12c664c82689c13ab95b57750a20c9284e69addc059c03943bfb185d08a52c14) |
| 51 | the same on A, whose owner accepts any release | ❌ `PolicyNotViolated` | [`4bae7c87…`](https://stellar.expert/explorer/testnet/tx/4bae7c876babe8f1e39b712f24b9c04c421eab06e610312e4b7e12aa66f402a9) |
| 52 | two council members roll back: A is on 2.1.0 again, at once | ✅ | [`37bc1fac…`](https://stellar.expert/explorer/testnet/tx/37bc1fac3fea2966d659d5b35e4f69a428d9cdd798ab8c1f97b782020b948362) |
| 53 | B's owner is tricked into moving to it | ❌ `ReleaseNotApproved` | [`152f4d67…`](https://stellar.expert/explorer/testnet/tx/152f4d67728f2676927a9a7721ccdbc61742565eb2439275e2f0fd84f6b89fb2) |
| 53a | the full council revokes the evil code for good | ✅ | [`a2ea2e41…`](https://stellar.expert/explorer/testnet/tx/a2ea2e41a691e2384617cf0c543ab42e895d31bd20e56b7752134f961d77bf65) |
| 54 | an heir uses a dormancy plan before the owner was silent for 60 seconds | ❌ `txBadMinSeqAgeOrGap` | never entered a ledger |
| 54a | after 60 seconds of silence the plan pays 9997.9983057 XLM to the heir | ✅ | [`233d1abb…`](https://stellar.expert/explorer/testnet/tx/233d1abb21c190fa04608e3935fec7e14e699f27f76ffef64516a10660b0ce43) |
| 54b | a plan is void once its owner has done anything at all | ❌ `txBadSeq` | never entered a ledger |
| 55 | while contested, the thief queues another payment | ❌ `Contested` | [`2bd3339c…`](https://stellar.expert/explorer/testnet/tx/2bd3339c0f207693a67f7254469e5e31528e4ec72813164c68995d836464ea52) |
| 55a | a thief has the ML-DSA key and queues 900 XLM: two guardians call it off | ✅ | [`ccba9760…`](https://stellar.expert/explorer/testnet/tx/ccba9760e368d4500453730785d99c32490efdc54652adb1178e9d5f892abdff) |
| 55b | the guardians start replacing the stolen key | ✅ | [`d1c4dc4c…`](https://stellar.expert/explorer/testnet/tx/d1c4dc4c62bdc2a64b3c2d47eb8583bfe1f4e865db323878f0098b177449eb6b) |
| 55c | the thief, who has both keys, vetoes that. The account is now contested | ✅ | [`905fafc1…`](https://stellar.expert/explorer/testnet/tx/905fafc1f682400fee9cdcdf2e938a11589fd5a113ab78c1554921f0acf20d42) |
| 55d | but a stranger may send the money to the haven | ✅ | [`4cb20bf5…`](https://stellar.expert/explorer/testnet/tx/4cb20bf5e0c2482dc9e87bf04294c046ee3ea5181efebfcb0f78855fc14befb0) |
| 56 | the printed break-glass sheet ends the dispute with a new key | ✅ | [`7fa65a2e…`](https://stellar.expert/explorer/testnet/tx/7fa65a2eaf9450d4c589915b5329d398d0df9f9eb4f67b235e7ae12d209da037) |
| 56a | new money arrives, and the thief signs with the stolen ML-DSA key | ❌ `PqKeyMismatch` | [`67955e33…`](https://stellar.expert/explorer/testnet/tx/67955e33fe8384b0f8570434b15dc2c2c53f9eaca652cd716d1a07b32ac8cab8) |
| 57 | the owner puts the incident on record | ✅ | [`a081608e…`](https://stellar.expert/explorer/testnet/tx/a081608e29a4e54fdd044e87c3420c64857a91e7fd0144662cec05d440ca8056) |
| 57a | the Ed25519 key files a false incident report | ❌ `InsufficientSignature` | [`2204f567…`](https://stellar.expert/explorer/testnet/tx/2204f56741b1be0692030b27f897238e6b16d1f0bc61a5a7c112efc33f0c72f7) |
<!-- proof-v2:end -->

<!-- contracts-v2:start -->
| Contract | ID |
|---|---|
| `quanta-factory-v2` | [`CAVZ66A7YQPYPS6HAG2FO6QMZEPHB3LJK2WU4HQWXPB55CKNN7A6OUKU`](https://stellar.expert/explorer/testnet/contract/CAVZ66A7YQPYPS6HAG2FO6QMZEPHB3LJK2WU4HQWXPB55CKNN7A6OUKU) |
| `incident-registry` | [`CBXB2STM3JHGNVCK4DDGHFAUE77M5SOFAKP3VYBE7LF4UVINAHSEUSZH`](https://stellar.expert/explorer/testnet/contract/CBXB2STM3JHGNVCK4DDGHFAUE77M5SOFAKP3VYBE7LF4UVINAHSEUSZH) |
| Example vault, robbed and rescued | [`CAL5AZEJEXTWA6KRDUOCHPOPBEE4ID4NKZXW4MW27MGWENSAIBOO2YLT`](https://stellar.expert/explorer/testnet/contract/CAL5AZEJEXTWA6KRDUOCHPOPBEE4ID4NKZXW4MW27MGWENSAIBOO2YLT) |
| Its haven | [`CDFGC2NTQMYPU7ZHBS7MBEIMXOCNTVD27V7Y3YD4AAS2QNN32QSEBLKE`](https://stellar.expert/explorer/testnet/contract/CDFGC2NTQMYPU7ZHBS7MBEIMXOCNTVD27V7Y3YD4AAS2QNN32QSEBLKE) |
| `release-registry` of the **DRILL**, with a council we made up | [`CA3GFTF7OLNJD5NJTVYTHS7WOQUXF4LAX6FCAKPLZLFM54Z4ZRW5LQ7N`](https://stellar.expert/explorer/testnet/contract/CA3GFTF7OLNJD5NJTVYTHS7WOQUXF4LAX6FCAKPLZLFM54Z4ZRW5LQ7N) |
| Account A, follows every release | [`CCONY3RZWALDEIK76YPHAFFTG7BX6JRGSWOX3LZWWEOD5EACFYZFSG6C`](https://stellar.expert/explorer/testnet/contract/CCONY3RZWALDEIK76YPHAFFTG7BX6JRGSWOX3LZWWEOD5EACFYZFSG6C) |
| Account B, follows with rules | [`CCV2RQ6HU5X6VG4BY75V3J4D2DXOFGFAYHGUT5LSWZOGI3WER7HXFKHM`](https://stellar.expert/explorer/testnet/contract/CCV2RQ6HU5X6VG4BY75V3J4D2DXOFGFAYHGUT5LSWZOGI3WER7HXFKHM) |
| Account C, pinned | [`CA45Q567AXJWE5VLEKCZUPUG5WP4S7NL2RIZWEMJPN3QFFNET7ATYSVQ`](https://stellar.expert/explorer/testnet/contract/CA45Q567AXJWE5VLEKCZUPUG5WP4S7NL2RIZWEMJPN3QFFNET7ATYSVQ) |
<!-- contracts-v2:end -->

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
- **Version 2 can't save what the thief takes at once.** The instant budget is gone, and everything else is safe only if somebody notices before the delay ends. A thief who holds the owner's key, enough guardians and the sheet can't be stopped.
- **Version 2 is a new account, not an update.** Version 1 has no upgrade function, so its owner has to move the money. Deposits in other protocols must be withdrawn before they can go to a haven.
- **The Sentinel follows fixed rules.** It has no trained model.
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
