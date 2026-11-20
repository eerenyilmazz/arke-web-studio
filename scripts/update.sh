#!/usr/bin/env bash
set -euo pipefail

ZIP="${1:-}"
SCRIPT_HOME="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
TARGET="${2:-$SCRIPT_HOME}"
[[ -f "$TARGET/package.json" ]] || { echo "No Arke Web Studio install found at $TARGET"; exit 2; }

version() { node -p "require('$1/package.json').version" 2>/dev/null || echo "?"; }

if [[ -z "$ZIP" || "$ZIP" == "--git" ]]; then
  cd "$TARGET"
  [[ -d .git ]] && git rev-parse --abbrev-ref --symbolic-full-name "@{u}" >/dev/null 2>&1 || {
    echo "This install has no repository to pull from (it was installed from a zip)."
    echo "Usage: bash scripts/update.sh <arke-web-studio-X.Y.Z.zip>"
    exit 2
  }
  [[ -z "$(git status --porcelain --untracked-files=no)" ]] || { echo "Local changes in $TARGET: commit or undo them first (git status)."; exit 2; }
  FROM="$(version .)"
  PREV="$(git rev-parse HEAD)"
  git fetch --quiet
  if [[ "$(git rev-list --count HEAD..@{u})" == "0" ]]; then echo "Arke Web Studio $FROM is up to date."; exit 0; fi
  git pull --ff-only --quiet
  TO="$(version .)"
  echo "Updating Arke Web Studio $FROM -> $TO (undo with: git -C \"$TARGET\" reset --hard ${PREV:0:12})"
  bash scripts/link-skills.sh
  npm ci --no-fund --no-audit
  npm run build >/dev/null
  for t in templates/*/; do [[ -f "$t/package.json" ]] && (cd "$t" && npm ci --no-fund --no-audit); done
  ARKE_E2E=off npm test --silent
  echo
  echo "Done: Arke Web Studio $TO. Restart the panel: arke-panel"
  exit 0
fi

[[ -f "$ZIP" ]] || { echo "Usage: bash scripts/update.sh [<arke-web-studio-X.Y.Z.zip>]"; exit 2; }

TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
unzip -q "$ZIP" -d "$TMP"
NEW="$TMP/arke-web-studio"
[[ -f "$NEW/package.json" ]] && grep -q '"name": "arke-web-studio"' "$NEW/package.json" || { echo "This zip is not an Arke Web Studio release."; exit 2; }

FROM="$(version "$TARGET")"
TO="$(version "$NEW")"
echo "Updating Arke Web Studio $FROM -> $TO in $TARGET"

cd "$TARGET"
if [[ -d .git ]] && [[ -n "$(git status --porcelain)" ]]; then
  git add -A && git commit -qm "Before update to $TO" && echo "  saved current state (undo with: git reset --hard HEAD~1)"
fi

KEEP="$TMP/keep"
mkdir -p "$KEEP/templates"
[[ -f .claude/settings.local.json ]] && cp .claude/settings.local.json "$KEEP/settings.local.json"
for t in templates/*/; do
  name="$(basename "$t")"
  [[ -d "$t/node_modules" ]] && mv "$t/node_modules" "$KEEP/templates/$name-node_modules"
done
find . -mindepth 1 -maxdepth 1 ! -name .git ! -name node_modules ! -name vendor ! -name graphify-out -exec rm -rf {} +
cp -a "$NEW/." .
[[ -f "$KEEP/settings.local.json" ]] && cp "$KEEP/settings.local.json" .claude/settings.local.json
for kept in "$KEEP"/templates/*-node_modules; do
  [[ -d "$kept" ]] || continue
  name="$(basename "$kept" -node_modules)"
  [[ -d "templates/$name" ]] && mv "$kept" "templates/$name/node_modules"
done

bash scripts/link-skills.sh
npm ci --no-fund --no-audit
npm run build >/dev/null
for t in templates/*/; do [[ -f "$t/package.json" ]] && (cd "$t" && npm ci --no-fund --no-audit); done
ARKE_E2E=off npm test --silent

if [[ -d .git ]]; then git add -A && git commit -qm "Update to $TO" && echo "  committed: Update to $TO"; fi
echo
echo "Done: Arke Web Studio $TO. Start the panel: arke-panel (or npm run panel)"
