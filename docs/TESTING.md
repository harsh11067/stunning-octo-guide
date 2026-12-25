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
| SDK, sponsor, watchtower, radar, CLI, app | `packages/*/test`, `app/test` | 84 tests pass |
| Web app in Chromium, production build | `app/e2e`: `story`, `pages`, `scene`, `passkey` | 10 tests pass. Every page is also checked with axe-core and at phone width |
| Web app on testnet: ceremony, attacks, Q-Day, recovery sheet, passkey, guardians with veto, Radar, canaries, live events, proof | `app/e2e`: `chain`, `live` | 7 tests pass |
| Web app with the real Freighter/Varial extension on testnet | `app/e2e/wallet.spec.ts`, see below | passes with version 5.55.0 |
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

## The real wallet extension

`app/e2e/wallet.spec.ts` loads the published extension into Chromium, makes a throwaway wallet inside it and clicks through it like a person. Nothing is mocked. It covers no wallet, the wrong network, a refusal, a closed window, a locked wallet, funding, a lock and a network change while connected, disconnecting, reloading, a refused transaction, and moving an account. At the end it checks the wallet's signature on the ledger.

```bash
scripts/get-wallet-extension.sh      # from the Chrome Web Store, into target/
npm run app:test -- wallet           # about a minute and a half
```

Without the extension, that test is skipped. [WALLET.md](./WALLET.md) is the same test by hand. On 2026-12-25 it passed, and the extension signed [`7f8f151c…`](https://stellar.expert/explorer/testnet/tx/7f8f151c537222212bc3f72c1b2135fffe095d1a3c9fb044dc09f439a39973f2).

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
- The app with a physical passkey, or in Firefox and Safari. The passkey tests use Chrome's virtual authenticators, told to stay silent, to lack PRF, or to act as a phone. On the one Windows 11 PC where a real one was tried, Windows never answered the request. The app had no time limit then; it has one now. The wallet connection with a hardware wallet or the wallet's mobile app. CI leaves out the app's testnet tests, because Friendbot limits how often they can run.
- Finishing a guardian recovery in the app. Accounts made there wait 3 days, so the browser test ends with the veto. `npm run demo` finishes one with a short delay.
- An external audit.
