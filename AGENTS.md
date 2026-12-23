# Working in this repository

## Run

```bash
npm ci
npm run verify        # read-only: checks deployments.json and proof.json against testnet
npm run demo          # about 2 minutes, writes proof.json, needs no secrets
npm run quanta -- --help
```

Node ≥ 22.13. For contract work, `npm run setup` once, then have `~/.cargo/bin` and `~/.local/bin` in `PATH`.

## Check a change

```bash
cargo fmt --all --check && cargo clippy --all-targets -- -D warnings
npm run contracts:build && npm run contracts:test   # some tests load the compiled wasm
npm run typecheck && npm test
npm run docs:render                                 # after proof.json changes
```

## Know before editing

- `contracts:build` regenerates `packages/sdk/src/specs.generated.ts`. Don't edit that file.
- The table in `architecture.md` §2.5 is parsed by `contracts/tests/tests/suite/matrix.rs`. Changing it changes what the tests demand.
- `scripts/gen-vectors.ts` writes `vectors/interop.json`, which the Rust suite checks. Regenerate it after changing any signed message or encoding.
- Simulate again after signing. The first simulation doesn't run `__check_auth`.
- Build contracts with `stellar contract build`. The SDK refuses a plain `cargo build` for wasm.
- Testnet is reset now and then. Then: `npm run deploy:testnet && npm run demo && npm run docs:render`.
