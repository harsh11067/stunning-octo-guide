# QuantaSwitch: submission

Everything a judge needs on one page. Every claim here can be checked, and the last sections say what is not done.

| | |
|---|---|
| **Name** | QuantaSwitch |
| **In one line** | Commit to post-quantum today. Switch in one ledger when Q-Day comes. |
| **Event** | Stellar Hacks: Full Orbit |
| **Code** | <https://github.com/harsh11067/stunning-octo-guide> (Apache-2.0) |
| **Network** | Stellar testnet, Protocol 30 |
| **Check it in one command** | `npm ci && npm run verify` |

## The problem

A Stellar address is an Ed25519 public key. A large quantum computer could turn it into the secret key. From that day on, an owner can't migrate safely, because the attacker can sign the "migration" first. We counted all 11,351,113 classic accounts on Mainnet: Ed25519 alone guards 49.1 billion XLM.

## What it does

1. **Commit early.** A smart account stores the hash of an ML-DSA key today. The owner keeps signing small payments with Ed25519, up to a daily limit. Changing the account already needs the post-quantum key.
2. **Notice the break.** The Quantum Canary holds a bounty behind an Ed25519 key that nobody knows. Its key comes from a published string (RFC 9380), so everybody can check that. A valid signature means Ed25519 is broken. Every subscribed account then refuses Ed25519, without an oracle or an admin. A second canary covers P-256, the curve in passkeys.
3. **Switch.** Classical → Armed → Hybrid → PostQuantum. The last step deletes the Ed25519 key on chain.
4. **Recover.** Guardians can replace a lost key after a delay, and the owner can veto. A one-time key made only of SHA-256, written down as 24 words, still works if ML-DSA itself breaks.

## What was built

| Part | What it is |
|---|---|
| `contracts/quanta-account` | The account: phases, limits, sessions, guardians, veto, break-glass, lockdown |
| `contracts/quantum-canary` | The canary, for Ed25519 and P-256 |
| `contracts/quanta-factory` | Deploys accounts at an address known in advance |
| `contracts/mldsa-verifier`, `contracts/canary-policy` | The same protection for existing OpenZeppelin smart accounts |
| `packages/sdk` | TypeScript SDK: keys, signing, deploying, submitting |
| `packages/radar` | Scans an address and plans its migration |
| `packages/watchtower` | Watches canaries and accounts, locks accounts after a trip, sends alerts, also to Telegram |
| `packages/sponsor` | Pays fees, so a user needs no Ed25519 key |
| `packages/cli` | `npm run quanta` |
| `app` | The web app: the ceremony, an attack range, Radar, Canary, Recovery, Network, Learn, Build and Proof. It connects to the Freighter wallet, now called Varial |
| `tools/exposure-index` | Counts every Mainnet account from the history archive |

## Try it

```bash
git clone https://github.com/harsh11067/stunning-octo-guide quantaswitch && cd quantaswitch
npm ci
npm run verify     # reads testnet and checks every claim
npm run demo       # about 2 minutes: the whole story with fresh keys, attacks included
npm run app        # http://localhost:5173
```

Node ≥ 22.13 is enough. No secrets and no wallet are needed.

**In the web app:** My account → Create a test account → follow the steps. Then open **Attack** and try to steal from it. In **Switch**, rehearse Q-Day. To use your own wallet, see [WALLET.md](./WALLET.md).

## Evidence

| Claim | Where |
|---|---|
| Contracts are live, with IDs | [readme](../readme.md#deployed-contracts-testnet), [`deployments.json`](../deployments.json) |
| 34 demo transactions on testnet, 11 of them attacks that fail with the expected error | [readme](../readme.md#what-the-demo-proves), [`proof.json`](../proof.json) |
| Nobody knows the canary keys | `npm run verify`, or the Canary page |
| 105 contract tests, 84 TypeScript tests, 19 browser tests | [TESTING.md](./TESTING.md) |
| Every cell of the authorization table is tested | [`architecture.md`](../architecture.md) §2.5, `contracts/tests/tests/suite/matrix.rs` |
| Mutation testing: two runs planted 303 and 68 bugs that compile. All are caught, after we added tests for the 25 missed at first | [TESTING.md](./TESTING.md#mutation-testing) |
| Fuzzing: three targets, nothing found | [TESTING.md](./TESTING.md#fuzzing) |
| The wallet connection works with the real extension | [TESTING.md](./TESTING.md#the-real-wallet-extension) |
| 49.1 billion XLM behind Ed25519 alone | [`exposure-index.json`](../exposure-index.json), method in the [readme](../readme.md#how-exposed-is-stellar) |
| What it costs | [BENCHMARKS.md](./BENCHMARKS.md) |

## The judging criteria

| Criterion | Our answer |
|---|---|
| **Working product** | Everything above runs on testnet. The attacks are real transactions |
| **Innovation** | A public, trustless alarm that accounts obey by themselves. A commitment made before Q-Day. Lattice and hash-based keys in one account |
| **Market fit** | Usable without waiting for post-quantum signers in the protocol. It moves existing classic accounts and protects existing OpenZeppelin accounts |
| **Code quality** | The specification table is the test. Vectors agree between TypeScript, Rust and the Soroban host. Fuzzing and mutation testing |

## What is simulated

- The demo's tripped canaries are **simulations**. Their keys are public and their names say so. Nobody has broken Ed25519 or P-256.
- The demo shortens the delays so that it finishes: 10 ledgers for guardians and 1 ledger for Hybrid.

## What is not done

- No audit and no Mainnet deployment. Don't use it with real money.
- Only the account's own authorization is post-quantum. Fee payers and Stellar's consensus still use Ed25519.
- A canary notices only an attacker who claims the bounty. A silent one can take up to the daily Ed25519 allowance.
- Passkeys, on this device or on a phone, are tested with Chrome's virtual authenticators, not with physical devices. Firefox and Safari are untested.
- The packages aren't on npm.

The full list is in the [readme](../readme.md#honest-limits).
