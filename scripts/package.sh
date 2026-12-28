#!/usr/bin/env bash
# Assembles the installable plugin folder in out/ (run `pnpm build` first).
set -euo pipefail
cd "$(dirname "$0")/.."

target=out/decky-hdr-manager
rm -rf out
mkdir -p "$target/dist"
cp dist/index.js "$target/dist/"
cp main.py plugin.json package.json README.md LICENSE "$target/"

if command -v zip >/dev/null; then
  (cd out && zip -qr decky-hdr-manager.zip decky-hdr-manager)
  echo "out/decky-hdr-manager.zip"
fi
