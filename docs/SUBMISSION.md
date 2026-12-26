# QuantaSwitch: submission

Everything a judge needs on one page. Every claim here can be checked, and the last sections say what is not done.

| | |
|---|---|
| **Name** | QuantaSwitch |
| **In one line** | Commit to post-quantum today, switch in one ledger when Q-Day comes, and until then survive a stolen key, or a right key that signs the wrong thing. |
| **Event** | Stellar Hacks: Full Orbit |
| **Code** | <https://github.com/harsh11067/stunning-octo-guide> (Apache-2.0) |
| **Network** | Stellar testnet, Protocol 30 |
| **Video** | [Two and a half minutes](https://github.com/harsh11067/stunning-octo-guide/releases/download/v3.0.0/demo.mp4), recorded from the real app on testnet |
| **Check it in one command** | `npm ci && npm run verify` |

## The problem

A Stellar address is an Ed25519 public key. A large quantum computer could turn it into the secret key. From that day on, an owner can't migrate safely, because the attacker can sign the "migration" first. We counted all 11,351,113 classic accounts on Mainnet: Ed25519 alone guards 49.1 billion XLM.

## What it does

1. **Commit early.** A smart account stores the hash of an ML-DSA key today. The owner keeps signing small payments with Ed25519, up to a daily limit. Changing the account already needs the post-quantum key.
2. **Notice the break.** The Quantum Canary holds a bounty behind an Ed25519 key that nobody knows. Its key comes from a published string (RFC 9380), so everybody can check that. A valid signature means Ed25519 is broken. Every subscribed account then refuses Ed25519, without an oracle or an admin. A second canary covers P-256, the curve in passkeys.
3. **Switch.** Classical → Armed → Hybrid → PostQuantum. The last step deletes the Ed25519 key on chain.
4. **Recover.** Guardians can replace a lost key after a delay, and the owner can veto. A one-time key made only of SHA-256, written down as 24 words, still works if ML-DSA itself breaks.

## Version 2: when the key is already stolen

Version 1 protects against a key that is broken one day. Version 2 assumes that a thief already holds one.

1. **Money leaves slowly.** Each key may pay a small daily budget at once. Everything else waits in a public queue for 6 hours to 3 days, and longer the more is waiting.
2. **Colder keys win.** The keys form a ladder: Ed25519, ML-DSA, guardians, a printed sheet. Each can call off what itself or a hotter key started, never the other way round.
3. **There is a safe place.** Every account can name a haven in advance. Helpers, or anyone during a dispute, can move the money there, and only there.
4. **Upgrades can be refused.** Each account has its own rules for new code. When a release breaks them, anyone can have the account pin the code it already runs. A replay of 21,336 requests shows what a release would newly allow.
5. **Silence is safe.** In two-key mode an unknown address gets money only if two different keys agree. A stolen Ed25519 key alone takes nothing, even if no watchtower runs and nobody ever looks.
6. **Ordinary accounts get a dormancy plan.** Signed once and kept offline, it pays an heir only after the owner has been silent for the chosen time. It needs no contract.

## Version 3: when the right key signs the wrong thing

Most of the money stolen in recent years left with a valid signature: a changed web page, a hijacked signing server, an agent that was talked into it. So the account itself now decides what a signature may mean.

1. **Unknown addresses wait.** The first payment to anybody waits in public, however small, and the Ed25519 key alone can't send it at all.
2. **Outcomes are signed, not calls.** "At most 40 XLM leave, at least 39 USDC arrive." The account compares its real balances afterwards, and if they don't fit, nothing has happened.
3. **A second program has to agree.** `qs-verify`, written in Rust without any code from the app, reads the request on another device. Without its signature the account refuses what is dangerous.
4. **The account pulls its own brake.** It freezes itself when too much leaves in a day. No server is involved.
5. **Agents get a mandate, not a key,** and a tripwire looks exactly like one.

**Twelve thefts, run again on testnet,** from Coincheck to Binance, each against two accounts: 5,340 of 12,000 XLM stolen without the shield, 42 with it. [Every step, and what is still lost](./v3/REPLAY-LAB.md).

## Lifeboat: for the accounts people have today

An ordinary `G…` account can't have a post-quantum signer yet. CAP-72 is a draft without a protocol version. So its owner signs once and names a haven, an account with a post-quantum key. When a canary trips, anyone can carry the money there, and nowhere else, while the owner sleeps. It is a race against the attacker, and [LIFEBOAT.md](./LIFEBOAT.md) says so.

## What was built

| Part | What it is |
|---|---|
| `contracts/quanta-account` | The account: phases, limits, sessions, guardians, veto, break-glass, lockdown |
| `contracts/quantum-canary` | The canary, for Ed25519 and P-256 |
| `contracts/quanta-factory` | Deploys accounts at an address known in advance |
| `contracts/mldsa-verifier`, `contracts/canary-policy` | The same protection for existing OpenZeppelin smart accounts |
| `contracts/quanta-account-v2`, `contracts/quanta-factory-v2` | The account with the queue, the ladder and the haven, born together with its haven |
| `contracts/release-registry` | Releases with a council of post-quantum accounts, a soak time, notice, rollback and revocation |
| `contracts/incident-registry` | Theft reports that a stolen Ed25519 key can't file |
| `contracts/lifeboat` | The way out for ordinary accounts |
| `tools/qs-verify` | The second program: two decoders, its own flags, its own signature |
| `packages/lab` | The Replay Lab: twelve thefts as programs |
| `tools/dar`, `releases/` | Old code against new code, and the resulting reports |
| `packages/sdk` | TypeScript SDK: keys, signing, deploying, submitting |
| `packages/radar` | Scans an address and plans its migration |
| `packages/watchtower` | Watches canaries and accounts, locks accounts after a trip, freezes v2 accounts during a theft and moves the money to the haven if the owner stays silent, carries Lifeboats, sends alerts, also to Telegram. A backup of it runs on GitHub every 15 minutes |
| `packages/sponsor` | Pays fees, so a user needs no Ed25519 key |
| `packages/cli` | `npm run quanta` |
| `app` | The web app: the ceremony, an attack range, Radar, Canary, Recovery, Rescue, Lifeboat, Shield, Lab, Releases, Network, Learn, Build and Proof. It connects to the Freighter wallet, now called Varial |
| `tools/exposure-index` | Counts every Mainnet account from the history archive |

## Try it

```bash
git clone https://github.com/harsh11067/stunning-octo-guide quantaswitch && cd quantaswitch
npm ci
npm run verify     # reads testnet and checks every claim
npm run demo       # about 2 minutes: the whole story with fresh keys, attacks included
npm run demo:v2    # about 8 minutes: a theft, a bad release and a dispute
npm run lab        # about 4 minutes: twelve thefts, with and without the shield
npm run app        # http://localhost:5173
```

Node ≥ 22.13 is enough. No secrets and no wallet are needed.

**In the web app:** My account → Create a test account → follow the steps. Then open **Attack** and try to steal from it. In **Switch**, rehearse Q-Day. To use your own wallet, see [WALLET.md](./WALLET.md). **Lab** replays a theft in your browser. **Shield** shows a page that lies, and the program that notices. **Rescue** lets you watch a real theft on testnet and stop it, as the owner or as a guardian, or sleep through it while the Sentinel saves the money. **Lifeboat** lets you break Ed25519 in a simulation and save a sleeping stranger.

## Evidence

| Claim | Where |
|---|---|
| Contracts are live, with IDs | [PROOF.md](./PROOF.md#deployed-contracts), [`deployments.json`](../deployments.json) |
| 97 demo steps on testnet, 34 of them attacks and mistakes that are refused with the expected error (two of these before they even become a transaction) | [PROOF.md](./PROOF.md), [`proof.json`](../proof.json) |
| Nobody knows the canary keys | `npm run verify`, or the Canary page |
| Twelve thefts replayed, with and without the shield | [v3/REPLAY-LAB.md](./v3/REPLAY-LAB.md), `npm run lab` |
| 275 contract tests, 8 of the verifier, 156 TypeScript tests, 33 browser tests | [TESTING.md](./TESTING.md) |
| Every cell of the authorization table is tested | [ARCHITECTURE.md](./ARCHITECTURE.md) §2.5, `contracts/tests/tests/suite/matrix.rs` |
| Mutation testing: 1,683 planted bugs that compile. The tests catch 1,678, after we added tests for those missed at first. The other 5 change nothing | [TESTING.md](./TESTING.md#mutation-testing) |
| A release that would newly allow something is noticed | [`releases/`](../releases), [TESTING.md](./TESTING.md#differential-authorization-replay) |
| The watchtower freezes an account during a theft, on testnet | `npm run drill:sentinel`. To see it rescue the money too, open Rescue, get robbed and choose **Sleep through it** |
| A watchtower that starts afterwards and knows nothing still saves a boarded account | `npm run drill:backup` |
| Our own review, with the mistakes it found | [AUDIT.md](./AUDIT.md#our-own-review) |
| Fuzzing: five targets, nothing found | [TESTING.md](./TESTING.md#fuzzing) |
| The wallet connection works with the real extension | [TESTING.md](./TESTING.md#the-real-wallet-extension) |
| 49.1 billion XLM behind Ed25519 alone | [`exposure-index.json`](../exposure-index.json), method in the [readme](../README.md#how-exposed-is-stellar) |
| What it costs | [BENCHMARKS.md](./BENCHMARKS.md) |

## The judging criteria

| Criterion | Our answer |
|---|---|
| **Working product** | Everything above runs on testnet. The attacks are real transactions |
| **Innovation** | A public, trustless alarm that accounts obey by themselves. A commitment made before Q-Day. Lattice and hash-based keys in one account. An account that survives the theft of a key, refuses its own upgrade, and judges what a signature means |
| **Market fit** | Usable without waiting for post-quantum signers in the protocol. It moves existing classic accounts and protects existing OpenZeppelin accounts |
| **Code quality** | The specification table is the test. Vectors agree between TypeScript, Rust and the Soroban host. Fuzzing and mutation testing |

## What is simulated

- The demo's tripped canaries are **simulations**. Their keys are public and their names say so. Nobody has broken Ed25519 or P-256.
- The demo shortens the delays so that it finishes: 10 ledgers for guardians and 1 ledger for Hybrid. In the v2 demo and on the Rescue page, a "day" lasts seconds. Such an account says so itself: it can't reach stage 2.
- The Replay Lab repeats the mechanics of a theft and not its scale. We chose the attacks and wrote both sides. "Without the shield" is an ordinary account or our own with the shield off, and each replay says which.
- The council, the auditor and both releases of the v2 drill are ours. Nobody outside audited anything.

## What is not done

- No independent audit and no Mainnet deployment. Don't use it with real money. [AUDIT.md](./AUDIT.md) is ready for whoever does one.
- Only the account's own authorization is post-quantum. Fee payers and Stellar's consensus still use Ed25519.
- A canary notices only an attacker who claims the bounty. A silent one can take up to the daily Ed25519 allowance, unless the account has the shield, is in two-key mode or has finished the switch.
- Passkeys, on this device or on a phone, are tested with Chrome's virtual authenticators, not with physical devices. Firefox and Safari are untested.
- The watchtower has fixed rules only and must be running. Without the shield or two-key mode, a theft that nobody notices goes through after the delay.
- An ordinary `G…` account can still be emptied before its Lifeboat leaves. Only CAP-72 or something like it can change that.
- Stage 2 says that the settings are strong. It doesn't say that the code is free of bugs.
- With both keys a thief can still start a payment that leaves after a public day.
- What the plans have and we didn't build is listed for [v2](./v2/README.md#what-is-not-built) and [v3](./v3/README.md#what-is-not-built).
- The packages aren't on npm.

The full list is in [LIMITS.md](./LIMITS.md).
