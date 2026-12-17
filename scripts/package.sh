#!/bin/sh
# Builds dist/HushTab-<version>.zip for the Opera, Chrome and Edge stores.
set -e
cd "$(dirname "$0")/.."
VERSION=$(node -p "require('./manifest.json').version")
OUT="dist/HushTab-$VERSION.zip"
mkdir -p dist
rm -f "$OUT"
zip -qr -X "$OUT" manifest.json icons src -x '*.DS_Store'
echo "$OUT"
