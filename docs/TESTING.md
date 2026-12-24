# Testing

| Layer | Where | Status |
|---|---|---|
| Contract tests, with really signed authorization entries | `contracts/tests` | 93 tests pass |
| Authorization matrix | table in `architecture.md` §2.5, parsed by `suite/matrix.rs` | every cell, allowed and denied |
| Property tests of the invariants | `suite/invariants.rs` | random operation sequences, 256 cases in CI |
| Interop vectors: TypeScript ↔ RustCrypto ↔ Soroban host | `vectors/interop.json`, `suite/interop.rs` | ML-DSA 44/65/87, proof of possession, WOTS, signature encoding |
| Compiled wasm, not only native code | `suite/wasm.rs` | factory, address binding, costs |
| Mutation testing | see below | all 303 viable mutants caught |
| SDK, sponsor, watchtower, radar, CLI, app | `packages/*/test`, `app/test` | 53 tests pass |
| Web app in Chromium, production build | `app/e2e/story.spec.ts`, `scene.spec.ts` | 5 tests pass |
| Web app on testnet: ceremony, attacks, Q-Day, recovery sheet, passkey | `app/e2e/chain.spec.ts` | 3 tests pass |
| Testnet end to end | `npm run demo` → `proof.json` | 29 transactions, 10 of them attacks |
| Independent check of the above | `npm run verify` | reads testnet only |

No contract test mocks authorization: entries are built and signed the way a client does it.

## Run it

```bash
npm run contracts:build && npm run contracts:test
npm run typecheck && npm test
npm run verify
npx playwright install chromium && npm run app:test   # sends real testnet transactions
```

## Mutation testing

`cargo-mutants` plants one bug at a time in the contracts and checks that a test notices.

Run of 2026-12-23: 346 mutants, of which 43 don't compile. The first full run caught 283 of the other 303. The 20 survivors showed real gaps in the tests (nothing checked that `set_breakglass` works, that a burn counts against the allowance, or the exact size limits), but no bug in the contracts. After adding tests for them, a second run over the survivors caught all 20.

```bash
cargo install cargo-mutants --locked
cargo mutants -j3 --package quanta-account --package quanta-shared --package quantum-canary \
  --test-package quanta-tests -- -- --skip wasm::
```

## Not done

- Fuzzing with `cargo-fuzz`. Malformed signatures are only covered by the targeted tests and the property tests.
- NIST ACVP vectors. The ML-DSA vectors are ours; three independent implementations agree on them.
- A local-network integration run. Integration is tested on testnet instead.
- The app with a physical passkey, with the real Freighter extension, or in Firefox and Safari. CI leaves out the app's testnet tests, because Friendbot limits how often they can run.
- An external audit.
