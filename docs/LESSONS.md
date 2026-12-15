# Lessons

Decisions taken, options rejected and failures that cost time, each with its date and its consequence.

## 2026-12-15 · Pitch phase 1 - landing surfaces, demos and Confluence

- **README links are absolute GitHub URLs, not relative.** The npm tarball ships only `README.md`, `LICENSE`, `package.json` and `dist/` (`files: ["dist"]`), so relative links to `docs/images/*` and `tutorial.md` worked on GitHub but broke on the npm page. Consequence: if the repo is ever renamed or moved, these absolute URLs are what must be updated. Shipping the images and tutorial inside the tarball was rejected - heavier, and still fragile.
- **The landing site publishes only `site/` via the Pages Actions workflow.** The `/docs` publishing source was rejected because it would also expose internal `docs/pitch/` phase plans. Consequence: internal docs are never reachable through the published site, and everything public must live under `site/`.
- **Site JavaScript is progressive enhancement only.** The page first shipped with no JavaScript; the owner-approved redesign ("dull and ugly") allowed small JS (`site/main.js`: demo tabs, copy buttons, mobile menu, hero replay). Consequence: the page must stay complete with scripts off - demo panels all visible, no tablist/menu/copy controls.
- **The TUI demo recording must wait for the tmux resize before the TUI starts.** Starting it first produced a small first frame and a visible tmux status bar; the GIF had to be re-cut with ffmpeg from the GIF itself (trim, crop, hold last frame, poster from frame 1). Consequence: `demo-tui.cast` is unchanged, so re-rendering it with agg brings the defect back - a re-record waits for the resize.
- **Confluence destination for this repo (chosen by the owner 2026-12-15, at promotion; the repo had no `AGENTS.md` project constants to read).** Space `3AB`, root page `CaseManager` id `332627969` under the 3AB space home `276201581`, then feature -> phase -> artefact pages. Consequence: Phase 2 and Phase 3 promotions go under that page; ask again only if the owner moves it.
