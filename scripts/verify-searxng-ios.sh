#!/bin/bash
# Check the device executable and compiled JS bundle, failing with the exact
# missing condition. Apple's lipo expects its input BEFORE -verify_arch.
set -euo pipefail

fail() {
  printf 'FAIL: %s\n' "$*" >&2
  exit 1
}

verify_app() {
  local app=$1 arch marker
  [ -s "$app/PocketPal" ] || fail "Missing device executable: $app/PocketPal"
  xcrun lipo "$app/PocketPal" -verify_arch arm64 || fail 'ARM64 slice missing'
  arch=$(xcrun lipo "$app/PocketPal" -archs) || fail 'Cannot inspect executable architecture'
  [ "$arch" = arm64 ] || fail "Expected only arm64, got $arch"
  echo "OK: device executable architecture = $arch"
  [ -s "$app/main.jsbundle" ] || fail 'Missing or empty main.jsbundle'
  for marker in searxng-base-url searxng-test; do
    LC_ALL=C grep -aqF "$marker" "$app/main.jsbundle" || fail "Compiled bundle lacks $marker"
    echo "OK: compiled bundle contains $marker"
  done
}

[ "$#" -eq 1 ] || fail "Usage: $0 <PocketPal.app|--self-test>"
if [ "$1" = --self-test ]; then
  work=$(mktemp -d)
  trap 'rm -rf "$work"' EXIT
  app="$work/PocketPal.app"
  mkdir -p "$app"
  # Use the actual selected Xcode toolchain to test the same lipo commands
  # used on the final build, independent of the runner host architecture.
  printf 'int pocketpal_verifier_probe(void) { return 0; }\n' > "$work/probe.c"
  xcrun --sdk iphoneos clang -arch arm64 -c "$work/probe.c" -o "$app/PocketPal"
  printf 'searxng-base-url\0searxng-test\0' > "$app/main.jsbundle"
  verify_app "$app"
  printf 'searxng-base-url\0' > "$app/main.jsbundle"
  if (verify_app "$app"); then fail 'Self-test accepted a missing SearXNG marker'; fi
  printf 'searxng-base-url\0searxng-test\0' > "$app/main.jsbundle"
  xcrun --sdk macosx clang -arch x86_64 -c "$work/probe.c" -o "$app/PocketPal"
  if (verify_app "$app"); then fail 'Self-test accepted a non-ARM64 binary'; fi
  echo 'OK: verifier positive and negative self-tests passed'
else
  verify_app "$1"
fi
