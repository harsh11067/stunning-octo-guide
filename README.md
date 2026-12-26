<div align="center">

<a href="#see-it"><img src="./docs/assets/banner.jpg" alt="QuantaSwitch: post-quantum accounts for Stellar. A ruined arch under a violet moon, and a marble head cracked by golden light." width="100%"></a>

**Commit to a post-quantum key today. Switch when Ed25519 breaks. Keep your money even if a key is already stolen, or the right key signs the wrong thing.**

[![ci](https://github.com/harsh11067/stunning-octo-guide/actions/workflows/ci.yml/badge.svg)](https://github.com/harsh11067/stunning-octo-guide/actions/workflows/ci.yml)
[![watchtower](https://github.com/harsh11067/stunning-octo-guide/actions/workflows/watchtower.yml/badge.svg)](https://github.com/harsh11067/stunning-octo-guide/actions/workflows/watchtower.yml)
[![License: Apache-2.0](https://img.shields.io/badge/license-Apache--2.0-b9a5ff)](./LICENSE)
![Stellar Protocol 30, testnet](https://img.shields.io/badge/Stellar-Protocol%2030%20testnet-b9a5ff)
![Not audited](https://img.shields.io/badge/audit-none%20yet-ffcf8a)

[Proof](./docs/PROOF.md) · [Architecture](./docs/ARCHITECTURE.md) · [Version 2](./docs/v2/README.md) · [Version 3](./docs/v3/README.md) · [Lifeboat](./docs/LIFEBOAT.md) · [Tests](./docs/TESTING.md) · [Limits](./docs/LIMITS.md) · [For judges](./docs/SUBMISSION.md)

</div>

> [!WARNING]
> Testnet only. Nobody independent has audited this code. Don't use it with real money.

## Why

A Stellar address **is** an Ed25519 public key. A large quantum computer could turn it into the secret key. From that day on an owner can't migrate safely, because the attacker can sign the "migration" first. So the commitment has to be made before.

<!-- numbers:start -->
| | |
|---|---|
| **12** | kinds of theft replayed against two accounts each. Stolen: 5,340 of 12,000 XLM without the shield, 42 with it |
| **97** | steps of two demos on testnet. 95 have a transaction you can open, the others are refused before they become one |
| **34** | of them are attacks and mistakes, each refused with exactly the expected error |
| **49.1 billion XLM** | guarded by Ed25519 alone on Mainnet, counted from one complete ledger |
<!-- numbers:end -->

## See it

<a href="https://github.com/harsh11067/stunning-octo-guide/releases/download/v3.0.0/demo.mp4"><img src="./docs/assets/demo.webp" alt="Recording of the web app on testnet: a theft is run again, a lying page is exposed, and a sleeping account is carried to safety" width="100%"></a>

[The whole video, two and a half minutes](https://github.com/harsh11067/stunning-octo-guide/releases/download/v3.0.0/demo.mp4), three times slower than this and with captions. Waiting for the network is cut out, and each cut says so.

<table>
<tr>
<td width="50%"><img src="./docs/assets/lab.jpg" alt="The Lab page: 5,340 of 12,000 XLM stolen without the shield, 42 with it"><br><b>Lab.</b> Pick a famous theft and run it again, against both accounts.</td>
<td width="50%"><img src="./docs/assets/shield.jpg" alt="The Shield page says 50 XLM to Alice, while qs-verify shows a payment of 900 XLM to somebody else"><br><b>Shield.</b> The page lies. The separate program reads what you really sign.</td>
</tr>
<tr>
<td width="50%"><img src="./docs/assets/rescue.jpg" alt="The Rescue page: a thief holds the key and has queued all 1,000 XLM, with the time left and the buttons to stop it"><br><b>Rescue.</b> Hand your key to a thief on testnet, then stop them, or sleep through it.</td>
<td width="50%"><img src="./docs/assets/lifeboat.jpg" alt="The Lifeboat page after a rescue: 9,900 XLM are in a post-quantum account and the owner is still asleep"><br><b>Lifeboat.</b> Break Ed25519 in a simulation and carry a sleeping stranger's money to safety.</td>
</tr>
<tr>
<td><img src="./docs/assets/radar.jpg" alt="The Radar page with the Exposure Index: 49.1 billion XLM guarded by Ed25519 alone"><br><b>Radar.</b> How exposed is an address, and what should its owner do?</td>
<td><img src="./docs/assets/proof.jpg" alt="The Proof page with the list of demo transactions and their results"><br><b>Proof.</b> Every claim is a transaction. Your browser checks them again.</td>
</tr>
</table>

## Twelve thefts, run again

Most of the money stolen in recent years left with a **valid** signature. The screen lied, a server signed whatever it was told, an agent was talked into it. So in version 3 the account itself decides what a signature may mean. We replayed twelve attacks on testnet, each against two accounts with 1,000 XLM: one without this shield and one with it.

<!-- lab:start -->
| What happened | Reported loss | Without the shield | With it |
|---|---|---|---|
| [Coincheck](./docs/v3/REPLAY-LAB.md#coincheck), 2018-01 | $530 million | 1,000 | **0** |
| [Binance](./docs/v3/REPLAY-LAB.md#binance), 2026-10 | $6.3 billion | 100 | **40** |
| [Bybit](./docs/v3/REPLAY-LAB.md#bybit), 2025-02 | $1.46 billion | 900 | **0** |
| [Bitget](./docs/v3/REPLAY-LAB.md#bitget), 2026-09 | $388 million | 100 | **0** |
| [Drift](./docs/v3/REPLAY-LAB.md#drift), 2026-04 | $285 million | 900 | **0** |
| [Ronin](./docs/v3/REPLAY-LAB.md#ronin), 2022-03 | $540 million | 900 | **0** |
| [Address poisoning](./docs/v3/REPLAY-LAB.md#poison), 2022–2024 | $84 million, 6,633 victims | 90 | **0** |
| [Wallet drainers](./docs/v3/REPLAY-LAB.md#drainer), 2025 | $84 million in a year | 100 | **0** |
| [Spoofed simulations](./docs/v3/REPLAY-LAB.md#redpill), 2025-01 | 143 ETH in one case | 50 | **0** |
| [Talked-round agents](./docs/v3/REPLAY-LAB.md#agent), 2026 | $150,000 to $200,000 in one case | 100 | **2** |
| [Wrench attacks](./docs/v3/REPLAY-LAB.md#wrench), 2026, first half | $124 million at stake, 52 attacks | 100 | **0** |
| [Q-Day](./docs/v3/REPLAY-LAB.md#quantum) | Hasn't happened | 1,000 | **0** |
| **All 12**, of 12,000 XLM on each side | | **5,340** | **42** |
<!-- lab:end -->

This shows the mechanics and not the scale, on accounts whose day lasts seconds. We chose the attacks and wrote both sides. "Without" is an ordinary Stellar account or our own with the shield off. [Every step, what stops it and what doesn't](./docs/v3/REPLAY-LAB.md). Run it yourself: `npm run lab`, or the **Lab** page.

## What it does

| | |
|---|---|
| **Armed account** | A smart account stores the hash of an ML-DSA key today. Ed25519 keeps working for small payments. Changing the account already needs the post-quantum key |
| **Quantum Canary** | A bounty behind an Ed25519 key that **nobody knows**, made from a published string (RFC 9380). A valid signature means that Ed25519 is broken. Every subscribed account then refuses Ed25519, with no oracle and no admin. A second canary covers P-256, the curve in passkeys |
| **The switch** | Classical → Armed → Hybrid → PostQuantum. The last step deletes the Ed25519 key on chain |
| **Rescue** | For when a thief already holds a key. Small amounts leave at once, everything else waits in public for hours or days. A colder key can call it off, and in an emergency the money can go to one place only: your haven |
| **Two-key mode** | Money for strangers needs two different keys. A stolen Ed25519 key alone takes **nothing**, even if nobody is watching |
| **Lifeboat** | For ordinary `G…` accounts, today. When a canary trips, anyone can carry the money to the owner's post-quantum account, and nowhere else |
| **Shield** | The first payment to an address waits in public. The owner signs *outcomes*, "at most 40 XLM leave, at least 39 USDC arrive", and the account compares its real balances. It freezes itself when too much leaves at once. [Version 3](./docs/v3/README.md) |
| **Second pair of eyes** | [`qs-verify`](./docs/v3/VERIFIER.md), a separate Rust program for another device, reads the request itself. The account refuses dangerous ones without its signature |
| **Mandates and tripwires** | A key for an agent says whom it may pay and how much. A tripwire looks exactly the same, also on chain, and freezes the account when a thief tries it |
| **Release Guard** | An account checks every upgrade against its own rules and stays on its old code if they are broken. A replay of 21,336 requests lists every "no" that became a "yes" |
| **Break-glass** | A one-time key made only of SHA-256, written down as 24 words. It still works if lattice cryptography falls too |
| **Watchtower** | Freezes, rescues and warns, by fixed rules. It can send money nowhere but to the haven. A backup runs [on GitHub](./.github/workflows/watchtower.yml), so it doesn't depend on one computer |
| **For existing OpenZeppelin accounts** | An ML-DSA signer and canary protection as add-ons. OpenZeppelin's code stays untouched |

## Try it

You need Node 22.13 or newer. No secrets, no wallet, no local network.

```bash
git clone https://github.com/harsh11067/stunning-octo-guide quantaswitch && cd quantaswitch
npm ci
npm run verify     # checks every claim against testnet, read-only
npm run app        # the web app, on http://localhost:5173
```

Good first steps in the app: **Lab**, replay a theft. **Rescue**, hand over the key. **Lifeboat**, put someone to sleep. Or **My account**, create a test account and attack it yourself. It also works with [your own Freighter wallet](./docs/WALLET.md), now called Varial.

<details>
<summary><b>More commands</b></summary>

```bash
npm run demo              # about 2 minutes: the whole ceremony and every attack, with fresh keys
npm run demo:v2           # about 8 minutes: thefts, a bad release, a dispute, two sleeping owners
npm run lab               # about 4 minutes: twelve thefts, with and without the shield
npm run drill:backup      # about 80 seconds: a tower that was never told about an account saves it
npm run drill:sentinel    # about a minute: the watchtower against a real theft

npm run quanta -- init                      # an account from the command line, armed with ML-DSA-65
npm run quanta -- scan <any address>        # how exposed is it?
npm run quanta -- migrate begin             # and then: migrate finalize

npm run setup             # Rust 1.93.0 and Stellar CLI 30.1.0, for contract work
npm run contracts:build && npm run contracts:test
npm test
```

The services `npm run sponsor`, `npm run watchtower` and `npm run radar` work without configuration. Options are in [`.env.example`](./.env.example). For alerts on Telegram, put a bot token in `.env` and run `npm run telegram:link`.

</details>

## How it fits together

```mermaid
flowchart LR
  user([Owner]) --> app[Web app and CLI]
  app --> sdk[TypeScript SDK]
  sdk --> v1[Account v1]
  sdk --> v2[Account v2 with queue, haven and shield]
  sdk --> boat[Lifeboat for G accounts]
  eyes[qs-verify<br/>on another device] -->|co-signs what it has read| v2
  canary{{Quantum Canary<br/>Ed25519 and P-256}} --> v1
  canary --> v2
  canary --> boat
  canary --> oz[OpenZeppelin accounts]
  tower[Watchtower<br/>and its backup on GitHub] --> v1
  tower --> v2
  tower --> boat
  v2 --> haven[(Haven<br/>post-quantum key, offline)]
  boat --> haven
```

| Folder | What is in it |
|---|---|
| [`contracts/`](./contracts) | Ten Soroban contracts in Rust and their test suite |
| [`packages/`](./packages) | SDK, radar, watchtower, fee sponsor, command line, the Replay Lab |
| [`app/`](./app) | The web app |
| [`tools/`](./tools), [`releases/`](./releases) | The verifier `qs-verify`, the replay of old code against new code, and the count of every Mainnet account |
| [`fuzz/`](./fuzz), [`vectors/`](./vectors) | Fuzz targets, and test vectors shared by TypeScript, Rust and the Soroban host |
| [`docs/`](./docs) | Everything written, with [an index](./docs/README.md) |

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

## Security

Report a weakness [in private](https://github.com/harsh11067/stunning-octo-guide/security/advisories/new). [SECURITY.md](./SECURITY.md) says what counts, and [AUDIT.md](./docs/AUDIT.md) is the package for whoever audits this: scope, invariants, trust assumptions, known issues, and how to run every check.

The most important limits, and [all of them here](./docs/LIMITS.md):

- No independent audit, and no Mainnet deployment.
- Only the account's own authorization is post-quantum. Stellar's fee payers and consensus still use Ed25519.
- A canary notices an attacker who claims the bounty. A silent one never trips it. Two-key mode and the finished switch protect without it, the Lifeboat doesn't.
- The shield stops a thief who has one key. With both keys a first payment still leaves after a public day, unless someone calls it off.
- An ordinary `G…` account can't be made safe from the inside until the protocol allows other signers. The Lifeboat gets the money out, if it leaves before the attacker comes.

## Prior art and credits

- Stellar's ML-DSA account example (CAP-87 host functions, sizes, context, re-simulation).
- Strongroom and mldsa-smart-account-demo: ML-DSA vaults/accounts in this hackathon. QuantaSwitch adds the canary, pre-commitment phases, guardians with veto, hash-based break-glass, capped sessions and a migration planner.
- Nebula (SCF): XMSS hash-based wallet on Stellar.
- Sattath & Wyborski, *Protecting Quantum Procrastinators with Signature Lifting* (quantum canaries concept).
- `@noble/post-quantum`, `@noble/curves` by Paul Miller. OpenZeppelin Stellar Contracts.
- The web app's 3D scene uses three.js and GSAP. See [`app/readme.md`](./app/readme.md).

## License

[Apache-2.0](./LICENSE). Contributions are welcome: [CONTRIBUTING.md](./CONTRIBUTING.md). All code here was written during the submission period of Stellar Hacks: Full Orbit, which the commit history shows.
