# Phase 1 progress - Discoverability and demo

## State

Threads: pitch — Phase 1 · msg_01M9WQ6SYEN3BBMZ54PVTPTRD5; pitch — Phase 1 · GATE 1 · msg_01M9WQ6VX4N0MVYXFTH8KQ0NX3
Base commit: 497f9e2
Last unit commit: see git log

## Gates

- [x] GATE 1 — plan approval — 2026-12-15
- [ ] GATE 2 — implementation approval
- [ ] GATE 3 — code review approval
- [ ] Manual test cases confirmation
- [ ] GATE 4 — QA approval
- [ ] GATE 5 — documentation approval
- [ ] Confluence promotion & cleanup

## Tasks

- T1 landing metadata and links — Depends on: none · Guided review: skipped 2026-12-15 — trivial (package.json metadata + README links, no product code) · not shown: docs/pitch/phase-1/checks.md
- T2 completed demo run — Depends on: T1 · Guided review: skipped 2026-12-15 — trivial (tool-generated run JSON + README pointer, no product code) · not shown: docs/pitch/phase-1/checks.md
- T3 two demo recordings, CLI and TUI (owner Linux laptop) — Depends on: T2 · Guided review: skipped 2026-12-15 — trivial (recorded assets + README embeds, no product code) · scripts and storyboards landed earlier; owner recordings reviewed and embedded 2026-12-15 - see Carryover
- T4 landing-page website — Depends on: T3, T1 · Guided review: skipped 2026-12-15 — trivial (static site + Pages workflow + homepage, no product code) · not shown: docs/pitch/phase-1/checks.md

## Carryover

- GATE 1 approved 2026-12-15 (feature plan all-green). `phase-1/plan.md` is frozen as approved - task-set changes from here are amendments recorded in this file, never edits to the plan.
- Pitch decisions (feature plan, `docs/pitch/plan.md`): agent/MCP developers first; organic only, no paid; owner's public posts are Phase 3 (last); success = external projects with a committed `.casemanager/` completed run, not installs/stars alone.
- Demos (T3, owner-approved wording): TWO separate recordings, not one combined take - `demo-cli` (CLI precondition/execute/mark loop closing on the JSON diff) and `demo-tui` (TUI loop), each 30-45 s and usable alone, captured on the owner's Linux laptop (owner runs capture from the committed scripts/storyboards; agent reviews assets). README: TUI demo at top, CLI demo by the quick start. Website embeds both.
- Website (T4): one static page in `site/` (`index.html` + `style.css`, no framework/build/new dependency), published by `.github/workflows/pages.yml` (Pages Actions, only `site/`). The `/docs` Pages source was rejected - it would publish internal `docs/pitch/` plans. No custom domain/analytics in this phase.
- Owner actions still open, none blocking T1 start: GitHub description/topics/social preview; enable Pages Actions source (T4); npm publish for T1 metadata; run T3 captures on the Linux laptop.
- Next: implement T1 (package.json metadata + absolute README links), then T2, T3, T4 in that order. Record each task's guided-review/skip line and review base here as it lands; `Last unit commit:` starts at T1's commit.
- T1 landed 2026-12-15: `package.json` author/keywords/homepage/bugs/repository added (`files`/`bin`/`engines` unchanged); README image links use `raw.githubusercontent.com/laway/CaseManager/main/...` (a `blob/main` URL returns HTML and would not render as an image on npm), tutorial/verification/LICENSE links use `blob/main` URLs - all relative links converted so none break on npm. Checks in `checks.md`: pack list exit 0, 7/7 links HTTP 200. Metadata reaches npm only on the owner's publish; GitHub description/topics/social preview also still owner's.
- Next: T2 (completed demo run from a clean copy of `examples/demo-project`), then T3, T4 in that order.
- T2 landed 2026-12-15: run `2026-12-15t114845-302f2c` "Demo: completed sample run" produced by the built tool in a clean copy at `records/t2-temp/demo-project` (all 3 cases, run-level + case preconditions checked, both gated command steps executed, finished; 3 passed, 6/6 steps), copied into `examples/demo-project/.casemanager/runs/`; README quick-start now points at the demo project and this run. Checks in `checks.md`.
- T2 fact for T3 scripts: `baseCommit` is `git rev-parse --short HEAD` run at the project root (`src/core/manager.ts`, `currentGitSha`), so a temp copy outside any repo picks up whatever ancestor repo git finds (the first T2 attempt under `%TEMP%\opencode` recorded home-dir repo `e7851e1` - discarded). Recording copies must live inside the CaseManager repo (e.g. under `records/`) to record this repo's HEAD.
- History reorganized 2026-12-15 at the owner's request: the 14 pitch commits since `497f9e2` were squashed into one commit and force-pushed (pre-squash tip `83aae87`); SHAs those commits carried were scrubbed from this file. The Bazzite checkout needs `git fetch && git reset --hard origin/main` to match.
- Next: T3 (two demo recordings, CLI and TUI, owner Linux laptop), then T4.
- T3 amendment (2026-12-15): split into prep now + assets later, because capture happens on the owner's Linux laptop. `examples/demo-project/record-demo-cli.sh` and `record-demo-tui.sh` carry the storyboard, prerequisites and capture commands in their headers. CLI script rehearsed here (git-bash, PATH shims for `casemanager`/`asciinema`, real tool): exit 0, refusal -> checks -> execute/mark -> finish -> `git diff --stat` closing shot (`records/t3-cli-rehearsal.log`). TUI keys verified against `src/tui/app.tsx` (Enter open run, Space tick with cursor starting on first unchecked item, detail `p`/`r`, confirm `y`, output Enter back, Escape, `q`); tmux scripted driving itself is unproven until the laptop rehearsal the script header requires - fallback `--manual` records the owner pressing the same keys live.
- Owner action for T3 assets: on the Linux laptop, build + install, run both scripts per their headers (rehearse the TUI one first), and get `docs/images/demo-cli.cast`/`.gif` (+poster) and `demo-tui.*` back into this repo (committed on the laptop checkout or files handed over). Agent then reviews the assets, adds the README embeds (TUI top, CLI by quick start, alt text), and closes T3 with that commit. T4 waits - it embeds both recordings.
- TUI recording theme (2026-12-15, owner request): `record-demo-tui.sh` launches `casemanager tui --theme colourblind-safe` in both scripted and manual modes - its explicit light-on-dark colours stay readable in the cast on terminals whose default foreground is black-on-dark (Bazzite). The demo config itself is unchanged (no `tuiTheme`), so the CLI recording is unaffected.
- T3 recordings reviewed 2026-12-15 (owner captures in commit `2606783`: both `.cast`, `.gif` and poster frames under `docs/images/`): every storyboard beat verified in the stripped cast output - CLI refusal -> precondition checks -> gated execute -> marks -> finish -> `git diff --stat`; TUI colourblind-safe throughout, Space ticks, `r`/`y` command output, `p` marks to completed. README now embeds the TUI GIF at the top and the CLI GIF by the quick start, each with alt text; both raw URLs return HTTP 200. Deviations from the 30-45 s target: CLI 29.6 s cast (28.7 s GIF, at target), TUI 24.1 s cast (27.1 s GIF, under target) - embedded as recorded, owner may call for a slower TUI re-record at GATE 2. TUI frames carry the tmux status bar at the foot.
- Next: T3 closed pending GATE 2 look approval; build T4 (landing-page website embedding both recordings).
- T4 landed 2026-12-15: `site/index.html` + `site/style.css` (one static page, no JavaScript/framework/build step; pitch line, both demo GIFs, install and global MCP snippets, feature list, two screenshots, GitHub/npm/tutorial/demo-run links, Node >= 22 stated) and `.github/workflows/pages.yml` publishing only `site/`; `package.json` homepage is now the Pages URL. All images/demos are absolute `raw.githubusercontent.com` URLs. Checks in `checks.md`: site contract, 8/8 GitHub links HTTP 200, local serve 200s with traversal 404, pack list unchanged, `npm test` 106/106 (step 4: no new unit tests - no `src/` touched, the site has no logic).
- Not verifiable from here: the live Pages URL (needs the owner's push of this commit plus enabling the Pages Actions source in repo settings) and the Pages homepage on npm (needs the next publish; published 0.5.0 still shows the repo URL). GATE 2 look approval for T3 recordings and the T4 page is still the owner's.
- Next: step 6 (happy-flow CaseManager cases + run for GATE 2), then report implementation complete and stop at GATE 2.
