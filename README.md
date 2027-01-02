# CaseManager

**Test cases and test runs as plain JSON files in your repo - browse, execute and mark them from a terminal TUI, a CLI, or an AI agent over MCP.**

![Node >= 22](https://img.shields.io/badge/Node-%3E%3D22-339933) ![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg) [![laway/CaseManager MCP server](https://glama.ai/mcp/servers/laway/CaseManager/badges/score.svg)](https://glama.ai/mcp/servers/laway/CaseManager) [![CaseManager — listed on Serverdex](https://serverdex.io/brand/badge.svg)](https://serverdex.io/server/io-github-laway-casemanager?utm_source=badge) [![Listed on mcpservers.org](https://mcpservers.org/badge.svg)](https://mcpservers.org/servers/laway/casemanager) [![CaseManager MCP on mcprush](https://mcprush.com/badge/casemanager-mcp/score.svg)](https://mcprush.com/to/casemanager-mcp?ref=badge)

![TUI demo: ticking run and case preconditions with Space, running the gated command step with r/y, and marking steps passed with p until the run completes](https://raw.githubusercontent.com/laway/CaseManager/main/docs/images/demo-tui.gif)

![CaseManager TUI - test runs list](https://raw.githubusercontent.com/laway/CaseManager/main/docs/images/tui-runs.png)

![CaseManager web UI - test runs list with status, progress and issue counts](https://raw.githubusercontent.com/laway/CaseManager/main/docs/images/web-runs.png)

## The idea

Test documentation usually lives somewhere else: a wiki nobody updates, a spreadsheet, or a test-management tool with its own login and database. Meanwhile the code it describes changes every day.

CaseManager keeps the whole test record inside the project, as committable JSON next to the code:

- a **test case** is a short list of manual steps, each with an expected result and an optional shell command, plus an optional precondition checklist that is ticked off per run;
- a **test run** snapshots a set of cases and records, step by step, what was executed, what output came back, and whether it passed, failed, was blocked, skipped, or reset;
- because runs snapshot the cases at creation time, editing a case later never rewrites what a past run actually tested. The git history of the JSON files *is* the test evidence history.

The same core powers four front-ends - a full-screen TUI, a web UI, a scriptable CLI, and an MCP server - so a human, a script in CI, and an AI agent all operate on exactly the same files in exactly the same way. No server, no account, no database to host (the web UI is served by the tool itself, on your machine only by default).

## Features

- **Committable storage** - everything lives in one folder in your repo:

  ```text
  .casemanager/
    config.json          project settings (command timeout, output cap, confirm-before-run, optional TUI theme/wrap/compact)
    cases/<case-id>.json one file per test case (suite and tags are fields)
    runs/<run-id>.json   one file per run: snapshots, precondition checks + every execution record
  ```

- **Manual steps with optional commands** - a step is read and judged by a person or agent; if it also carries a command, the command runs only after explicit confirmation and its captured output (truncated, with exit code and duration) is stored as evidence. Commands never auto-mark a step pass or fail.
- **Inline markup in case text and comments** - case titles, precondition texts, step actions and expected results, case/step notes, and comments/questions/issues render simple inline markup in both the web UI and the TUI: `**bold**`, `*italic*`, `` `code` ``, `==highlight==` or `==color:text==` (`yellow`, `red`, `green`, `blue`, `cyan`, `magenta`), and `[label](https://url)` links (`http`, `https`, `mailto`). Unknown or unmatched markers stay literal; commands, ids and run titles are never parsed. The stored JSON stays plain text.
- **Comments, questions and agent hand-off** - anchor a comment or question to a run, case or step; failed/blocked marks open issues; hand a run to an agent with one key. See [Comments and live agent sessions](#comments-and-live-agent-sessions).
- **Agent skill** - `skills/casemanager/SKILL.md` teaches a Claude Code agent how to operate CaseManager: authoring and running cases, working a live session with `casemanager listen`, answering comments, and the final pass. The npm package ships it: run `casemanager install-skill` and it installs into every AI coding tool it finds on this machine - Claude Code (`~/.claude/skills`), OpenCode (`~/.config/opencode/skills`), Codex CLI (`~/.codex/skills`), Cursor (`~/.cursor/skills`), Gemini CLI (`~/.gemini/skills`) and GitHub Copilot CLI (`~/.copilot/skills`). A tool counts as installed when its config folder exists or its command is on PATH; the others get nothing. `--list` shows what was detected and where files would go; `--harness claude,codex` (or `all`) picks tools explicitly; `--scope project` writes into the project's own folders (`.claude/skills`, `.opencode/skills`, `.agents/skills` for Codex, `.cursor/skills`, `.gemini/skills`, `.github/skills`); `--dir <path>` installs anywhere. Running it again always brings the installed copies up to date: a changed copy is replaced and the old one saved as `SKILL.md.bak`; `--keep` leaves changed copies alone. Paths follow each tool's docs as of December 2026 and may move - `--dir` is the escape hatch.
- **Live agent session** - `casemanager listen <runId>` wakes an agent on each comment, issue or request. See [Comments and live agent sessions](#comments-and-live-agent-sessions).
- **Precondition checklists** - a case carries setup items (`preconditions` in its JSON: a legacy free-text string, plain texts, or `{id, text}` items - all become one ordered list), snapshotted into each run like steps and ticked off per run (`[x]`/`[ ]`, with who/when recorded). A run can also carry its own setup checklist from creation (`run create --precondition ...`, repeatable). Step **commands** refuse to run until the run-level and that case's items are checked; manual marks still work unchecked. Tick items with Space in the TUI, `casemanager check-precondition`, or the MCP `set_precondition_checked` tool:

  ```json
  "preconditions": ["Staging is up", { "id": "acct", "text": "Test account exists" }]
  ```

  ```powershell
  casemanager run create --precondition "Build 42 deployed"
  casemanager execute <runId> login-works s2 --yes
  # refused: unchecked precondition(s): "Build 42 deployed" (run-level); ...
  casemanager check-precondition <runId> acct --case login-works --executor alex
  # check the remaining items the same way, then execute again - it runs
  ```
- **Derived statuses** - step results are stored; case and run statuses derive from them (any failed -> failed, any blocked -> blocked, all terminal with a pass -> passed, ...), so the summary can never disagree with the details. Marks can be reset back to pending.
- **Step-level progress** - the TUI run header and runs list and the CLI `run list`/`run show` show the terminal-step fraction with a text bar next to the case counts (`██████---- 60% - 9/15 steps`), so a case that is 4/5 steps done no longer reads like an untouched one. The bar widens with the terminal; compact layouts keep the fraction without the bar. Completed runs show no step progress - their counts say it all.
- **Run statistics** - `casemanager run stats` and MCP `get_run_statistics`: pass rates, timings, flaky cases, `--since <sha>`. See [Timing and statistics](#timing-and-statistics).
- **Execution timing** - every step, case and run records start, finish and duration. See [Timing and statistics](#timing-and-statistics).
- **Full-screen TUI** - browse test runs and test cases from a top menu (Tab switches), open a run and work down its case list with `p`/`f` pass/fail keys (the cursor advances automatically), run command steps without leaving the terminal, tick precondition checklists with Space, duplicate runs with `d`. It watches the JSON files and reloads live when an agent, another CLI, or an editor changes them: an applied batch shows a one-line toast naming the first change (`marked by <executor>` when the file recorded one, else `changed externally`), the cursor stays on the same run/case/step across insertions, and `l` pauses following (the note, confirm and output screens pause automatically) until you resume. Run saves are serialized with a short-lived file lock, so the TUI, CLI, and an agent can mark the same run concurrently without losing updates (a lock left by a crashed process is taken over automatically).

  ![CaseManager TUI - run setup preconditions and cases sections](https://raw.githubusercontent.com/laway/CaseManager/main/docs/images/tui-cases.png)

- **Web UI** - `casemanager web` serves the TUI's operations in the browser (default `http://127.0.0.1:3000`, loopback only unless `--host` says otherwise): browse runs and cases, create and duplicate runs, mark steps and cases with notes, tick preconditions, and run command steps behind a confirmation dialog that shows the exact command. A sidebar leads to runs and cases; a run opens as a case list beside the selected case, and each page has its own URL, so the browser's back button works. It has its own light and dark appearance (Auto follows the system), keeps what you are typing when it reloads live after the JSON files change, and works on a phone-width screen. Built on `node:http` alone - no new dependency.

  ![CaseManager web UI - run overview with setup preconditions, results and the case list](https://raw.githubusercontent.com/laway/CaseManager/main/docs/images/web-ui.png)

  ![CaseManager web UI - case detail with precondition checklist, passed steps and a captured command run](https://raw.githubusercontent.com/laway/CaseManager/main/docs/images/web-case-detail.png)

- **CLI for scripts and CI** - every operation is a command with `--json` output; `execute` exits with code 2 when a step command fails, so pipelines can gate on results without parsing output. `casemanager watch <runId>` blocks until a run completes (however it was marked) and prints its summary as JSON (exit 2 on `--timeout`) - handy for scripts and background agents waiting on a human-driven run.
- **MCP server for agents** - `casemanager-mcp` exposes 22 tools and a run-completed notification, and starts without `--project`. See [MCP tools](#mcp-tools).
- **Update checks** - `casemanager check-update` asks npm whether a newer version exists and prints the install command if so (it never auto-installs). The TUI shows a passive notice in its top bar; checks are cached daily and fail silently offline. `CASEMANAGER_NO_UPDATE_CHECK=1` silences the TUI notice.
- **TUI themes and readability** - nine themes (`dark` default, `light`, `high-contrast`, `colourblind-safe`, `solarized-dark`, `solarized-light`, `nord`, `dracula`, `catppuccin`) selected by the `tuiTheme` config key, the `CASEMANAGER_TUI_THEME` env var, or `casemanager tui --theme`, and cycled live in the TUI with `t` - the `t` key and the web theme picker save the pick to `config.json`, so the next run starts in it. Statuses always carry a shape and a text label (`+ [PASS]`, `x [FAIL]`, `! [BLOCK]`, `. [PEND]`, `- [SKIP]`), never colour alone. Small terminals (under 100x28) get a compact layout automatically - tighter padding, no redundant project lines, the footer hints keep the whole bottom row - and `c` overrides it; `w` toggles wrapping of long expected/action text on detail screens. Wide terminals (120+ columns, non-compact) split the list screens in two: the highlighted run (counts, base commit, first pending case) or case steps preview on the right and follow the cursor - no extra keys.
- **Multi-project** - install the tool once per machine; each project just gets its own `.casemanager/` folder, discovered automatically from any subdirectory. One TUI instance browses them all: every `casemanager init` and CLI/TUI open remembers the project in a user-level registry (`~/.casemanager/projects.json`; `CASEMANAGER_HOME` overrides the folder), `o` in the TUI opens the project picker and Enter switches in place, `a` in the picker adds a folder by path, folders that move or vanish drop out of the list, and launching `casemanager tui` outside any project lands straight on the picker.

  ![CaseManager TUI - case detail with precondition checklist and steps sections](https://raw.githubusercontent.com/laway/CaseManager/main/docs/images/tui-detail.png)

## Comments and live agent sessions

A run is a conversation as well as a checklist. Comments, questions and issues live inside the run's JSON file, so a person and an agent can talk about a result right where it was recorded - and the thread is committed with the evidence.

![CaseManager TUI - case detail with a failed step, its issue, a question answered by the agent and a new comment](https://raw.githubusercontent.com/laway/CaseManager/main/docs/images/tui-comments.png)

![CaseManager web UI - case detail with a failed step, its issue, a question answered by the agent and a comment on a step](https://raw.githubusercontent.com/laway/CaseManager/main/docs/images/web-comments.png)

**What can be stored**

- A **comment** or a **question** on the whole run, on one case, or on one step. A question stays open until it is answered or resolved; replying to it resolves it. A reply inherits its parent's anchor.
- An **issue**, created for you: marking a step or case *failed* or *blocked* opens an issue in the same thread with the note as its text. Reply to it like a question; passing or resetting the step closes it.
- Whole cases can be marked pass/fail/block/skip from the list screens (TUI `p`/`f`/`b`/`s`).

**Where to write them**

| Surface | How |
| --- | --- |
| TUI | `n` comment, `a` ask a question - on the case list it attaches to the case, on the detail screen to the highlighted step. Replies show under their comment; a waiting comment shows a spinner, and a reply blinks then fades. |
| Web UI | "Add comment" / "Ask question" on the run, a case or a step block. |
| CLI | `casemanager comment add <runId> "text" [--question] [--case <id> [--step <id>]] [--reply-to <commentId>] [--author <name>]`, plus `comment list` and `comment resolve [--reopen]`. |
| MCP | `add_comment`, `resolve_comment`; comments come back with `get_run`. |

**Handing a run to an agent.** Press `h` in the TUI, use "Copy agent prompt" / "Send to agent" in the web UI, run `casemanager handoff <runId>`, or call the MCP tool `get_run_handoff`. The prompt lists the open comments and the failed or blocked cases and asks the agent to answer, fix, or conclude the run.

**Live session with `casemanager listen <runId>`.** It prints one line per event an agent should act on. When it attaches it first lists `PENDING` items - open comments, questions and issues from others that nobody has answered yet - then streams:

| Line | Meaning |
| --- | --- |
| `COMMENT` | A new comment, question or reply from someone other than `--agent-name` (default `claude`). |
| `COMMENT ... issue` | A step or case was marked failed or blocked; answer it like a question. |
| `REQUESTED` | The user pressed `h` in the TUI or "Send to agent" in the web UI. |
| `SESSION-ENDED` | The last TUI/web session closed - do the final pass. |
| `NO-SESSION` | No session started within `--start-timeout` (default 120 s). |

Options: `--agent-name`, `--interval <ms>`, `--start-timeout <seconds>`, `--no-session-check` (listen until killed). Replies and marks recorded under the agent's own name never wake it.

Run it under Claude Code's Monitor tool so each line wakes the agent, for example by telling it: "Start the CaseManager web UI for run X in the background, monitor `casemanager listen X`, answer comments with `casemanager comment add --reply-to <id> --author claude`, and do a final pass on SESSION-ENDED." An agent cannot open the TUI for you - start it in your own terminal.

`casemanager install-skill` installs an agent skill that teaches this whole loop (see **Agent skill** above).

## Timing and statistics

**Execution timing.** Every step, case and run records `timing`: `startedAt`, `finishedAt` and `durationMs`.

- The first mark or command starts the timers. A command starts its step timer before spawning, so its runtime is included.
- A terminal manual step chains its start from the previous step's finish (or the case start). A terminal step stops the step; the case stops when all its steps are terminal; the run stops when it completes or is finished.
- Reset or reopen clears stale stops.
- Override the clock with `casemanager timing start|stop <runId> [--case <caseId>] [--step <stepId>]` or the MCP tools `start_timing` / `stop_timing`.
- `run show`, `run stats`, the TUI (including the run preview) and the web UI display the recorded times. Run files from before timing existed stay valid.

**Statistics.** `casemanager run stats [--since <sha>] [--json]` (MCP `get_run_statistics`) aggregates runs into:

- totals by status, with case and step counts and pass rates over terminal results;
- duration aggregates (samples, total, average, min, max) for runs, cases and steps;
- per-case tallies: appearances, status counts, last result, last duration, timing aggregates, and a **flaky** flag when a case has both passed and failed.

`--since <sha>` keeps only runs created at or after a commit - those whose recorded base commit is that commit or a descendant of it. Excluded runs are counted by reason (no base commit, unresolvable, before the commit), so nothing disappears silently. Handy for release notes and Confluence reports.

**Progress while a run is open.** The TUI run header and runs list, and `run list` / `run show`, show terminal steps next to case counts (`██████---- 60% - 9/15 steps`), so a case that is 4/5 steps done does not read like an untouched one. Completed runs show no progress bar - their counts say it all.

## MCP tools

`casemanager-mcp` exposes 22 tools over stdio. Every tool works on the project found from the server's working directory (or `--project`), and the same operations exist in the CLI.

| Group | Tools |
| --- | --- |
| Project and statistics | `get_project_summary` (case counts by suite, run count, last run), `get_run_statistics` (pass rates, flaky cases, timings, `since` a commit), `get_runs_cases_summary` (status, timing and counts for chosen runs and cases) |
| Cases | `list_cases` (filter by suite, tag, text), `get_case`, `create_case`, `update_case`, `delete_case` |
| Runs | `create_run` (explicit ids, suite/tag filters, or all cases; optional run-level preconditions), `list_runs`, `get_run`, `finish_run`, `delete_run` |
| Execution | `run_step_command`, `set_precondition_checked`, `record_step_result`, `record_case_result`, `start_timing`, `stop_timing` |
| Collaboration | `add_comment`, `resolve_comment`, `get_run_handoff` |

**Safety rules built into the tools**

- `run_step_command` and the deletions (`delete_case`, `delete_run`) require `confirm: true`; without it they return a preview and change nothing.
- A command refuses to run until the run-level and the case's preconditions are checked.
- A command's output, exit code and duration are stored as evidence, but the step status is never changed automatically - the agent records the result with a note.
- Runs snapshot cases, so `update_case` and `delete_case` never rewrite what a past run tested.

**Notifications.** When a run completes by any route (MCP tools, CLI or TUI) the server sends a `casemanager/run_completed` notification; whether your client passes it to the model depends on the client.

**Startup.** Without `--project` the server finds the project by walking up from its working directory and stays up even before the folder is initialized: tool calls report `casemanager init` until you run it, then work with no restart. An explicit `--project` still fails fast if the path is wrong. Register it once, globally or per project - the [tutorial](https://github.com/laway/CaseManager/blob/main/tutorial.md) has the per-client forms.


## Use cases

- **Agent-assisted QA while coding** - you ask your agent to implement a feature; it drafts test cases from the change, creates a run, executes the command steps itself, and marks results with notes citing the output. You review the JSON diff like any other code change.
- **Repeatable release checks** - a run is a checklist snapshot: create one per release candidate, work it down in the TUI, and the completed run file is the release evidence in git.
- **Manual verification procedures** - steps that cannot be automated (hardware, third-party portals, visual checks) still get a structured record: checkable preconditions, expected results, per-step verdicts, and who marked them.
- **Scripted smoke tests without a test framework** - cases whose steps are probes (`node -e ...`, a CLI invocation, an HTTP call via your tool of choice) become a lightweight, human-readable suite you can execute from CI.
- **Teams escaping a test-management tool** - if your cases fit on a page each, they probably belong in the repo. Plain JSON diffs review better than tickets, and there is nothing to migrate or sync.

## Quick start

Requires Node >= 22. Install once per machine from npm - no clone needed:

```powershell
npm install -g @alexlaway/casemanager
```

This puts `casemanager` and `casemanager-mcp` on your PATH. Prefer a global install if an agent will use the MCP server (it launches `casemanager-mcp` by name; see the [tutorial](https://github.com/laway/CaseManager/blob/main/tutorial.md)). For a quick one-off, skip installing and run it on demand instead:

```powershell
npx @alexlaway/casemanager --help
```

Then in any project you want to test (replace `casemanager` with `npx @alexlaway/casemanager` if you opted for the no-install form):

```powershell
cd D:\path\to\your-project
casemanager init
casemanager case create --title "Login works" --suite auth --tag smoke --precondition "Test user exists" --step "Open the login page" --step "Submit valid credentials"
casemanager run create --title "First run" --precondition "Staging is deployed"
casemanager tui        # or: casemanager web  (same operations at http://127.0.0.1:3000)
```

Commit `.casemanager/` and your test evidence travels with the code.

The same loop from the shell - a gated command step refuses until its preconditions are checked, then runs and records its output as evidence:

![CLI demo: creating a run, the gated command step refusing while preconditions are unchecked, checking them, executing the step, marking and finishing the run, and the git diff of the resulting JSON](https://raw.githubusercontent.com/laway/CaseManager/main/docs/images/demo-cli.gif)

Want to see a finished run before installing anything? [`examples/demo-project`](https://github.com/laway/CaseManager/tree/main/examples/demo-project) carries a completed run - [`Demo: completed sample run`](https://github.com/laway/CaseManager/blob/main/examples/demo-project/.casemanager/runs/2026-12-15t114845-302f2c.json) - with every case passed, including the command steps gated by preconditions.

## Documentation

- **[Tutorial](https://github.com/laway/CaseManager/blob/main/tutorial.md)** - step-by-step: setting CaseManager up in a project (including MCP registration for your agent), then the everyday loop of authoring cases, creating runs, executing, and marking results.
- **[Verification](https://github.com/laway/CaseManager/blob/main/docs/verification.md)** - how this release was tested.

## Development

```powershell
npm install
npm run build   # tsc -> dist/ (the two bins)
npm test        # core, CLI, MCP-over-stdio, driven TUI and end-to-end suites
```

Layout: `src/core/` holds all domain logic (schemas, JSON store, facade, command runner); `src/cli/`, `src/mcp/`, `src/tui/` and `src/web/` are thin surfaces over it.

## License

MIT - see [LICENSE](https://github.com/laway/CaseManager/blob/main/LICENSE).
