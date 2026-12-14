# Verification

How this release was verified. Re-run any row locally - `npm test` is the main gate.

| Check | Command | Result |
|---|---|---|
| TypeScript build | `npm run build` | pass |
| Typecheck (noEmit) | `npm run typecheck` | pass |
| Test suite: core (cases/runs/exec), CLI, MCP over stdio, driven TUI, CLI+MCP end-to-end | `npm test` | pass |
| Package tarball contents | `npm pack` | pass - contains the `casemanager` and `casemanager-mcp` bins |
| Installed-bins smoke (global install from tarball, init/create/summary, MCP initialize + tools/list) | `npm install -g ./alexlaway-casemanager-0.1.0.tgz`, then run the installed bins in a scratch project | pass |
| TUI refuses non-TTY stdin/stdout | `casemanager tui` with piped stdin | exit 1 with CLI guidance, as designed |

Interactive TUI feel in a real terminal is the one thing automation cannot judge; the TUI
logic itself (navigation, tabs, confirm flow, command runs, marks, reset, duplicate,
auto-reload on external file changes) is covered by the driven tests in `tests/tui.test.ts`.
