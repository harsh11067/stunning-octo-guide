#!/usr/bin/env bash
# Downloads the wallet from the Chrome Web Store and unpacks it, so that
# app/e2e/wallet.spec.ts can run the app against the real extension.
#   scripts/get-wallet-extension.sh [folder]      default: target/wallet-extension
set -euo pipefail
cd "$(dirname "$0")/.."
out=${1:-target/wallet-extension}
id=bcacfldlkkdogcmkkibnjlakofdplcbk # Varial Wallet, formerly Freighter, by the Stellar Development Foundation
[ ! -e "$out" ] || { echo "$out already exists. Remove it to download again." >&2; exit 1; }
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
curl -fsSL --max-time 120 -o "$tmp/wallet.crx" \
  "https://clients2.google.com/service/update2/crx?response=redirect&prodversion=140.0.0.0&acceptformat=crx3&x=id%3D$id%26uc"
# A .crx is a zip behind a signed header, which Python's zip reader skips.
python3 -I -c 'import sys, zipfile; zipfile.ZipFile(sys.argv[1]).extractall(sys.argv[2])' "$tmp/wallet.crx" "$tmp/wallet"
mkdir -p "$(dirname "$out")"
mv "$tmp/wallet" "$out"
node -e 'const m = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8")); console.log(`${m.name} ${m.version} is in ${process.argv[2]}`)' "$out/manifest.json" "$out"
