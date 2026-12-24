#!/usr/bin/env bash
# Rebuilds the OpenZeppelin contracts that suite/oz.rs and scripts/demo.ts load.
set -euo pipefail
cd "$(dirname "$0")/../contracts/tests/oz"
stellar contract build --out-dir ../fixtures
