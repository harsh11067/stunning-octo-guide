#!/usr/bin/env bash
# One-time developer setup. Installs into $HOME only (no sudo). Safe to re-run.
set -euo pipefail

RUST_VERSION="1.93.0"
STELLAR_CLI_VERSION="30.1.0"
BIN_DIR="$HOME/.local/bin"

say() { printf '\033[36m==>\033[0m %s\n' "$*"; }

command -v cc >/dev/null || { echo "A C compiler is required: sudo apt install build-essential"; exit 1; }
command -v node >/dev/null || { echo "Node >= 22.13 is required: https://nodejs.org"; exit 1; }
node -e 'const [a, b] = process.versions.node.split("."); process.exit(a > 22 || (a == 22 && b >= 13) ? 0 : 1)'  || { echo "Node >= 22.13 is required"; exit 1; }

if ! command -v rustup >/dev/null && [ ! -x "$HOME/.cargo/bin/rustup" ]; then
  say "Installing rustup"
  curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh -s -- -y --profile minimal --default-toolchain none
fi
export PATH="$HOME/.cargo/bin:$BIN_DIR:$PATH"

say "Installing Rust $RUST_VERSION with wasm32v1-none"
rustup toolchain install "$RUST_VERSION" --profile minimal -c rustfmt -c clippy -t wasm32v1-none
rustup default >/dev/null 2>&1 || rustup default "$RUST_VERSION"

if ! stellar --version 2>/dev/null | grep -q "stellar $STELLAR_CLI_VERSION"; then
  case "$(uname -s)-$(uname -m)" in
    Linux-x86_64)  T=x86_64-unknown-linux-gnu ;;
    Linux-aarch64) T=aarch64-unknown-linux-gnu ;;
    Darwin-arm64)  T=aarch64-apple-darwin ;;
    Darwin-x86_64) T=x86_64-apple-darwin ;;
    *) echo "Unsupported platform; install stellar-cli $STELLAR_CLI_VERSION manually"; exit 1 ;;
  esac
  say "Installing Stellar CLI $STELLAR_CLI_VERSION ($T)"
  TMP="$(mktemp -d)"; trap 'rm -rf "$TMP"' EXIT
  curl -fsSL "https://github.com/stellar/stellar-cli/releases/download/v$STELLAR_CLI_VERSION/stellar-cli-$STELLAR_CLI_VERSION-$T.tar.gz" | tar -xz -C "$TMP"
  mkdir -p "$BIN_DIR"
  install -m 755 "$(find "$TMP" -type f -name stellar | head -1)" "$BIN_DIR/stellar"
fi

say "Ready"
rustc "+$RUST_VERSION" --version
stellar --version | head -1
case ":$PATH:" in *":$BIN_DIR:"*) ;; *) echo "Add $BIN_DIR to PATH";; esac
