# Working in this repository

## Run

```bash
npm ci
npm run verify        # read-only: checks deployments.json and proof.json against testnet
npm run demo          # about 2 minutes, writes proof.json, needs no secrets
npm run quanta -- --help
npm run demo:v2       # about 8 minutes, writes the v2 part of proof.json
npm run drill:sentinel  # about a minute, the watchtower against a real theft on testnet
npm run drill:backup    # about 80 seconds, a tower that knows nothing saves a sleeping account
npm run lab           # about 4 minutes, twelve thefts, writes `lab` in proof.json
npm run app           # web app on http://localhost:5173
```

Node ≥ 22.13. For contract work, `npm run setup` once, then have `~/.cargo/bin` and `~/.local/bin` in `PATH`.

## Check a change

```bash
cargo fmt --all --check && cargo clippy --all-targets -- -D warnings
npm run contracts:build && npm run contracts:test   # some tests load the compiled wasm
npm run typecheck && npm test
npm run docs:render                                 # after proof.json changes
npm run app:test -- story pages passkey wallet scene               # add `chain live rescue lab` for the testnet flows
```

## Know before editing

- `contracts:build` regenerates `packages/sdk/src/specs.generated.ts`. Don't edit that file.
- The table in `docs/ARCHITECTURE.md` §2.5 is parsed by `contracts/tests/tests/suite/matrix.rs`. Changing it changes what the tests demand.
- `scripts/gen-vectors.ts` writes `vectors/interop.json`, which the Rust suite checks. Regenerate it after changing any signed message or encoding.
- `contracts/tests/fixtures/*.wasm` is OpenZeppelin's code, built by `scripts/build-oz-fixture.sh`. `contracts/tests/oz` and `fuzz` are workspaces of their own.
- Simulate again after signing. The first simulation doesn't run `__check_auth`.
- Build contracts with `stellar contract build`. The SDK refuses a plain `cargo build` for wasm.
- `app/public/scene/quanta-scene.js` is a built bundle. Don't edit it. The page drives it through `app/src/scene/scene.ts`.
- `wallet.spec.ts` needs the real extension: `scripts/get-wallet-extension.sh`. Without it, that test is skipped.
- The scene is slow without a GPU, so only `scene.spec.ts` draws it.
- Testnet is reset now and then. Then: `npm run deploy:testnet && npm run deploy:v2 && npm run demo && npm run demo:v2 && npm run docs:render`.
- v2 (`quanta-account-v2`, `quanta-factory-v2`, `release-registry`, `incident-registry`, `lifeboat`) stands beside v1 and shares nothing deployed with it. After changing its account, run `scripts/release-dossier.sh`, because `releases/` holds replays of it.
- `contracts:build` also builds a drill release with `scripts/build-drill.sh`. It is broken on purpose. Never deploy it outside the drill.
- `README.md` holds only one generated table, the numbers. The proof tables and contract IDs are in `docs/PROOF.md`. All come from `docs:render`.
- `.github/workflows/watchtower.yml` acts on testnet by itself every 15 minutes.
- Two-key mode counts signatures, not what a caller claims to be. After changing who may queue or confirm, run `rescue_invariants`.
- `scripts/gen-witness-vectors.ts` writes `vectors/witness.json`, which the contract suite and `tools/qs-verify` check. The verifier computes its flags from the specification. Never copy the contract's code into it.
- `lab.spec.ts` tests the verifier only with `QS_VERIFY=<path of the built qs-verify>`.
- `npm run deploy:v2 -- --code` uploads new account code without replacing the registries.
- A break-glass key signs once. Resend the same call instead of signing again.
- Some refusals happen before a call asks for a signature, so simulation can't record them. Use `authorizeUnrecorded` for those.
