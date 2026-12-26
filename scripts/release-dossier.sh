#!/usr/bin/env bash
# Writes what a reviewer needs to judge version 3 of the v2 account, and the
# broken build of the drill, against the 2.0.0 that runs on testnet:
#   releases/<version>/dar.json        every decision that changed, by replay
#   releases/<version>/interface.diff  what changed in the contract's interface
# Run it after `npm run contracts:build`. The files are deterministic, so
# anyone can run this and compare hashes with the ones in the registry.
set -euo pipefail
cd "$(dirname "$0")/.."
old=contracts/tests/fixtures/quanta_account_2_0_0.wasm
cargo build --profile tool -p dar
dar="${CARGO_TARGET_DIR:-target}/tool/dar"

interface() { stellar contract info interface --wasm "$1" 2>/dev/null; }
dossier() { # version, wasm, exit code expected of dar
  local dir="releases/$1" code=0
  mkdir -p "$dir"
  { diff -u --label 2.0.0 --label "$1" <(interface "$old") <(interface "$2") || [ $? -eq 1 ]; } >"$dir/interface.diff"
  "$dar" "$old" "$2" "$dir/dar.json" >"$dir/dar.txt" || code=$?
  [ "$code" -eq "$3" ] || { echo "$1: the replay ended with $code, not $3" >&2; cat "$dir/dar.txt" >&2; return 1; }
}
dossier 3.0.0 target/wasm/quanta_account_v2.wasm 0 &
honest=$!
dossier 3.1.0-drill target/wasm/drill/quanta_account_v2_evil.wasm 1 &
evil=$!
wait $honest
wait $evil
head -n 2 releases/*/dar.txt
