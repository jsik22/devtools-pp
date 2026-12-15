#!/usr/bin/env bash
# DevTools++ release packager.
#
# Produces one zip from extension/ with manifest.json at the zip root:
#
#   devtools-pp-v<ver>.zip
#
# The same file serves both uses: upload it to the Chrome Web Store as is,
# or unzip it into a folder and "Load unpacked" from chrome://extensions.
# (Up to 0.19 there were two zips because the GitHub one bundled a local proxy.
# The proxy is gone: Intercept now runs on chrome.debugger.)
#
# The zip is a gitignored build artifact. Usage: ./build.sh

set -euo pipefail
cd "$(dirname "$0")"

SRC="extension"
VER="$(grep '"version"' "$SRC/manifest.json" | head -1 | sed 's/[^0-9.]*//g')"
if [ -z "$VER" ]; then
  echo "[ERROR] could not read version from $SRC/manifest.json" >&2
  exit 1
fi

ZIP="devtools-pp-v${VER}.zip"

echo "==> Building $ZIP"
rm -f "$ZIP"
( cd "$SRC" && zip -rq "../$ZIP" . -x '.DS_Store' '*/.DS_Store' )

echo "$ZIP   ($(unzip -l "$ZIP" | tail -1 | awk '{print $2}') files)"
if unzip -Z1 "$ZIP" | grep -x 'manifest.json' >/dev/null; then
  echo "OK: manifest.json at root"
else
  echo "FAIL: manifest.json not at root" >&2
  exit 1
fi
