#!/usr/bin/env bash
# CLI demo recording (30-45 s): precondition/execute/mark loop, closing on the JSON diff.
#
# Run this on the owner's Linux laptop from the repo root:
#   bash examples/demo-project/record-demo-cli.sh
# The script prepares a throwaway copy of this demo project under records/demo-cli/project
# (cases + config only, no runs, committed as a one-commit git repo so `git diff` at the end
# shows exactly what the tool wrote), then plays the loop. Capture it with asciinema:
#   asciinema rec --overwrite docs/images/demo-cli.cast \
#     --command "bash examples/demo-project/record-demo-cli.sh"
# (use a wide terminal - about 110x32 - so the loop reads well in the cast)
# Render the cast to the GIF the README embeds (agg: https://github.com/asciinema/agg):
#   agg docs/images/demo-cli.cast docs/images/demo-cli.gif
# This script already tries that render (and a poster frame via ffmpeg) at the end when the
# tools are present; a .cast without the GIF is still a usable take.
#
# Prerequisites on the laptop: node >= 22, git, asciinema, and `casemanager` on PATH
# (from the repo root: npm run build && npm install -g .). The script refuses to start
# without them rather than recording a failure.
#
# Storyboard (what the viewer sees):
#   1. create a one-case run with a run-level precondition
#   2. execute the gated command step - refused, preconditions are unchecked
#   3. check the run-level and both case preconditions
#   4. execute the command step, marking it passed (output: precondition demo ran)
#   5. mark the manual step passed, finish the run, show the summary
#   6. git diff --stat on the demo repo - the run JSON is the diff
set -euo pipefail

for tool in casemanager asciinema git node; do
  command -v "$tool" >/dev/null 2>&1 || { echo "missing prerequisite: $tool (see header of this script)" >&2; exit 1; }
done

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
WORK="$REPO_ROOT/records/demo-cli/project"
CASE_ID="demo-command-step-gated-by-preconditions"
CAST="$REPO_ROOT/docs/images/demo-cli.cast"
GIF="$REPO_ROOT/docs/images/demo-cli.gif"
POSTER="$REPO_ROOT/docs/images/demo-cli-poster.png"

rm -rf "$WORK"
mkdir -p "$WORK"
cp -R "$REPO_ROOT/examples/demo-project/.casemanager" "$WORK/.casemanager"
rm -f "$WORK"/.casemanager/runs/*.json
cd "$WORK"
git init -q
git config user.email "demo@casemanager.example"
git config user.name "CaseManager demo"
git add .casemanager
git commit -qm "demo start: cases only, no runs"

step() {
  printf '\n$ %s\n' "$*"
  sleep 1
  "$@"
  sleep 1
}

CREATE_CMD=(casemanager run create --title "CLI demo" --case "$CASE_ID" --precondition "Demo environment is ready")
printf '\n$ casemanager run create --title "CLI demo" --case %s --precondition "Demo environment is ready"\n' "$CASE_ID"
sleep 1
CREATE_OUT="$("${CREATE_CMD[@]}")"
echo "$CREATE_OUT"
RUN_ID="$(printf '%s' "$CREATE_OUT" | awk '{print $3}')"
sleep 1

# The gated step refuses while any precondition is unchecked - that refusal is the point.
printf '\n$ casemanager execute %s %s s2 --yes\n' "$RUN_ID" "$CASE_ID"
sleep 1
casemanager execute "$RUN_ID" "$CASE_ID" s2 --yes || true
sleep 2

step casemanager check-precondition "$RUN_ID" p1 --executor demo
step casemanager check-precondition "$RUN_ID" server --case "$CASE_ID" --executor demo
step casemanager check-precondition "$RUN_ID" p2 --case "$CASE_ID" --executor demo
step casemanager execute "$RUN_ID" "$CASE_ID" s2 --yes --mark passed --executor demo
step casemanager mark "$RUN_ID" "$CASE_ID" s1 --status passed --executor demo --note "Folder visible."
step casemanager run finish "$RUN_ID"
step casemanager run show "$RUN_ID"

printf '\n$ git diff --stat\n'
sleep 1
git add -N ".casemanager/runs/$RUN_ID.json"
git diff --stat
sleep 2

# Optional renders for the README embed; the .cast is the source asset either way.
if [[ -f "$CAST" ]] && command -v agg >/dev/null 2>&1; then
  agg "$CAST" "$GIF" && echo "rendered $GIF"
fi
if [[ -f "$GIF" ]] && command -v ffmpeg >/dev/null 2>&1; then
  ffmpeg -y -v error -i "$GIF" -frames:v 1 "$POSTER" && echo "rendered $POSTER"
fi
echo "demo-cli drive finished: run $RUN_ID in $WORK"
