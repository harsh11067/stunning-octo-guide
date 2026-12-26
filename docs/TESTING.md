# Testing

| Layer | Where | Status |
|---|---|---|
| Contract tests, with really signed authorization entries | `contracts/tests` | 275 tests pass, 105 for version 1 and 170 for version 2, the shield and the Lifeboat |
| Authorization matrix | table in `docs/ARCHITECTURE.md` §2.5, parsed by `suite/matrix.rs` | every cell, allowed and denied |
| Property tests of the invariants | `suite/invariants.rs`, `suite/rescue_invariants.rs`, `suite/shield_invariants.rs` | random operation sequences. For v2: random fights between an owner, a thief with some of the keys, guardians, a helper and strangers. Another one is about payments in two-key mode and knows which keys really signed. For the shield: a thief nobody watches, contracts that change their mind, a stolen mandate, the breaker, and `M…` addresses |
| The verifier `qs-verify` | `tools/qs-verify`, `vectors/witness.json` | 8 tests: the same requests must give the same words and flags in Rust, TypeScript and the contract |
| Twelve thefts, with and without the shield | `npm run lab` → `proof.json`, [v3/REPLAY-LAB.md](./v3/REPLAY-LAB.md) | 5,340 of 12,000 XLM stolen without, 42 with it |
| Interop vectors: TypeScript ↔ RustCrypto ↔ Soroban host | `vectors/interop.json`, `suite/interop.rs` | ML-DSA 44/65/87, proof of possession, WOTS, signature encoding, OpenZeppelin digests, both canary keys |
| OpenZeppelin adapter against OpenZeppelin's own account and verifier | `suite/oz.rs`, code in `contracts/tests/oz` | canary trip, thresholds, wrong keys, unusable setups |
| Compiled wasm, not only native code | `suite/wasm.rs` | factory, address binding, costs |
| Mutation testing | see below | 1,683 that compile. 1,678 are caught, the other 5 change nothing |
| SDK, sponsor, watchtower, radar, CLI, app | `packages/*/test`, `app/test` | 156 tests pass |
| Web app in Chromium, production build | `app/e2e`: `story`, `pages`, `scene`, `passkey` | 13 tests pass. Every page is also checked with axe-core and at phone width |
| Web app on testnet: ceremony, attacks, Q-Day, recovery sheet, passkey, guardians with veto, Radar, canaries, live events, proof | `app/e2e`: `chain`, `live` | 7 tests pass |
| Web app on testnet, version 2 and Lifeboat: a sleeping account carried to its haven, a theft in two-key mode, a theft stopped by the owner, slowed by a guardian, and stopped by the Sentinel while the owner sleeps, the stage of any account, the release dossiers, a dormancy plan | `app/e2e/rescue.spec.ts` | 8 tests pass |
| Web app on testnet, version 3: two thefts replayed by the browser, and a lying page that the real `qs-verify` exposes | `app/e2e/lab.spec.ts` | 3 tests pass. The last needs `QS_VERIFY=<path of the program>` |
| Web app with the real Freighter/Varial extension on testnet | `app/e2e/wallet.spec.ts`, see below | passes with version 5.55.0 |
| Fuzzing | `fuzz`, see below | 5 targets, nothing found |
| Old code against new code: Differential Authorization Replay | `tools/dar`, see below | 21,336 requests per release |
| Testnet end to end | `npm run demo`, `npm run demo:v2` → `proof.json` | 35 and 62 steps, 12 and 22 of them refused as expected |
| The watchtower against a real theft on testnet | `npm run drill:sentinel` | finds the account, freezes it, reports |
| A backup tower that was never told about an account | `npm run drill:backup` | finds it on the ledger and carries it to its haven, in 80 seconds |
| Independent check of the above | `npm run verify` | 210 checks, reads testnet only |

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

Five `cargo-fuzz` targets. Each has a firm rule instead of only looking for crashes.

| Target | Rule |
|---|---|
| `check_auth` | Signatures of every kind, bent or made up, in every phase. The account accepts one only if it is exactly what the key signed |
| `rescue_auth` | The same for the v2 account, whose signatures also carry an epoch and an end |
| `verifiers` | The same for the OpenZeppelin verifier with all three ML-DSA sizes, and for the canary |
| `verifier_decode` | The verifier's two decoders never crash and never read two different things, also in bent versions of real requests |
| `wots` | For two different messages, each has a digit below the other's, so nobody can turn one one-time signature into another. A changed chain never leads to the same root |

Run of 2026-12-24, five minutes each: 260,118, 174,084 and 42,419 inputs. `rescue_auth` followed on 2026-12-26 with 223,912, and `verifier_decode` with 3,487,339 in 100 seconds. Nothing found. CI runs each target for a minute.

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

Run of 2026-12-26 over all contracts of version 2: 768 mutants, of which 84 don't compile. Of the other 684, the tests catch 681. The last 3 change nothing that a caller could notice:

- `sweep_to_haven` without its own refusal of a stranger: the check right after it refuses with the same error.
- `spend` without its early return when nothing is spent: it then stores the budgets as they were.
- `FREEZE ^ SWEEP ^ PIN` in place of `|`: the three bits don't overlap.

That is the result after adding tests. 89 mutants survived at first, these 3 among them, and some only because that part of the run left out the release tests. Most of the others were exact limits, lifetimes of stored entries, and wrong calls that a later check would have refused with another error. The gaps that mattered most: nothing tested that a session refuses a transfer with a negative amount, that Ed25519 guardians stop counting after a canary trip, or that a council member must run approved code. The contracts did the right thing in every case, so no contract changed.

The release contracts only run as Wasm, so their run compiles each mutant first:

```bash
QUANTA_REBUILD=1 cargo mutants -j2 --timeout 400 --package quanta-account-v2 --package release-registry \
  -f '**/release.rs' -f 'contracts/release-registry/**' --test-package quanta-tests -- -- releases rescue_limits
cargo mutants -j2 --timeout 240 --package quanta-account-v2 --package quanta-factory-v2 \
  --package incident-registry --package quanta-shared-v2 --exclude '**/lockdown.rs' --exclude '**/release.rs' \
  --test-package quanta-tests -- -- rescue incident releases
```

Later on 2026-12-26 for everything that came after: two-key mode (54 that compile, 53 caught), the Lifeboat (77, of which 76) and the shield (497, all caught). The two that are left change nothing: a guard before a check that refuses the same, and the event for exactly zero. Some of these places were already in the runs above.

```bash
cargo mutants -j3 --package quanta-account-v2 --package lifeboat --test-package quanta-tests -- -- rescue shield two_keys lifeboat
```

`lockdown.rs` is left out because version 2 compiles version 1's file, which the first run covered. A few mutants of the second command need `QUANTA_REBUILD=1` too: those in `pin_if_policy_violated` and in the checks of a release change.

## A false alarm worth keeping

On 2026-12-26 the random fights for v2 failed once: two guardians had made the thief's address the haven, waited seven days, and a payment to it then waited only the short delay. The contract does what [RESCUE](./v2/RESCUE.md) says, since a haven is a trusted address and naming one takes the longest delay of all. The test's own model had forgotten the haven. The case is kept in `contracts/tests/tests/proptest-regressions` and runs first every time.

## Differential Authorization Replay

An upgrade of an account's code is safe only if nobody gains a right by it. `tools/dar` puts the same 21,336 requests to the old and to the new wasm and lists every answer that changed from no to yes. They combine 8 states of the account with every kind of signature, good and bad, and with every kind of call. The old code allows 801 of them. `scripts/release-dossier.sh` writes the result into `releases/`, and CI checks that it comes out the same, byte for byte.

| Release in the drill | Refusals that became permissions |
|---|---|
| 2.1.0, a harmless change | 0 |
| 2.2.0, which drops the instant budget on purpose | 98 |

It finds changes only within the requests it asks. It doesn't prove that two versions are equal.

## Not done

- NIST ACVP vectors. The ML-DSA vectors are ours; three independent implementations agree on them.
- A local-network integration run. Integration is tested on testnet instead.
- The app with a physical passkey, or in Firefox and Safari. The passkey tests use Chrome's virtual authenticators, told to stay silent, to lack PRF, or to act as a phone. On the one Windows 11 PC where a real one was tried, Windows never answered the request. The app had no time limit then; it has one now. The wallet connection with a hardware wallet or the wallet's mobile app. CI leaves out the app's testnet tests, because Friendbot limits how often they can run.
- Finishing a guardian recovery in the app. Accounts made there wait 3 days, so the browser test ends with the veto. `npm run demo` finishes one with a short delay.
- An external audit.
