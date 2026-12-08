#!/bin/bash
set -euo pipefail

REPO_RAW="https://raw.githubusercontent.com/v88218429-netizen/zzzz/mainggg"
SCRIPT_ID="15tH3jwOa5hKJFahIyPX5AIXO7KRf1O4jusfDfPIdX6KeH_GqMUC71hNT"
WORK_ROOT="$HOME/.wb-os-k2-deploy"
BACKUPS="$HOME/.wb-os-backups"
mkdir -p "$WORK_ROOT" "$BACKUPS"
WORK="$(mktemp -d "$WORK_ROOT/manual.XXXXXX")"
PROJECT_DIR="$WORK/project"
mkdir -p "$PROJECT_DIR"
printf '{"scriptId":"%s","rootDir":"."}\n' "$SCRIPT_ID" > "$PROJECT_DIR/.clasp.json"

if command -v clasp >/dev/null 2>&1; then
  run_clasp() { clasp "$@"; }
elif command -v npx >/dev/null 2>&1; then
  run_clasp() { npx --yes @google/clasp "$@"; }
else
  echo "Node/npm не найден."
  exit 2
fi

if [ ! -f "$HOME/.clasprc.json" ]; then
  run_clasp login
fi

curl -fsSL "$REPO_RAW/wb_os/apps_script/K2_EVOLUTION_ENGINE.gs" -o "$WORK/K2_EVOLUTION_ENGINE.gs"
curl -fsSL "$REPO_RAW/wb_os/apps_script/WB_PUBLIC_PRICE_V4.gs" -o "$WORK/WB_PUBLIC_PRICE_V4.gs"
curl -fsSL "$REPO_RAW/wb_os/tools/patch_live_master.py" -o "$WORK/patch_live_master.py"

cd "$PROJECT_DIR"
run_clasp pull

SOURCE_ROOT="$(PROJECT_DIR="$PROJECT_DIR" python3 - <<'PY'
import json, os, pathlib
p=pathlib.Path(os.environ["PROJECT_DIR"])
cfg=json.loads((p/".clasp.json").read_text(encoding="utf-8"))
root=str(cfg.get("rootDir") or "").strip()
print(str((p/root).resolve() if root else p.resolve()))
PY
)"
test -d "$SOURCE_ROOT"

TS="$(date +%Y%m%d-%H%M%S)"
BACKUP="$BACKUPS/k2-live-$TS"
mkdir -p "$BACKUP"
rsync -a "$PROJECT_DIR/" "$BACKUP/"
echo "Backup created: $BACKUP"

copy_apps_script() {
  local source="$1"
  local filename
  filename="$(basename "$source" .gs).js"
  cp "$source" "$SOURCE_ROOT/$filename"
}
copy_apps_script "$WORK/K2_EVOLUTION_ENGINE.gs"
copy_apps_script "$WORK/WB_PUBLIC_PRICE_V4.gs"
python3 "$WORK/patch_live_master.py" "$SOURCE_ROOT"

COUNT=0
while IFS= read -r -d '' f; do
  TMP="$(mktemp -t wb-os-js.XXXXXX)"
  cp "$f" "$TMP"
  node --check "$TMP"
  rm -f "$TMP"
  COUNT=$((COUNT+1))
done < <(find "$SOURCE_ROOT" -type f \( -name '*.gs' -o -name '*.js' \) -print0)
test "$COUNT" -gt 0
echo "Syntax OK: $COUNT Apps Script files"

run_clasp push -f

VERIFY_DIR="$(mktemp -d "${TMPDIR:-/tmp}/wb-os-live-verify.XXXXXX")"
trap 'rm -rf "$VERIFY_DIR"' EXIT
cp "$PROJECT_DIR/.clasp.json" "$VERIFY_DIR/.clasp.json"
cd "$VERIFY_DIR"
run_clasp pull
grep -Rqs "K2 Evolution Engine v0.1.20" "$VERIFY_DIR"
grep -Rqs "function getK2CredentialsWithFallback_()" "$VERIFY_DIR"
grep -Rqs "function runFinalAutomationCycle_" "$VERIFY_DIR"
grep -Rqs "MASTER_STATUS_RUN_AWARE_V1" "$VERIFY_DIR"
echo "✅ Live Apps Script verified: K2 v0.1.20 and patched master."
echo "K2 refresh remains scheduled through the existing finalAutomationTick master cycle."
