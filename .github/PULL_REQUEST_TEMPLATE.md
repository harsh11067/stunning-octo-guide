## What changes, and why

## How it was checked

- [ ] A test fails without this change
- [ ] `cargo fmt`, `clippy`, `npm run typecheck` and the test suites pass
- [ ] Docs and [LIMITS.md](../docs/LIMITS.md) still say the truth
- [ ] For a change to signed messages or encodings: `scripts/gen-vectors.ts` was run
- [ ] For a change to the v2 account: `scripts/release-dossier.sh` was run
