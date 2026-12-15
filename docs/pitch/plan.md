# Pitch - getting CaseManager used

## Change log

| # | Change | Affected sections |
| --- | --- | --- |
| 1 | First submission - whole feature plan and phase list | [whole document](#whole-document) |
| 2 | Separate landing-page website added to Phase 1 (T4) and the surface map | [Architecture](#architecture), [Phases](#phases), [Owner actions](#owner-actions) |
| 3 | GATE 1 feedback round on this plan: all five blocks approved, marked green, no content change | [Goal](#goal), [Architecture](#architecture), [Phases](#phases), [Out of scope](#out-of-scope), [Owner actions](#owner-actions), [Recommendations](#recommendations) |
| 4 | Feature closed by owner decision 2026-12-15: Phase 2 done, Phase 3 closed without posts, remaining phase gates waived, Phase 2 progress.md removed | [Phases](#phases) |

> [!TIP]
> **Green**: confirmed by you. Not changed unless a later comment asks for it.

> [!NOTE]
> **Blue**: new or changed in this revision. Waiting for your 👍 or a comment.

Plain text: not read yet.

## Revision - GATE 1 feedback on this plan

| # | Comment | Disposition |
| --- | --- | --- |
| 1 | Goal 👍 | not changed, because approved - block marked green |
| 2 | Architecture / five surfaces 👍 | not changed, because approved - block marked green (blue `(Was: ...)` line removed) |
| 3 | Phases 👍 | not changed, because approved - block marked green |
| 4 | Out of scope and owner actions 👍 | not changed, because approved - blocks marked green |
| 5 | Recommendations 👍 | not changed, because approved - block marked green |

## Goal

> [!TIP]
> Get CaseManager into its first external projects, starting with AI-agent and MCP developers: the people who already register MCP servers, run coding agents against a repo, and feel the pain of test evidence living outside git. No paid promotion. Public posts by the owner come last, after the landing surfaces and registry listings already work, so every post links to something that converts a click into a first run.

## Architecture

> [!TIP]
> Five surfaces, in the order a visitor meets them. No product architecture changes - one core already powers CLI, TUI, web UI and MCP (`README.md:19,58`).
>
> | Surface | Job in the pitch |
> | --- | --- |
> | Landing-page website (GitHub Pages) | The pitch itself: demo, install and MCP snippets in one page a registry or post can link to |
> | GitHub repo `laway/CaseManager` | Proof: code, screenshots, a completed demo run |
> | npm `@alexlaway/casemanager` | Trial: `npx` / global install |
> | MCP registries | Distribution: where agent users browse and register servers |
> | Community posts (owner, last) | Launch: Show HN, Reddit, dev.to, LinkedIn |

## Phases

> [!TIP]
> - **Phase 1 - Discoverability, demo and landing page** (`phase-1/plan.md`) - Status: done 2026-12-15. Fix the npm/GitHub landing metadata and the links that break on npm, commit a completed demo run as proof, add a short demo recording, and publish a one-page landing website (GitHub Pages; no framework, no custom domain). Shippable alone: a linked visitor lands on the website, can judge CaseManager in 30 seconds and try it in one command, even with no posts or listings yet. Dependencies: none.
> - **Phase 2 - MCP registry listings** - Status: done 2026-12-15, feature closed by owner (remaining gates waived). List `casemanager-mcp` in the MCP registries agent users actually browse, each listing linking back to the website and the fixed npm/GitHub surfaces. Shippable alone: registries keep sending clicks after launch day, independent of any post. Dependencies: Phase 1 (listings must link to the live website, working metadata and the demo). Outcome: Official Registry and Glama live at 0.5.1, awesome-list PR and GitHub onboarding pending volunteer/manual review, Smithery blocked (service shut down 2026-10-31) and Docker Catalog submission skipped by owner. Phase 2 artefacts removed at close (in git history).
> - **Phase 3 - Public launch posts** - Status: closed 2026-12-15 by owner decision, no posts made - see how the Phase 2 listings land first. Owner posts, in sequence, to Hacker News, Reddit QA/agent communities, dev.to and LinkedIn, linking to Phase 2 listings; feedback triaged into issues and `docs/LESSONS.md`. Shippable alone: it is the launch event the earlier phases exist to convert. Dependencies: Phases 1 and 2.

## Out of scope

> [!TIP]
> - Paid ads or sponsored listings - organic only, decided 2026-12-15.
> - Renaming the npm package to an unscoped name or any rebrand exercise.
> - A hosted or SaaS version; the pitch is the local, no-account tool as built.
> - New product features found during the pitch - logged as issues, not built mid-launch.
> - Translations, conference talks and media outreach.

## Owner actions

> [!TIP]
> - Approve this plan at GATE 1 and Phase 1 at its own GATE 1 (same session).
> - GitHub repo settings that live outside git: description, topics, social-preview image, and enabling GitHub Pages (Actions source) for the landing page.
> - Publish the Phase 1 npm release when its metadata lands (your npm account, your call).
> - Phase 2: create/submit accounts on each MCP registry.
> - Phase 3: publish the launch posts under your own name (the plan prepares drafts; you post).

## Recommendations

> [!TIP]
> - Approve Phase 1 as written in `phase-1/plan.md`.
> - Keep public posts last (Phase 3) - decided today, and it protects the launch from linking at broken npm pages.
> - Judge success by external projects with a committed `.casemanager/` run, not stars or install counts alone.

---

## For the agent — not owner-reviewed

Preserved conclusions, dated:

- 2026-12-15 - Primary audience is AI-agent/MCP developers first. Pitch angle: an agent drafts cases, executes command steps and records step-level evidence over MCP; the JSON diff is the review. Not a general "test management" pitch, and never lead with the words "case manager" alone - they read as legal/social-work software.
- 2026-12-15 - Owner will post publicly under their own name, but posting is the last phase. The agent prepares drafts and assets; the owner publishes.
- 2026-12-15 - No paid promotion.
- 2026-12-15 - Success measure: first external projects. An external project is a public repo not owned by the tool author containing a committed `.casemanager/` with at least one completed run. npm installs, registry clicks and stars are secondary signals only.

As-is facts the phases rely on (re-verify at each phase start):

- Published package is `@alexlaway/casemanager` 0.4.0 (`package.json:2-4`), Node >= 22 (`package.json:22-24`, `README.md:75`); one-command trial exists via `npx` (`README.md:81-85`).
- `npm pack --dry-run` on 2026-12-15 ships only `README.md`, `LICENSE`, `package.json` and `dist/` - `files` is `["dist"]` (`package.json:10-12`). README's relative links to `docs/images/*.png` (`README.md:7,51,63`) and `tutorial.md` (`README.md:81,101`) therefore break on the npm page while working on GitHub. Phase 1 fixes by absolute GitHub URLs, which replace the relative links; shipping the images/tutorial in the tarball was rejected as heavier and still fragile.
- `package.json` carries no `keywords`, `repository`, `homepage` or `bugs` fields (whole file, `package.json:1-38`) - npm/GitHub discoverability is currently description-only.
- Demo data exists but proves nothing yet: both tracked demo runs are pending with empty executions (`examples/demo-project/.casemanager/runs/2026-12-14t145236-e72f8e.json:5,53`). The root `.casemanager/` is local-only and gitignored (`.gitignore:8`), so the repo itself is not dogfood proof.
- MCP registration friction is documented and Windows-specific: the `cmd /c` shim (`tutorial.md:120`) and per-client config forms (`tutorial.md:88-122`) - Phase 2 listing copy must carry the global no-`--project` snippet, not project-specific paths.
- Remote is `github.com/laway/CaseManager`; no GitHub description/topics can be set from a commit - they are owner actions recorded in Phase 1.
- 2026-12-15 (GATE 1 feedback, revision 1) - Owner asked for a separate landing-page website. Added as Phase 1 T4: one static page in `site/`, published by a GitHub Actions Pages workflow (only `site/` is published; the `/docs` Pages source was rejected because it would expose internal `docs/pitch/` phase plans). No custom domain, framework, analytics or tracking in this phase.
- 2026-12-15 (GATE 1 feedback, revisions 2-4) - Demos are two separate recordings - a CLI demo and a TUI demo, each focused and usable alone on the completed demo run (CLI closes on the JSON diff) - captured on the owner's Linux laptop with asciinema-style tooling; the committed recording scripts/storyboards are run there by the owner and reviewed here. README embeds the TUI demo at the top and the CLI demo by the quick start; the website embeds both.

Phase outlines (detailed plans are written at each phase, after the previous gate):

- Phase 2 sketch: per-registry submission checklist (name, description, config snippet, links), owner creates accounts, agent verifies each live listing by fetching it back and running the published install path. Registry rules and approval lead times are unknown today - verify per registry at Phase 2 start; do not promise dates.
- Phase 3 sketch: 3-4 dated drafts (Show HN title/body with the 30-second demo first, Reddit QA and agent-community posts, dev.to article, LinkedIn), a posting sequence over days not minutes, a reply/triage rota note, and feedback written to issues plus `docs/LESSONS.md`. GATE 2 of Phase 3 is where external projects are counted.

Risks carried across phases: scoped npm name is hard to search and pass by word of mouth (every listing/post must link, never only name it); Node >= 22 is a real adoption filter to state plainly; a launch post that outruns a broken listing wastes the one shot - hence the phase order.
