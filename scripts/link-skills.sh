#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
SRC="vendor/ui-ux-pro-max/.claude/skills"
DEST=".claude/skills"
SKILLS=(ui-ux-pro-max brand design-system)
if [[ ! -d "$SRC" ]]; then
  echo "  note: UI UX Pro Max is not installed (vendor/ui-ux-pro-max); its skills are skipped."
  exit 0
fi
mkdir -p "$DEST"
for s in "${SKILLS[@]}"; do
  [[ -d "$SRC/$s" ]] || continue
  rm -rf "${DEST:?}/$s"
  cp -RL "$SRC/$s" "$DEST/$s"
  echo "  skill: $s"
done
