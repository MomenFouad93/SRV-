#!/bin/sh
# Builds the demo and publishes it to the gh-pages branch. Open copies update by themselves.
set -e
cd "$(dirname "$0")/.."
node tools/build-demo.js
git fetch -q origin gh-pages
W=$(mktemp -d)
git worktree add -q --detach "$W" FETCH_HEAD
trap 'git worktree remove --force "$W"' EXIT
find "$W" -mindepth 1 -maxdepth 1 ! -name .git ! -name next -exec rm -rf {} +
cp -r dist/. "$W"
git -C "$W" add -A
if git -C "$W" diff --cached --quiet; then echo "Nothing new to publish."; exit 0; fi
git -C "$W" commit -qm "${1:-Demo update}"
git -C "$W" push -q origin HEAD:gh-pages
echo "Published."
