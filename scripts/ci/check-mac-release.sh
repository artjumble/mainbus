#!/bin/sh
# CI: checks the signature and notarization of the signed app, the dmg and the zip in dist/, then runs the installed
# mainbus command through the signed binary.
set -eu

cd -- "$(dirname -- "$0")/../.."
tmp="${RUNNER_TEMP:-${TMPDIR:-/tmp}}"
app=dist/mac-arm64/Mainbus.app
dmg=$(ls dist/*.dmg | head -n 1)
zip=$(ls dist/*.zip | head -n 1)

codesign --verify --deep --strict --verbose=2 "$app"
codesign -dvv "$app" 2> "$tmp/codesign.txt"
cat "$tmp/codesign.txt"
grep -q 'Authority=Developer ID Application:' "$tmp/codesign.txt"
grep -Eq 'flags=0x[0-9a-f]+\(.*runtime.*\)' "$tmp/codesign.txt"

codesign -d --entitlements - --xml "$app" > "$tmp/entitlements.xml" 2>/dev/null
grep -q 'com.apple.security.cs.allow-jit' "$tmp/entitlements.xml"
grep -q 'com.apple.security.device.audio-input' "$tmp/entitlements.xml"
if grep -q 'allow-unsigned-executable-memory' "$tmp/entitlements.xml"; then
  echo "The app must not have allow-unsigned-executable-memory."
  exit 1
fi
plutil -extract NSMicrophoneUsageDescription raw "$app/Contents/Info.plist"

spctl -a -vv -t exec "$app" 2>&1 | tee "$tmp/spctl-app.txt"
grep -q 'source=Notarized Developer ID' "$tmp/spctl-app.txt"
xcrun stapler validate "$app"
xcrun stapler validate "$dmg"
spctl -a -vv -t open --context context:primary-signature "$dmg" 2>&1 | tee "$tmp/spctl-dmg.txt"
grep -q 'source=Notarized Developer ID' "$tmp/spctl-dmg.txt"

# The zip's app is the one users get from the zip: it must carry the stapled ticket too.
rm -rf "$tmp/zipcheck"
mkdir -p "$tmp/zipcheck"
ditto -x -k "$zip" "$tmp/zipcheck"
xcrun stapler validate "$tmp/zipcheck/Mainbus.app"

# Runs the signed binary as Node (ELECTRON_RUN_AS_NODE) under the hardened runtime.
sh scripts/ci/check-stable-mac.sh
