#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
case "${1:-}" in
  --native) set -- ;;
  "") set -- --arch arm64 --arch x86_64 ;;
  *) printf 'Usage: %s [--native]\n' "$0" >&2; exit 2 ;;
esac
swift build -c release "$@"
bin="$(swift build -c release "$@" --show-bin-path)"
app="$PWD/dist/TouchLink.app"
iconset="$(mktemp -d)/TouchLink.iconset"
trap 'rm -rf -- "$(dirname "$iconset")"' EXIT
mkdir -p "$app/Contents/MacOS" "$app/Contents/Resources" "$iconset"
for size in 16 32 128 256 512; do
  sips -z "$size" "$size" docs/logo.png --out "$iconset/icon_${size}x${size}.png" >/dev/null
  double=$((size * 2))
  sips -z "$double" "$double" docs/logo.png --out "$iconset/icon_${size}x${size}@2x.png" >/dev/null
done
iconutil -c icns "$iconset" -o "$app/Contents/Resources/TouchLink.icns"
install -m 755 "$bin/TouchLink" "$app/Contents/MacOS/TouchLink"
install -m 644 scripts/Info.plist "$app/Contents/Info.plist"
codesign --force --sign - "$app"
codesign --verify --strict "$app"
rm -f dist/TouchLink-macOS.zip
ditto -c -k --keepParent "$app" dist/TouchLink-macOS.zip
