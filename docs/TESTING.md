# Testing

| Layer | Where | Status |
|---|---|---|
| Contract tests, with really signed authorization entries | `contracts/tests` | 105 tests pass |
| Authorization matrix | table in `architecture.md` §2.5, parsed by `suite/matrix.rs` | every cell, allowed and denied |
| Property tests of the invariants | `suite/invariants.rs` | random operation sequences, 256 cases in CI |
| Interop vectors: TypeScript ↔ RustCrypto ↔ Soroban host | `vectors/interop.json`, `suite/interop.rs` | ML-DSA 44/65/87, proof of possession, WOTS, signature encoding, OpenZeppelin digests, both canary keys |
| OpenZeppelin adapter against OpenZeppelin's own account and verifier | `suite/oz.rs`, code in `contracts/tests/oz` | canary trip, thresholds, wrong keys, unusable setups |
| Compiled wasm, not only native code | `suite/wasm.rs` | factory, address binding, costs |
| Mutation testing | see below | all viable mutants caught, 303 and 68 |
| SDK, sponsor, watchtower, radar, CLI, app | `packages/*/test`, `app/test` | 62 tests pass |
| Web app in Chromium, production build | `app/e2e`: `story`, `pages`, `scene` | 6 tests pass. Every page is also checked with axe-core and at phone width |
| Web app on testnet: ceremony, attacks, Q-Day, recovery sheet, passkey, guardians with veto, Radar, canaries, live events, proof | `app/e2e`: `chain`, `live` | 7 tests pass |
| Fuzzing | `fuzz`, see below | 3 targets, nothing found |
| Testnet end to end | `npm run demo` → `proof.json` | 34 transactions, 11 of them attacks |
| Independent check of the above | `npm run verify` | reads testnet only |

No contract test mocks authorization: entries are built and signed the way a client does it.

## Run it

```bash
npm run contracts:build && npm run contracts:test
npm run typecheck && npm test
npm run verify
npx playwright install chromium && npm run app:test   # sends real testnet transactions
```

## Fuzzing

Three `cargo-fuzz` targets. Each has a firm rule instead of only looking for crashes.

| Target | Rule |
|---|---|
| `check_auth` | Signatures of every kind, bent or made up, in every phase. The account accepts one only if it is exactly what the key signed |
| `verifiers` | The same for the OpenZeppelin verifier with all three ML-DSA sizes, and for the canary |
| `wots` | For two different messages, each has a digit below the other's, so nobody can turn one one-time signature into another. A changed chain never leads to the same root |

Run of 2026-12-24, five minutes each: 260,118, 174,084 and 42,419 inputs. Nothing found. CI runs each target for a minute.

```bash
rustup toolchain install nightly && cargo install cargo-fuzz --version 0.13.2 --locked
cargo +nightly fuzz run --sanitizer none check_auth -- -max_total_time=300 -max_len=16384
```

## Mutation testing

`cargo-mutants` plants one bug at a time in the contracts and checks that a test notices.

Run of 2026-12-23: 346 mutants, of which 43 don't compile. The first full run caught 283 of the other 303. The 20 survivors showed real gaps in the tests (nothing checked that `set_breakglass` works, that a burn counts against the allowance, or the exact size limits), but no bug in the contracts. After adding tests for them, a second run over the survivors caught all 20.

Run of 2026-12-24 over the contracts that are new or changed since (`canary-policy`, `mldsa-verifier`, `quantum-canary`): 77 mutants, of which 9 don't compile. 63 of the other 68 were caught at once. The 5 survivors were in `canary-policy`: its limit of four canaries and verifiers, and the lifetime of its stored entry. New tests catch all 5.

```bash
cargo install cargo-mutants --locked
cargo mutants -j3 --package quanta-account --package quanta-shared --package quantum-canary \
  --test-package quanta-tests -- -- --skip wasm::
```

## Not done

- NIST ACVP vectors. The ML-DSA vectors are ours; three independent implementations agree on them.
- A local-network integration run. Integration is tested on testnet instead.
- The app with a physical passkey, with the real Freighter extension, or in Firefox and Safari. CI leaves out the app's testnet tests, because Friendbot limits how often they can run.
- Finishing a guardian recovery in the app. Accounts made there wait 3 days, so the browser test ends with the veto. `npm run demo` finishes one with a short delay.
- An external audit.
