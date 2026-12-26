#!/usr/bin/env bash
set -eu

if ! command -v rustup >/dev/null 2>&1; then
  curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs \
    | sh -s -- -y --profile minimal --default-toolchain stable \
      --target wasm32-unknown-unknown
fi

. "$HOME/.cargo/env"
rustup target add wasm32-unknown-unknown
pnpm run build
