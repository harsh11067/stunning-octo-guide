# For auditors

**No independent audit has taken place.** This page is the package for whoever does it, and a record of what we checked ourselves. Our own review doesn't replace yours.

## Scope

| Contract | Lines of code | Can it change after deployment? | Holds money? |
|---|---|---|---|
| `quanta-account-v2`, with the shield | 3,419 | only by the owner's own rules (CAP-85) | yes |
| `quanta-account` | 1,118 | no | yes |
| `lifeboat` | 284 | no | no, but it may move what owners allowed |
| `release-registry` | 495 | no | no |
| `incident-registry` | 188 | no | no |
| `quantum-canary` | 179 | no | the bounty |
| `canary-policy`, `mldsa-verifier` | 196 | no | no |
| `quanta-factory`, `quanta-factory-v2` | 152 | no | no |
| `shared`, `shared-v2` | 346 | compiled in | — |
| `tools/qs-verify`, not a contract | 1,903 | — | no, but it co-signs |

Lines without comments and blank lines, in `contracts/*/src`. No contract has an admin key. Suggested order: `shared` (WOTS and signature shapes), `quanta-account-v2/src/auth.rs`, `queue.rs`, `change.rs`, `shield.rs`, `execute.rs`, `mandate.rs`, then `lifeboat`.

Out of scope: the web app as a place to keep real keys, the Soroban host, OpenZeppelin's contracts.

## What must always hold

- Version 1: invariants I1 to I8 in [ARCHITECTURE.md](./ARCHITECTURE.md#9-threat-model), and every cell of the table in §2.5
- Version 2: invariants J1 to J11 in [THREAT-MODEL-V2.md](./v2/THREAT-MODEL-V2.md#3-invariants-property-tested-see-tests-v2)
- Two-key mode: money reaches an address that is neither trusted nor the haven only if two different kinds of key agreed, except for the instant budget of the ML-DSA key
- Version 3: K1 to K11 in [v3/DESIGN.md](./v3/DESIGN.md#what-must-always-hold)
- Lifeboat: tokens move only after an alarm, and only to the haven named in the owner's signature, less a reward of at most 1%

## What we trust

- The Soroban host: its signature checks, `require_auth`, ledger time and number, and that a contract can't be entered twice in one call
- SHA-256, ML-DSA (FIPS 204) through CAP-87, and that a hash-to-curve point has no known secret key (RFC 9380)
- Tokens that an owner chooses. A hostile token can fail or lie about itself. It must not reach other tokens
- The canaries that an owner chooses

## How to run every check

```bash
npm ci && npm run setup && npm run contracts:build
npm run contracts:test            # real signatures, no mocked authorization
cargo +nightly fuzz run --sanitizer none check_auth      # also: rescue_auth, verifiers, wots, verifier_decode
cargo mutants --package lifeboat --test-package quanta-tests -- -- lifeboat
scripts/release-dossier.sh        # replays 21,336 requests against old and new code
npm run verify                    # the deployed code is the code built here
```

[TESTING.md](./TESTING.md) has the results.

## Our own review

By the authors, with the help of an AI model. Not independent.

| Date | Where | Finding | State |
|---|---|---|---|
| 2026-12-26 | `quanta-account-v2`, two-key mode | **High.** An ML-DSA signature was accepted for calls in the name of the Ed25519 key. So one stolen ML-DSA key could start a payment as one key and confirm it as the other. The mode was hours old and only on testnet | Fixed. Paying in the name of the Ed25519 key needs its signature. Test: `one_key_cannot_pretend_to_be_two`. On testnet: row 59a |
| 2026-12-26 | `quanta-account-v2`, two-key mode | **Medium.** An Ed25519 session key still paid at once, up to its cap. Its public key is on chain, so whoever breaks Ed25519 has it too | Fixed. Only ML-DSA sessions pay in this mode. Test: `only_a_post_quantum_session_pays_at_once` |
| 2026-12-26 | the tests | The random fights never switched two-key mode on, so they couldn't find either of these | Fixed. A new one is about payments only. With either mistake put back it fails within seconds |
| 2026-12-26 | `quanta-account-v2` | With two-key mode on and no guardians, a canary trip leaves one key. Payments to new addresses then wait 14 days | By design, in [LIMITS.md](./LIMITS.md) |
| 2026-12-26 | `lifeboat` | Anyone can call `evacuate` with a token contract of their own and so create a `saved` event for a boarded account in alarm. No real token moves | Accepted. Readers of events must check the token |
| 2026-12-26 | `lifeboat` | Boarding again with fewer tokens doesn't take back older allowances. Those tokens can still go to the haven after an alarm | Accepted. `approve` with 0 ends an allowance |

| 2026-12-26 | the command line | **High.** Each retry of `recover breakglass` made a new signature with a one-time key. Two different ones can let others forge a third | Fixed. It signs once and resends that call |
| 2026-12-26 | the sponsor | **Medium.** A transaction that failed on chain cost it money and was charged to nobody. Parallel requests shared one budget | Fixed. The most a call can cost is held back first |
| 2026-12-26 | the watchtower | **Low.** It didn't keep canaries alive, and it asked a second RPC operator only when the first fell behind | Fixed. It does both, and compares the operators' data |
| 2026-12-26 | the plan of version 3 | Traps marked in public storage, and a breaker measured by the balance, wouldn't have worked | Built differently, see [v3](./v3/README.md#two-mistakes-in-the-plan) |

The last three rows come from [fifteen points](./v3/FINDINGS.md) that the research for version 3 suggests to audit.

## Dependencies

Checked on 2026-12-26 with `cargo audit` 0.23.0 and `npm audit`.

- **npm:** nothing known.
- **Rust, in the contracts:** nothing known.
- **Rust, only in the tests:** RUSTSEC-2026-0387 (`crypto-bigint` 0.5.5) and RUSTSEC-2026-0620 (`curve25519-dalek` 4.1.3), both through the Soroban host that the test environment uses. They aren't in the wasm. The versions are set by `soroban-env-host` 30.0.1.
- `soroban-sdk` is pinned to exactly 30.1.0, Rust to 1.93.0.
- CodeQL runs on every push.

## Known limits

[LIMITS.md](./LIMITS.md)
