# Markup in cases and steps - Phase 1

## Change log

| # | Change | Affected sections |
| --- | --- | --- |
| 1 | First submission - markup in case/step text and comments/notes for web and TUI | whole document |

> [!TIP]
> **Green**: confirmed by you. Not changed unless a later comment asks for it.

> [!NOTE]
> **Blue**: new or changed in this revision. Waiting for your 👍 or a comment.

Plain text: not read yet.

## Goal

Let authors add simple inline formatting to case text, step text, preconditions, notes and comments, so both the web UI and the TUI show it rendered rather than as raw markers, while storage stays plain committable JSON strings.

## Decisions already taken with the owner

- Syntax is a Markdown-like inline subset: `**bold**`, `*italic*`, `` `code` ``, `==highlight==` or `==color:text==`, `[label](url)`. Unknown or unmatched markup stays literal.
- Highlight colours are a named palette (`yellow`, `red`, `green`, `blue`, `cyan`, `magenta`) with a theme-default highlight; colours adapt per appearance so text stays readable.
- Markup applies to case text, step text, preconditions, notes (case/step) and comments/questions/issues/replies. Ids, commands, run titles, suite and tags stay literal.
- No schema change and no migration: markup is parsed at render time from the existing strings.

## Out of scope

- Block markup: headings, lists, tables, images, HTML tags.
- Arbitrary CSS/hex colours, fonts or sizes.
- Markup in CLI/MCP plain-text outputs, log records or stored JSON (stored as authored).

## Risks and owner decisions

- None blocking. The only visual choice is the exact colour shades; each front-end picks accessible light/dark pairs and the TUI keeps a fixed high-contrast palette independent of its 9 themes.

## Recommendations

- Fix now: markup in every field listed above so authored text never shows raw markers on either surface.
- Postpone: block markup and a syntax-help popover in the composer; add only if authors ask for structure.
- Product-owner decision: none left.

---

## For the agent - not owner-reviewed

### As-is / to-be

- As-is: every text field is a plain string rendered through `esc()` on the web and `wrapText()`/`truncate()` in the TUI. No markup parser exists.
- To-be: a shared grammar with two thin renderers (HTML on the web, Ink spans in the TUI), both fed by the same fixture table.

### Contract

`src/core/markup.ts` (new, pure, no dependencies):
- `MarkColor = 'yellow' | 'red' | 'green' | 'blue' | 'cyan' | 'magenta'`
- `MarkupSpan = { text: string; bold?: boolean; italic?: boolean; code?: boolean; mark?: MarkColor | 'default'; url?: string }`
- `parseMarkup(text: string): MarkupSpan[]` - non-nested inline grammar; unmatched markers stay literal; link schemes limited to `http:`, `https:`, `mailto:`.
- `markupPlainText(text: string): string` - visible text without markers.
- `wrapMarkup(text: string, width: number): MarkupSpan[][]` - word-wrap equivalent of `wrapText` over visible width, styles preserved per line.

Web (`src/web/page.ts` inline JS) mirrors the grammar with `markupHtml(text)` (escapes all text first, renders `<strong>`, `<em>`, `<code>`, `<mark class="mk mk-...">`, `<a href target="_blank" rel="noopener noreferrer">`) and `markupPlain(text)` for list previews/wrapping. CSS uses `light-dark(...)` pairs for the default and named marks.

TUI: `theme.ts` gains `MARK_STYLES` (background + foreground per colour, fixed accessible pairs). `app.tsx` renders spans with Ink `<Text>` props; links are underlined/coloured with OSC 8 hyperlink escape sequences around the label. Line-budget counts use `wrapMarkup` so highlighting never makes steps disappear.

### Touch map

| File | Change |
| --- | --- |
| `src/core/markup.ts` | new parser, plain-text and wrapping helpers |
| `src/web/page.ts` | `markupHtml`/`markupPlain`, CSS, replace `esc()` on in-scope fields |
| `src/tui/app.tsx` | render markup in case view, run case view, precondition lines, case/step notes, comment lines, list titles |
| `src/tui/theme.ts` | mark palette constants |
| `tests/markup.test.ts` | parser/wrap unit tests plus web HTML parity fixtures |
| `tests/web.test.ts`, `tests/tui.test.ts` (or new focused tests) | render assertions |
| `README.md`, `skills/casemanager/SKILL.md` | document syntax and supported fields |

### Tasks

- **T1 - Core markup parser and wrapping** (S, Depends on: none): add `src/core/markup.ts` with `parseMarkup`, `markupPlainText`, `wrapMarkup`; unit tests covering every construct, literal fallbacks, invalid URLs, HTML-special chars, multi-line and width wrapping.
- **T2 - Web rendering** (M, Depends on: T1): add `markupHtml`/`markupPlain` and mark CSS to `src/web/page.ts`; use them for case title, precondition text, step action, step expected, case/step notes, comment/question/issue texts and list titles; tests extract the inline functions from `WEB_PAGE` and check output plus escaping and link attributes.
- **T3 - TUI rendering** (M, Depends on: T1): add `MARK_STYLES` to `src/tui/theme.ts`; replace plain text rendering in the in-scope TUI fields with markup spans and update wrap/budget calculations; OSC 8 links; tests drive the TUI and assert rendered text without markers, bold/highlight ANSI, and link OSC 8 sequence.
- **T4 - Documentation** (XS, Depends on: T2, T3): add a short syntax section to `README.md` and the authoring guidance in `skills/casemanager/SKILL.md`.

```mermaid
graph LR
  T1 --> T2
  T1 --> T3
  T2 --> T4
  T3 --> T4
```

### Verification checklist

- `npm run build` and `npm run typecheck` pass.
- `npm test` passes, including new markup tests.
- Web page source has no unescaped user text in the new paths (markup parser escapes text and link labels, rejects non-http(s)/mailto URLs).
- TUI test output shows rendered text without `**`/`==`/brackets and includes ANSI styling plus OSC 8 link for links.
- Existing tests for plain text, line budgets and themes stay green.

### Remaining risks

- Web and TUI parsers are separate implementations (inline JS vs TS) and could drift; shared fixtures in `tests/markup.test.ts` assert the same grammar cases against both.
- OSC 8 links are ignored by terminals without support; the label still reads normally.

## Evidence

- `src/core/types.ts:47` - `CaseStepSchema` stores `action`, `expected`, `command` as plain strings.
- `src/core/types.ts:116` - `TestCaseSchema` stores `title`, `preconditions`, `steps`.
- `src/core/types.ts:150` - `StepExecutionSchema` and `CaseExecutionSchema` (`:159`), `RunCaseSnapshotSchema` (`:169`), `RunCommentSchema` (`:183`) store notes and comment text as plain strings.
- `src/web/page.ts:381` - `esc()` is the only text-to-HTML path today.
- `src/web/page.ts:668` - `checkItem` renders precondition text; `:700` `stepBody` renders action/expected; `:723` step note; `:742` `caseHead` title; `:761` case note; `:788` comment/reply text; `:848` case list title.
- `src/tui/app.tsx:1358` - `renderPreconditionLine` renders precondition text; `:1573` `renderCaseViewBody` case definition; `:1741` `renderRunCaseBody` run case, notes, comments; `:1880` action wrap; `:1894` expected; `:1896` note.
- `src/tui/theme.ts:259` - `wrapText` is the current plain wrapper used for TUI layout budgets.
