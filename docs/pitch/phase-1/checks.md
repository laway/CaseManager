# Phase 1 checks

One line per check: name, command, exit code, log path, verdict. Logs live in `records/` (not committed).

| Check | Command | Exit | Log | Verdict |
| --- | --- | --- | --- | --- |
| T1 npm pack file list | `npm pack --dry-run --json *> records/t1-npm-pack.log` | 0 | `records/t1-npm-pack.log` | pass - LICENSE, README.md, package.json, dist only |
| T1 package.json metadata fields | `node -e "const p=require('./package.json'); console.log(...keywords/homepage/bugs/repository/author/files/bin/engines...)" *> records/t1-package-json.log` | 0 | `records/t1-package-json.log` | pass - metadata present; `files`/`bin`/`engines` unchanged |
| T1 README absolute links resolve | pwsh `Invoke-WebRequest -Method Head` loop over the 4 raw image URLs and tutorial/verification/LICENSE blob URLs `*> records/t1-links.log` | 0 | `records/t1-links.log` | pass - 7/7 HTTP 200, images `image/png` |
| T1 no relative links left in README | grep `](docs/`, `](tutorial.md)`, `](LICENSE)` in `README.md` | 1 (no matches) | - | pass - no matches |
| T2 build | `npm run build *> records/t2-build.log` | 0 | `records/t2-build.log` | pass |
| T2 completed demo run happy path (clean copy in `records/t2-temp/demo-project`, built tool, run-level + case preconditions checked, both command steps executed, run finished) | pwsh happy-path script `*> records/t2-happy-path.log` | 0 | `records/t2-happy-path.log` | pass - run `2026-12-15t114845-302f2c` completed |
| T2 stored run agrees with `run show` | `node dist/cli/main.js --project examples/demo-project run show 2026-12-15t114845-302f2c --json *> records/t2-run-show.log` | 0 | `records/t2-run-show.log` | pass - status completed, 3 passed / 0 pending, 6/6 terminal steps; both command outputs recorded with exit 0 |
| T3 capture scripts syntax | `bash -n examples/demo-project/record-demo-cli.sh`, `bash -n examples/demo-project/record-demo-tui.sh` | 0 | - | pass |
| T3 CLI script rehearsal (git-bash here, PATH shims for `casemanager`/`asciinema`; real tools on the Linux laptop) | `bash examples/demo-project/record-demo-cli.sh *> records/t3-cli-rehearsal.log` | 0 | `records/t3-cli-rehearsal.log` | pass - refusal shown, preconditions checked, gated command executed + marked, run finished, `git diff --stat` closing shot |
| T3 gated execute refusal (storyboard step 2) | `node dist/cli/main.js --project records/t2-temp/demo-project execute <run> demo-command-step-gated-by-preconditions s2 --yes` | 1 | - | pass - refused, names run-level + both case preconditions |
| T3 recorded assets review (owner captures, commit `2606783`) | `node records/review-casts.mjs *> records/t3-asset-review.log` (cast v3 intervals summed; beats searched in stripped output) | 0 | `records/t3-asset-review.log` | pass with note - CLI: all beats incl. refusal, checks, execute, marks, finish, diff stat. TUI: colourblind-safe throughout, all precondition texts, command output, PASS marks, completed. Durations: CLI 29.6 s cast / 28.7 s gif; TUI 24.1 s cast / 27.1 s gif - TUI under the 30-45 s target, accepted as-is pending owner call at GATE 2 |
| T3 GIF durations and links | `ffprobe -show_entries format=duration` on both GIFs; HEAD on both raw GIF URLs `*> records/t3-gif-links.log` | 0 | `records/t3-gif-links.log` | pass - durations above; both URLs HTTP 200 `image/gif`; poster frames viewed (TUI poster readable in colourblind-safe; tmux status bar visible at the foot of TUI frames) |
