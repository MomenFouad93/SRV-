#!/bin/sh
# Publishes SRV+ Next to the next/ folder of gh-pages (https://momenfouad93.github.io/SRV-/next/). Never touches the original demo.
set -e
cd "$(dirname "$0")/.."
node tools/build-demo.js
git fetch -q origin gh-pages
W=$(mktemp -d)
git worktree add -q --detach "$W" FETCH_HEAD
trap 'git worktree remove --force "$W"' EXIT
rm -rf "$W/next"; mkdir "$W/next"; cp -r dist/. "$W/next"
git -C "$W" add -A
if git -C "$W" diff --cached --quiet; then echo "Nothing new to publish."; exit 0; fi
git -C "$W" commit -qm "${1:-Demo update}"
git -C "$W" push -q origin HEAD:gh-pages
echo "Published."
