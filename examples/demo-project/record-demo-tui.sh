#!/usr/bin/env bash
# TUI demo recording (30-45 s): open the run, Space-tick preconditions, r/y the command
# step, p-mark the steps - all inside the terminal UI.
#
# Run this on the owner's Linux laptop from the repo root:
#   bash examples/demo-project/record-demo-tui.sh            # scripted keys (tmux)
#   bash examples/demo-project/record-demo-tui.sh --manual   # fallback: you press the keys
# Scripted mode starts the TUI in a tmux session, records an asciinema attach to it, and
# sends the storyboard keys with tmux send-keys. Prove it end to end on the laptop with a
# rehearsal take first: the cast must play and the run in records/demo-tui/project must end
# completed (check with: casemanager --project records/demo-tui/project run show <run-id>).
# Manual mode is the agreed fallback if scripted driving misbehaves: it prints the same key
# list, then records `casemanager tui` directly while you press the keys from this header.
# Both modes launch with `--theme colourblind-safe`: its explicit light-on-dark colours stay
# readable in the cast on any terminal (the default dark theme inherits the terminal's
# default foreground, which is black-on-dark on some terminals, e.g. Bazzite).
#
# Outputs (same names as the CLI demo): docs/images/demo-tui.cast, rendered .gif, poster.
# Capture command in manual mode is built into the script; scripted mode records itself.
#
# Prerequisites on the laptop: node >= 22, git, asciinema, tmux (scripted mode), agg and
# ffmpeg (optional renders), and `casemanager` on PATH
# (from the repo root: npm run build && npm install -g .).
#
# Storyboard (keys, in order - cursor starts on the first unchecked item at each screen):
#   runs list   Enter          open the only run (the script creates it before recording)
#   run cases   Space          tick the run-level precondition "Demo environment is ready"
#               Down, Enter    open the one case ("Demo: command step gated by preconditions")
#   case detail Space          tick "Demo server is reachable"
#               Down           next precondition
#               Space          tick "Test account is signed in"
#               Down           step s1 (manual)
#               p              pass s1
#               Down           step s2 (the gated command step)
#               r              run it - confirmation screen
#               y              confirm: output "precondition demo ran"
#               Enter          back to the case
#               p              pass s2 (run is now complete)
#               Escape         back to the case list, run shows completed
#               q              quit the TUI
set -euo pipefail

MANUAL=0
[[ "${1:-}" == "--manual" ]] && MANUAL=1

for tool in casemanager asciinema git node; do
  command -v "$tool" >/dev/null 2>&1 || { echo "missing prerequisite: $tool (see header of this script)" >&2; exit 1; }
done
if [[ "$MANUAL" -eq 0 ]]; then
  command -v tmux >/dev/null 2>&1 || { echo "missing prerequisite: tmux (or use --manual)" >&2; exit 1; }
fi

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
WORK="$REPO_ROOT/records/demo-tui/project"
CASE_ID="demo-command-step-gated-by-preconditions"
CAST="$REPO_ROOT/docs/images/demo-tui.cast"
GIF="$REPO_ROOT/docs/images/demo-tui.gif"
POSTER="$REPO_ROOT/docs/images/demo-tui-poster.png"
SESSION="casemanager-demo"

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

# The one run the TUI opens; created before recording so the take starts at the runs list.
CREATE_OUT="$(casemanager run create --title "TUI demo" --case "$CASE_ID" --precondition "Demo environment is ready")"
RUN_ID="$(printf '%s' "$CREATE_OUT" | awk '{print $3}')"
git add -A
git commit -qm "demo run $RUN_ID created"

render() {
  if [[ -f "$CAST" ]] && command -v agg >/dev/null 2>&1; then
    agg "$CAST" "$GIF" && echo "rendered $GIF"
  fi
  if [[ -f "$GIF" ]] && command -v ffmpeg >/dev/null 2>&1; then
    ffmpeg -y -v error -i "$GIF" -frames:v 1 "$POSTER" && echo "rendered $POSTER"
  fi
}

if [[ "$MANUAL" -eq 1 ]]; then
  echo "Manual take: press the storyboard keys from the header of this script."
  echo "Recording $CAST - quit the TUI with q when the run shows completed."
  asciinema rec --overwrite "$CAST" --command "casemanager tui --theme colourblind-safe"
  render
  echo "demo-tui manual drive finished: run $RUN_ID in $WORK"
  exit 0
fi

tmux kill-session -t "$SESSION" 2>/dev/null || true
tmux new-session -d -s "$SESSION" -x 110 -y 32 -c "$WORK" "casemanager tui --theme colourblind-safe"
sleep 2

asciinema rec --overwrite "$CAST" --command "tmux attach -t $SESSION" &
REC_PID=$!
sleep 3

keys() {
  local key="$1" wait="${2:-1}"
  tmux send-keys -t "$SESSION" "$key"
  sleep "$wait"
}

keys Enter 2      # open the only run; cursor lands on the run-level precondition
keys Space 1      # tick "Demo environment is ready"
keys Down 1
keys Enter 2      # open the case; cursor lands on its first precondition
keys Space 1      # tick "Demo server is reachable"
keys Down 1
keys Space 1      # tick "Test account is signed in"
keys Down 1       # step s1
keys p 1          # pass s1
keys Down 1       # step s2, the gated command step
keys r 2          # confirmation screen
keys y 3          # run it: output screen shows "precondition demo ran"
keys Enter 1      # back to the case
keys p 1          # pass s2 - the run completes
keys Escape 2     # back to the case list
keys q 2          # quit; the tmux session ends and the recording finishes

wait "$REC_PID"
tmux kill-session -t "$SESSION" 2>/dev/null || true
render
echo "demo-tui drive finished: run $RUN_ID in $WORK"
