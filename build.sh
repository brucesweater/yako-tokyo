#!/bin/sh
# ./build.sh [outdir]      → <outdir>/index.html, one self-contained page (default: dist, minified)
# MIN=0 ./build.sh out     → readable build (used by smoke.sh)
cd "$(dirname "$0")" || exit 1
OUT=${1:-dist}
mkdir -p "$OUT"
FLAGS="--minify"
[ "$MIN" = "0" ] && FLAGS=""
./node_modules/.bin/esbuild src/main.js --bundle --format=iife --target=es2020 $FLAGS --outfile="$OUT/game.js" --log-level=warning || exit 1
node tools/inline.mjs "$OUT"
