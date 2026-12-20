# Set up CaseManager in a project, then use it

Worked example below uses `D:\_Work\MyProject` - replace it with your real project folder. Commands are PowerShell.

## Part 1 - Setup (once per machine, once per project)

### Step 1. Install the tool on this machine (skip if already done)

From npm (recommended - puts `casemanager` and `casemanager-mcp` on your PATH):

```powershell
npm install -g @alexlaway/casemanager
casemanager --version
```

Expected: prints the installed version (e.g. `0.4.0`). Requires Node >= 22 (`node --version` to check). No-install alternative: run commands on demand with `npx @alexlaway/casemanager <command>` instead of `casemanager` below - but prefer the global install if an agent will use the MCP server (Step 7). Later, `casemanager check-update` tells you whether a newer version is on npm and prints the upgrade command (the TUI also shows a passive notice in its top bar; checks are cached daily and never install anything automatically).

Developing the tool itself instead? Clone the repo and use `npm install && npm run build && npm link` - same commands afterwards.

### Step 2. Go to the target project

```powershell
cd D:\_Work\MyProject
```

### Step 3. Initialize CaseManager data in the project

```powershell
casemanager init
```

Expected output:

```text
Initialized D:\_Work\MyProject\.casemanager
Sample case: sample-verify-the-workspace-is-reachable (...)
Warning: step command output is stored in these JSON files - never run a step that prints secrets.
```

This creates:

```text
MyProject/
  .casemanager/
    config.json          <- tool settings for this project
    cases/
      sample-verify-the-workspace-is-reachable.json
    runs/                <- empty for now
```

### Step 4. (Optional) Adjust project settings

Open `.casemanager\config.json` and change only if needed - defaults are fine:

```json
{
  "schemaVersion": 1,
  "confirmCommands": true,
  "commandTimeoutMs": 120000,
  "maxOutputChars": 8000
}
```

`confirmCommands: false` stops the CLI/TUI asking before each command (MCP still requires explicit confirmation).

Optional TUI display keys (absent = defaults): `"tuiTheme": "dark"` (also `light`, `high-contrast`, `colourblind-safe`, `solarized-dark`, `solarized-light`, `nord`, `dracula`, `catppuccin`; the `CASEMANAGER_TUI_THEME` env var and `casemanager tui --theme <name>` override it, `t` cycles themes live in the TUI, and a theme picked with `t` (or the web UI picker) is saved back to `tuiTheme` here so the next run starts in it), `"tuiWrap": false` (start detail screens with long expected/action text wrapped instead of truncated; `w` toggles), `"tuiCompact": true/false` (force compact layout on/off; absent = auto by terminal size, `c` cycles in the TUI).

### Step 5. Verify the setup

```powershell
casemanager summary
casemanager case list
```

Expected: project path printed, `Cases: 1 (sample: 1)`, `Runs: 0`. If a command says no `.casemanager/config.json` found, you are in the wrong folder or `init` did not run here - go back to Step 2/3. From any subfolder of the project the tool finds `.casemanager/` by walking up automatically.

### Step 6. Commit the setup to git

```powershell
git add .casemanager
git commit -m "Add CaseManager test cases"
```

From now on cases and runs are ordinary committed JSON files. Nothing else needs installing inside the project.

### Step 7. (Optional, for AI agents) Register the MCP server - per project, or once globally

Only needed if you want an MCP-capable agent to operate this project. You can register it per project with an explicit `--project` (absolute path, as in the examples below), or register it once globally without `--project`: put the same entry in your client's user-level config and drop the `args` (an empty `"args": []` works too). Without `--project` the server infers the project by walking up from the working directory it is launched in, so one global registration serves every project - handy if you work in several. In a folder that is not initialized yet it stays running instead of failing to start: tool calls report `casemanager init` until you run that there, then they start working with no restart. An explicit `--project` still fails fast if its path is wrong.

Generic client config:

```json
{
  "mcpServers": {
    "casemanager": {
      "command": "casemanager-mcp",
      "args": ["--project", "D:\\_Work\\MyProject"]
    }
  }
}
```

OpenCode (`opencode.json` in the project root, current `mcp.servers` format):

```json
{
  "$schema": "https://opencode.ai/config.json",
  "mcp": {
    "servers": {
      "casemanager": {
        "type": "local",
        "command": ["cmd", "/c", "casemanager-mcp", "--project", "D:\\_Work\\MyProject"],
        "enabled": true
      }
    }
  }
}
```

The `cmd /c` wrapper is needed on Windows because the globally installed `casemanager-mcp` is a `.cmd` shim; on macOS/Linux use `["casemanager-mcp", "--project", "..."]` directly. (The older flat `"mcp": { "casemanager": ... }` form is deprecated in OpenCode v2 - use the nested `servers` form above.)

Verify in your MCP client: the `casemanager` server connects and lists 22 tools (`list_cases`, `create_run`, `run_step_command`, `set_precondition_checked`, ...). From a terminal, `opencode mcp list` should show `casemanager connected`. If the agent reports an empty project, check its `--project` path (per-project registration), or - for a global registration without `--project` - that the agent launched the server from inside an initialized project folder. While connected, the server also sends a `casemanager/run_completed` notification when a run completes by any route (its own tools, the CLI, or the TUI) - whether your client surfaces that to the model automatically depends on the client.

**Teach the agent the workflow (optional).** CaseManager ships an agent skill that covers authoring cases, running them, working a live session with `casemanager listen` and the final pass:

```powershell
casemanager install-skill --list      # show detected tools and where files would go
casemanager install-skill             # install into every AI coding tool found on this machine
```

- It detects Claude Code, OpenCode, Codex CLI, Cursor, Gemini CLI and GitHub Copilot CLI; `--harness claude,codex` (or `all`) picks tools explicitly.
- `--scope project` writes into the project's own folders instead of your user folders; `--dir <path>` installs anywhere.
- Running it again updates the copies: a changed copy is replaced and the old one saved as `SKILL.md.bak`; `--keep` leaves changed copies alone.

**Setup is done.** The rest is the everyday loop.

## Part 2 - Everyday use

### Step 8. Write your first real test case

Quick manual-only version from flags:

```powershell
casemanager case create --title "Login works" --suite auth --tag smoke --step "Open the login page" --step "Submit valid credentials"
```

Expected: `Created case login-works - Login works` - note the id, you will reuse it. `--step`/`--tag` repeat as needed. Flags cannot set expected results or commands, so for a case with a runnable command step use a JSON file:

```powershell
# probe-case.json in the project folder
{
  "title": "Health endpoint responds",
  "suite": "smoke",
  "steps": [
    { "action": "Run the health probe", "expected": "prints probe-ok", "command": "node -e \"console.log('probe-ok')\"" }
  ]
}
```

```powershell
casemanager case create --file .\probe-case.json
```

Check what you have with `casemanager case list` and `casemanager case show <case-id>`. Edit later with `casemanager case update <id> --file edited.json`; remove with `casemanager case delete <id> --yes`.

### Step 9. Create a run

A run snapshots the selected cases (title, steps, commands) as they are right now - later case edits never rewrite a past run.

```powershell
casemanager run create --title "First run"
```

Or select a subset: `--suite auth`, `--tag smoke`, or `--case login-works health-endpoint-responds`. Copy the returned run id (e.g. `2026-12-14t103000-x7k2`).

Optionally give the run its own setup checklist (environment, build, account...) with repeatable `--precondition "Build 42 deployed"`. Cases can carry preconditions too - repeatable `--precondition` on `case create`, or a `preconditions` field in the case JSON (a single legacy string, a list of texts, or `{id, text}` items all work). The run snapshots them like steps, so later case edits never rewrite a past run.

### Step 10. Execute the run - command steps

For each step that has a `command`:

```powershell
casemanager execute <runId> health-endpoint-responds s1
```

First, preconditions: step commands refuse to run while any run-level or case precondition is unchecked in the run (the error names them). Check items off with `casemanager check-precondition <runId> <preconditionId>` for run-level items, or add `--case <caseId>` for a case's items (plus `--executor <name>` to record who checked; `--uncheck` clears a check). Manual `mark` results are not gated - only commands are. In the TUI, up/down moves onto the checklist items at the top of the run/case screens and Space ticks them.

It prints the exact command and asks `Run it? [y/N]` - answer `y`. You get the captured output plus `exit=...duration=...ms`, stored in the run file. The exit code does **not** mark the step - you compare output against the step's `expected`, then mark (combine both in one call):

```powershell
casemanager execute <runId> health-endpoint-responds s1 --yes --mark passed
casemanager execute <runId> sample-verify-the-workspace-is-reachable s2 --mark passed
```

(`--yes` skips the prompt. A non-zero command exit makes `execute` exit with code 2 - that is the command failing, not the tool breaking.)

### Step 11. Execute the run - manual steps

For steps without a command, mark the result directly. Statuses: `passed`, `failed`, `blocked`, `skipped`.

```powershell
casemanager mark <runId> login-works s1 --status passed --note "Login page loaded"
casemanager mark <runId> login-works s2 --status passed
casemanager mark <runId> sample-verify-the-workspace-is-reachable s1 --status passed
```

Omitting the step id marks the whole case (all steps) at once. Made a mark by mistake? `--status pending` resets that step (or the whole case, without a step id) back to unmarked. When every case in the run is terminal, the run completes automatically - otherwise close it manually with `casemanager run finish <runId>`.

### Step 12. Check the result

```powershell
casemanager run show <runId>
casemanager summary
```

Expected: `[PASS]` tags per case and `Status: completed` with matching counts. Add `--json` to either command when a script or agent needs the data.

**Progress while a run is open**

- `run show` and `run list` show step-level progress next to the case counts - a text bar plus the terminal-step fraction (e.g. `60% - 9/15 steps`) - so a nearly-done case no longer reads as untouched.
- The TUI runs list and run header show the same progress. Completed runs omit the bar.

**Execution times**

- `run show` prints recorded times for the run, each case and each step; the TUI and web UI display the same times.
- Timing starts on the first mark or command (a command starts before it spawns; each manual step chains from the previous step's finish or the case start) and stops when a step, case or run reaches a terminal state.
- To override the clock: `casemanager timing start <runId> [--case <caseId>] [--step <stepId>]` and `casemanager timing stop ...` (MCP: `start_timing` / `stop_timing`).

**Waiting for a run**

- `casemanager watch <runId>` blocks until the run completes (from another terminal, the TUI or an agent), prints the summary as JSON and exits 0.
- `--timeout <seconds>` gives up with exit code 2.

**Statistics across runs** - `casemanager run stats` (MCP: `get_run_statistics`) reports:

- totals by status, and case/step counts with pass rates over terminal results;
- duration aggregates for runs, cases and steps;
- per-case tallies with a flaky flag when a case both passed and failed, plus timing averages.

Options:

- `--since <sha>` limits it to runs created at or after that commit (the run's recorded base commit is that commit or a descendant of it); excluded runs are counted by reason.
- `--json` gives the same data to scripts and agents.

### Step 13. (Alternative) Drive the same loop in the TUI

```powershell
casemanager tui
```

The TUI is a full-screen app. A top menu switches between **Test Runs** and **Test Cases** (Tab on a list screen), and the bottom bar always shows the keys for the screen you are on.

**Navigating**

| Where | Keys |
| --- | --- |
| Test Cases | Enter views a case definition (read-only), `/` filters, Tab returns to Test Runs |
| Test Runs | Enter opens a run, Enter again opens a case, Esc goes back |
| Anywhere | `n` new run (on the runs list), `d` duplicate the highlighted run, `?` help, `q` quit |

**Working a run**

| Key | Action |
| --- | --- |
| `r`, then `y` | run the selected command step (after confirmation) |
| `p` / `f` / `b` / `s` | mark the selected step passed / failed / blocked / skipped (`f` and `b` ask for a note) |
| `P` / `F` | mark the whole case |
| `u` / `U` | reset the selected step / the whole case to pending |
| Space | check or uncheck the setup item or precondition under the cursor |

- On a run's case list, `p`, `f`, `b`, `s` and `u` act on the highlighted case without opening it.
- After any pass/fail mark the cursor advances to the next step or case, so you can work straight down the list.
- Run setup and case preconditions sit above the lists: up/down crosses onto them. Step commands (`r`) refuse until all are checked; manual marks do not.
- Every keypress writes straight to the same JSON files, so the CLI, TUI and an agent always see one dataset.

**Several projects.** Press `o` on a list screen to switch projects without relaunching.

- The picker lists every project remembered on this machine (`casemanager init` and every CLI/TUI open are remembered in `~/.casemanager/projects.json`).
- Enter switches in place; `a` adds a project folder by path.
- Running `casemanager tui` outside any project opens the picker directly.

**Live reload.** The TUI watches the JSON files, so changes made by an agent, another CLI or an editor are reloaded automatically.

- An applied batch shows a one-line toast above the footer naming the first change - `[PASS] login-works s2 marked by alex - just now`, or `changed externally` when the file recorded no executor - with the rest aggregated as `(+N more changes)`.
- The cursor stays on the same run, case and step even when the change inserts items ahead of it.
- `l` pauses following. While paused - and automatically on the note, confirm and output screens - changes are only counted (`changes waiting: N` in the footer) and apply, toast included, when you resume or leave the screen.

**Display keys**

| Key | Action |
| --- | --- |
| `t` | cycle the theme (dark, light, high-contrast, colourblind-safe, solarized-dark, solarized-light, nord, dracula, catppuccin) |
| `c` | cycle compact layout: auto below 100x28, forced on, forced off |
| `w` | toggle wrapping of long expected/action text on detail screens |

- Statuses carry a shape plus a label - `+ [PASS]`, `x [FAIL]`, `! [BLOCK]`, `. [PEND]`, `- [SKIP]` - so colour is never the only signal.
- The theme picked with `t` is saved to `tuiTheme` in `config.json`, so the next run starts in it. Wrap and compact changes (`w`, `c`) apply to the current session only.
- To change the defaults, set `tuiTheme` / `tuiWrap` / `tuiCompact` in `config.json` (Step 4) or `CASEMANAGER_TUI_THEME`. `?` help shows the current display settings.
- On wide terminals (120+ columns, non-compact) the list screens preview the highlighted run (counts, base commit, first pending case) or the case steps on the right and follow the cursor - no extra keys.

### The web UI (same operations in the browser)

```powershell
casemanager web                 # http://127.0.0.1:3000
casemanager web --port 4173     # pick a port
```

The web UI mirrors the TUI screen for screen:

- **Test Runs** - open, new run with optional title and run-level setup items, duplicate.
- **Test Cases** - filter, read-only case view.
- **A run's case list** - filter, pass/fail/block/skip/reset straight from the list, tick run setup items, comment on the run or a case.
- **Case detail** - tick case preconditions, mark steps with notes, mark the whole case, run command steps, comment on or ask about a step.

Behaviour worth knowing:

- A command step asks for confirmation in a dialog that shows the exact command first, then shows the captured output - and still refuses while preconditions are unchecked.
- The page reloads live when an agent, CLI, TUI or editor changes the JSON files.
- The theme picker and the compact/wrap toggles in the top bar do what `t`, `c` and `w` do (the picker saves the theme to `config.json`; compact and wrap stay session-only). `?` opens help.

Security note: `casemanager web` binds `127.0.0.1` only, so only this machine can reach it - that matters because command steps execute shell commands from the case files. `--host 0.0.0.0` exposes it to your network; only do that on a network you trust, and stop the server when you are done (Ctrl+C).

### Step 14. Comments, questions and working with an agent

A run can carry a conversation next to the results. Comments live in the run's JSON file, so they are committed with the evidence.

**Add them**

| Where | How |
| --- | --- |
| TUI | `n` comment, `a` ask a question. On the case list it attaches to the case; on the detail screen, to the highlighted step. |
| Web UI | "Add comment" / "Ask question" on the run, a case or a step. |
| CLI | `casemanager comment add <runId> "text" [--question] [--case <caseId> [--step <stepId>]] [--reply-to <commentId>] [--author <name>]` |
| MCP | `add_comment`, `resolve_comment`; comments come back with `get_run`. |

- A question stays open until it is answered; replying to it resolves it. `casemanager comment list <runId>` shows the thread and `comment resolve <runId> <commentId> [--reopen]` closes or reopens one.
- Marking a step or case **failed** or **blocked** also opens an *issue* in the same thread, with your note as its text. Reply to it like a question; passing or resetting the step closes it.
- A waiting comment shows a spinner in the TUI and web UI; a reply blinks, then fades to normal.

**Hand the run to an agent**

- Press `h` in the TUI, use "Copy agent prompt" / "Send to agent" in the web UI, run `casemanager handoff <runId>`, or call the MCP tool `get_run_handoff`.
- The prompt lists the open comments and the failed or blocked cases, and asks the agent to answer, fix, or conclude the run.

**Keep an agent in the loop while you work**

```powershell
casemanager listen <runId>
```

`listen` prints one line per event an agent should act on. On attach it first lists `PENDING` items - open comments, questions and issues that nobody has answered yet - then streams:

| Line | Meaning |
| --- | --- |
| `COMMENT` | a new comment, question or reply from someone other than the agent |
| `COMMENT ... issue` | a step or case was marked failed or blocked |
| `REQUESTED` | you pressed `h` in the TUI or "Send to agent" in the web UI |
| `SESSION-ENDED` | the last TUI/web session closed - time for the final pass |
| `NO-SESSION` | no session started within `--start-timeout` (default 120 s) |

- `--agent-name <name>` (default `claude`) is the author the agent uses; its own replies and marks never wake it.
- Other options: `--interval <ms>`, `--start-timeout <seconds>`, `--no-session-check` (listen until killed).
- Run it under your agent's monitor tool so each line wakes the agent. For example, tell Claude Code: "Start the CaseManager web UI for run X in the background, monitor `casemanager listen X`, answer comments with `casemanager comment add --reply-to <id> --author claude`, and do a final pass on SESSION-ENDED."
- The agent cannot open the TUI for you - start it in your own terminal.

### Step 15. Commit the results

```powershell
git add .casemanager
git commit -m "Run: first run results"
```

Concurrent writers are safe: saves to a run are serialized with a short-lived file lock, so the TUI, CLI, and an agent can mark the same run at the same time without losing updates. If a process is killed mid-save, its stale lock is taken over automatically after about 10 seconds; if a command ever reports a run as locked, just retry it a moment later.

## The loop from now on

1. Add or edit cases as the software changes (`case create` / editor on JSON, commit).
2. `run create` when you want a test pass recorded.
3. Execute: `execute` for command steps, `mark` for manual steps - or the TUI / web UI, or ask the agent via MCP.
4. Comment on results as you go (`n` / `a`, or `comment add`); with an agent attached, `casemanager listen <runId>` wakes it on each comment or failure.
5. `run show` / `run stats` / `summary` to see the outcome, commit `.casemanager/`.

For a safe dry run of all of the above, point any command at the bundled demo instead of your project: `casemanager --project examples/demo-project tui` (run from the repo root, or use the absolute path to it).
