# Phase 1 - Discoverability and demo

## Change log

| # | Change | Affected sections |
| --- | --- | --- |
| 1 | First submission - whole Phase 1 plan | [whole document](#whole-document) |
| 2 | Separate landing-page website added as T4; goal now three landing surfaces | [Goal](#goal), [Decisions and risks for the owner](#decisions-and-risks-for-the-owner), [Out of scope](#out-of-scope), [Owner actions](#owner-actions) |
| 3 | Demo recording becomes TUI-led and moves to the owner's Linux laptop; approved blocks marked green | [Goal](#goal), [Decisions and risks for the owner](#decisions-and-risks-for-the-owner), [Out of scope](#out-of-scope), [Owner actions](#owner-actions), [Recommendations](#recommendations) |
| 4 | Demo recording covers both CLI and TUI in one take | [Decisions and risks for the owner](#decisions-and-risks-for-the-owner) |
| 5 | Two separate demos (CLI demo and TUI demo) instead of one combined recording | [Decisions and risks for the owner](#decisions-and-risks-for-the-owner) |

> [!TIP]
> **Green**: confirmed by you. Not changed unless a later comment asks for it.

> [!NOTE]
> **Blue**: new or changed in this revision. Waiting for your 👍 or a comment.

Plain text: not read yet.

## Revision 1

| # | Comment | Disposition |
| --- | --- | --- |
| 1 | General: redo the plan and add a separate website (landing page) | changed at line 93 - landing page added as T4; goal, contracts and touch map updated |
| 2 | On the goal: consider also a separate website (landing page) | changed at line 30 - goal now names three landing surfaces including the website |

## Revision 2

| # | Comment | Disposition |
| --- | --- | --- |
| 1 | Goal 👍 - three landing surfaces | not changed, because approved - block marked green |
| 2 | Why not record TUI usage? | changed at line 50 and line 113 - recording is now TUI-led (T3 rewritten) |
| 3 | I have a Linux laptop, we can do it there | changed at line 51 - recording environment is the owner's Linux laptop; Windows capture risk removed |
| 4 | Metadata/publish timing 👍 | not changed, because approved - bullet marked green |
| 5 | Absolute GitHub URLs 👍 | not changed, because approved - bullet marked green |
| 6 | Static website in `site/` via Pages workflow 👍 | not changed, because approved - bullet marked green |
| 7 | Out of scope 👍 | not changed, because approved - block marked green |
| 8 | Owner actions 👍 | not changed, because approved - block marked green |
| 9 | Recommendations 👍 | not changed, because approved - block marked green |

## Revision 3

| # | Comment | Disposition |
| --- | --- | --- |
| 1 | It should be both CLI and TUI | changed at line 58 and line 121 - recording now shows the CLI loop and the TUI loop in one take (T3 rewritten) |
| 2 | Linux laptop recording 👍 | not changed, because approved - bullet marked green |

## Revision 4

| # | Comment | Disposition |
| --- | --- | --- |
| 1 | 2 different demos | changed at line 65 - two separate recordings (CLI demo and TUI demo), each usable alone; T3 and verification rewritten |

## Goal

> [!TIP]
> Make the three landing surfaces - a separate landing-page website, the npm page and the GitHub README - do the pitch on their own: an AI-agent/MCP developer landing from any future link can judge CaseManager in 30 seconds (short demo recording plus a completed demo run as evidence) and try it in one command, with no broken links on any surface.

## Decisions and risks for the owner

> [!NOTE]
> *(Was: one combined CLI+TUI take; before that, a TUI-led recording.)*
>
> - Two different demos, each focused and usable alone on the completed demo run: a CLI demo (check preconditions, `execute` the gated command step, mark it from the shell, `git diff` the JSON) and a TUI demo (open the run, Space preconditions, `r`/`y` command step, `p`/`f` marks down the list). The README embeds the TUI demo at the top and the CLI demo by the quick start; the website embeds both. The existing TUI screenshots stay as stills. You approve the look at review; no face or voice needed.

> [!TIP]
> - Recording runs on your Linux laptop, where asciinema-style capture is native - the Windows capture-tooling risk and its hand-recorded fallback are gone. The recording script/storyboard is committed in the repo and you run the capture there; I review the rendered asset here.
> - Metadata changes (`package.json` keywords/links) only reach npm on the next publish - publishing is your action in T1, before Phase 2 listings link at the npm page.
> - Absolute GitHub URLs in the README replace relative links so the npm page works; if the repo is ever renamed, those links are the thing to update (noted in the file, not hidden).
> - Website is one static page in `site/` (no framework, no build step, no new dependency), published by a GitHub Actions Pages workflow - the `/docs` publishing source was rejected because it would also publish these internal phase plans. No custom domain in this phase; the address is the `github.io` Pages URL.

## Out of scope

> [!TIP]
> - Registry submissions (Phase 2) and any public post (Phase 3).
> - Custom domain, analytics/tracking, blog or docs portal, JavaScript framework/CMS and translations for the website - one static page only.
> - Package rename, new product features, and shipping `tutorial.md`/images inside the npm tarball.
> - Changing the demo project's case content beyond completing a run.

## Owner actions

> [!TIP]
> - Approve the demo recording's look (in the task's guided review, or at GATE 2).
> - Approve the landing page's look (in T4's guided review, or at GATE 2).
> - GitHub repo description, topics and social-preview image - settings outside git.
> - Enable GitHub Pages with the GitHub Actions source (repo settings, outside git) so T4 goes live.
> - Publish the npm release carrying the T1 metadata, and again only if the T4 homepage change is folded into a release.

## Recommendations

> [!TIP]
> - Approve T1-T4 as one vertical slice per task, in order, as drawn below.
> - Keep the recording scripted and reproducible; a hand recording cannot be re-made after the next UI change.

---

## For the agent — not owner-reviewed

Decisions and reasons (2026-12-15, recorded in the feature plan): agent/MCP audience first; organic only; success = external projects; posts last (Phase 3). This phase changes no product behaviour.

Contracts:

- `package.json`: metadata fields only (`keywords`, `repository`, `homepage`, `bugs`, `author` if already known) - no `bin`, `files`, `engines` or dependency changes, so the published tool is byte-identical in behaviour.
- `README.md`: image/tutorial links become absolute `https://github.com/laway/CaseManager/...` URLs, replacing relative links that break on npm. Heading structure and quick-start commands unchanged except where T2/T3 add the demo/run pointers.
- `examples/demo-project/.casemanager/`: schema unchanged (schemaVersion 1); one new completed run JSON is added by running the tool, never hand-written.
- `site/`: one static page (`index.html` + `style.css`, no JavaScript framework, readable with scripts off) holding the pitch line, both T3 demo embeds (CLI and TUI), the one-command install, the global MCP registration snippet (no `--project`; Windows `cmd /c` note linked, per `tutorial.md:120`), a short feature list, screenshots and links to GitHub/npm/tutorial. Demo and screenshots are referenced by absolute GitHub URLs - single source, no copied assets to drift. `.github/workflows/pages.yml` publishes only `site/` via Pages Actions; internal `docs/pitch/` files are never published.
- `package.json` `homepage` (T4): the Pages URL, replacing the repo URL from T1; the npm page reflects it at the next publish.

Data changes: none (no schema or store changes). GitHub topics/description/social preview are owner settings, not commits.

Touch map:

| File | Change |
| --- | --- |
| `package.json` | T1 metadata fields |
| `README.md` | T1 absolute links; T2 completed-run pointer; T3 demo recording embed |
| `examples/demo-project/.casemanager/runs/` | T2 one completed run, produced by the tool |
| `docs/images/demo-cli.<ext>`, `docs/images/demo-tui.<ext>` + recording scripts under `examples/demo-project/` | T3 two demo assets and the scripts that reproduce them (replace ad-hoc manual recording) |
| `site/index.html`, `site/style.css` | T4 landing page |
| `.github/workflows/pages.yml` | T4 publishes only `site/` to GitHub Pages |
| `package.json` (`homepage`) | T4 Pages URL for the next npm publish |

Tasks (each a vertical slice; sizes per planning rules):

- **T1 (S) - Landing metadata and links that work on both surfaces.** Add npm/GitHub metadata to `package.json`; convert README relative image/tutorial links to absolute GitHub URLs; owner sets GitHub description/topics/social preview and publishes. Depends on: none.
- **T2 (M) - Completed demo run as proof.** From a clean copy of `examples/demo-project`, run the happy path with the built tool (create/complete a run including the gated command step), commit the resulting completed run, and point the README demo/example mention at it. Depends on: T1 (same README top region - sequential edits, no parallel clash).
- **T3 (M) - Two demo recordings (CLI and TUI), on the owner's Linux laptop.** Prove asciinema plus scripted TUI keystroke driving (tmux/expect) end to end there, then record two separate 30-45 s demos on the completed demo run: `demo-cli` (CLI loop: check preconditions, `execute` the gated command step, mark it, `git diff` the JSON) and `demo-tui` (TUI loop: open the run, Space-tick preconditions, `r`/`y` a command step, `p`/`f` marks down the case list, back out); render both under `docs/images/` with still poster frames retained, embed the TUI demo at the README top and the CLI demo by the quick start, each with alt text. The recording scripts/storyboards live under `examples/demo-project/`; the owner runs the captures on the Linux laptop, the agent reviews both assets. Depends on: T2 (records against the completed demo project state).
- **T4 (M) - Landing-page website.** Build `site/index.html` + `site/style.css` to the contract above (pitch line, both T3 demos, install and MCP snippets, feature list, screenshots, GitHub/npm/tutorial/demo-run links, Node >= 22 stated plainly), add the Pages workflow publishing only `site/`, set `package.json` `homepage` to the Pages URL; owner enables the Pages Actions source. Depends on: T3 (embeds the recordings) and T1 (links and metadata it points at).

```mermaid
graph LR
  T1 --> T2 --> T3 --> T4
```

Verification checklist:

- [ ] `npm pack --dry-run --json` file list matches the contract (dist + README/LICENSE/package.json only) and the README's absolute links resolve (HTTP 200) for images and tutorial.
- [ ] `npm view @alexlaway/casemanager` after the owner's publish shows the new keywords/description fields.
- [ ] Demo run JSON: status completed, every case terminal, `run show` summary counts agree with the stored executions; produced by running the tool in a clean temp copy, not edited by hand.
- [ ] Demo recordings: two separate 30-45 s assets (`demo-cli`: CLI precondition/execute/mark loop closing on the JSON diff; `demo-tui`: TUI precondition/command-step/mark loop), each plays in a browser/GitHub and reads alone without the other; both embedded (README: TUI at top, CLI by the quick start) with alt text; recording scripts re-run on the owner's Linux laptop from a clean copy to the same asset shapes.
- [ ] Website live: Pages URL returns HTTP 200 after the owner enables the Actions source; every link and embedded asset on the page resolves; page renders and the demo plays at desktop and phone widths with scripts off; no internal `docs/pitch/` file is reachable through the published site.
- [ ] Clean-machine trial of the pitch promise: from a temp folder, the `npx @alexlaway/casemanager` one-command path (`README.md:81-85`) inits and runs the sample case - the exact steps a visitor takes.
- [ ] `npm test` green (no `src/` changes expected; recorded in `checks.md` if anything under `src/` is touched).

Risks: driving the Ink TUI by scripted keystrokes must be proven on the Linux laptop first in T3 (tmux/expect) - fallback is the owner pressing the keys live in the asciinema session from the same storyboard, still one reproducible take; absolute URLs couple the npm page to the GitHub repo name; a metadata-only publish churns a version for no behaviour change - accepted, it is the only way the npm page improves; the Pages URL is only live once the owner enables the Actions source in repo settings, so T4's commit alone is not the deliverable - the fetched-back 200 in the checklist is.

## Evidence

- Package identity, description, `files: ["dist"]`, no metadata fields - `package.json:2-4,10-12` (whole file `package.json:1-38`).
- Tarball contents shipped today (README/LICENSE/package.json/dist only, no tutorial/images) - `npm pack --dry-run --json`, run 2026-12-15.
- Relative links that work on GitHub but break on npm - `README.md:7,51,55,63` (images) and `README.md:81,101` (tutorial).
- One-command trial and MCP-without-`--project` story the demo must show - `README.md:58,75-97`, `tutorial.md:88-122`.
- Demo runs tracked today are pending with empty executions, so no completed-run proof exists - `examples/demo-project/.casemanager/runs/2026-12-14t145236-e72f8e.json:5,53`; root `.casemanager/` is gitignored - `.gitignore:8`.
- Node >= 22 floor to state plainly in listings - `package.json:22-24`, `README.md:75`.
- Windows MCP shim friction the Phase 2 copy must not hide - `tutorial.md:120`.
