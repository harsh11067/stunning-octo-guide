#!/usr/bin/env bash
# Builds a broken version of the v2 account: it drops the check of the instant
# budget. The Release Guard tests and the replay report need one to catch.
set -euo pipefail
cd "$(dirname "$0")/.."
out=target/wasm/drill
mkdir -p "$out"
stellar contract build --package quanta-account-v2 --features drill-evil --out-dir target/drill-evil >/dev/null 2>&1 ||
  { echo "The drill build failed." >&2; exit 1; }
cp target/drill-evil/quanta_account_v2.wasm "$out/quanta_account_v2_evil.wasm"
sha256sum target/wasm/quanta_account_v2.wasm contracts/tests/fixtures/quanta_account_2_0_0.wasm "$out"/*.wasm
