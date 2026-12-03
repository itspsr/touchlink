#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
if xcrun --find safari-web-extension-packager >/dev/null 2>&1; then
  packager=safari-web-extension-packager
else
  packager=safari-web-extension-converter
fi
mkdir -p dist
flags="$(xcrun "$packager" --help 2>&1 || true)"
platform=--macos-only
if [[ "$flags" == *--mac-only* && "$flags" != *--macos-only* ]]; then platform=--mac-only; fi
xcrun "$packager" "$PWD/extension" --project-location "$PWD/dist" \
  --app-name 'TouchLink Companion' --bundle-identifier io.github.itspsr.touchlink.companion \
  "$platform" --copy-resources --no-prompt
