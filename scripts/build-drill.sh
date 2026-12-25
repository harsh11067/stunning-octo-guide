#!/usr/bin/env bash
# Builds the two extra versions of the v2 account that the Release Guard tests
# and the replay report compare with the real one:
#   quanta_account_v2_1     honest: only its version string differs
#   quanta_account_v2_evil  drops the check of the instant budget
set -euo pipefail
cd "$(dirname "$0")/.."
out=target/wasm/drill
mkdir -p "$out"
build() {
  stellar contract build --package quanta-account-v2 --features "$1" --out-dir "target/drill-$1" >/dev/null 2>&1 ||
    { echo "The $1 build failed." >&2; exit 1; }
  cp "target/drill-$1/quanta_account_v2.wasm" "$out/$2.wasm"
}
build release-2-1 quanta_account_v2_1
build drill-evil quanta_account_v2_evil
sha256sum target/wasm/quanta_account_v2.wasm "$out"/*.wasm
