# Contributing

Thank you for looking at the code. Bug reports, failing tests and attacks are as welcome as patches. Weaknesses go to [SECURITY.md](./SECURITY.md) and not into a public issue.

## Set up

```bash
npm ci
npm run setup                      # once, for contract work: Rust 1.93.0 and Stellar CLI 30.1.0
export PATH="$HOME/.cargo/bin:$HOME/.local/bin:$PATH"
npm run contracts:build
```

## Before you open a pull request

```bash
cargo fmt --all --check && cargo clippy --all-targets -- -D warnings
npm run contracts:test
npm run typecheck && npm test
npm run app:test -- story pages passkey scene
```

CI runs the same, and a minute of fuzzing. [AGENTS.md](./AGENTS.md) lists what else changes when you touch something: generated files, test vectors, release dossiers.

## What we look for

- **A refusal is a feature, so it needs a test.** For a new rule, add a test that fails without it. We check the suite with mutation testing.
- **Tests sign for real.** No mocked authorization in the contract tests.
- **Say what a thing can't do.** If a change has a limit, it belongs in [LIMITS.md](./docs/LIMITS.md).
- **Claims need proof.** A number in the docs comes from a script or has a transaction.
- Plain English, short sentences. Comments say why, not what.

By contributing you agree that your work is under the [Apache-2.0](./LICENSE) license, and that you follow the [code of conduct](./CODE_OF_CONDUCT.md).
