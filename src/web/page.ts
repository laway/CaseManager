/**
 * The web UI page (AL-web): one self-contained HTML string served by
 * src/web/server.ts. Vanilla JS calls the JSON API under /api - no build
 * step, no extra dependency. Its own light/dark design (not the TUI themes):
 * a sidebar (Test runs, Test cases), a run page split into a case list and
 * the selected case, and hash routes (#/runs, #/runs/<run>/<case>,
 * #/cases/<case>) so the browser's back button works.
 * Client code deliberately avoids template literals so this file can hold
 * the page in one template string.
 */
export const WEB_PAGE = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>CaseManager</title>
<style>
:root{
  color-scheme:light dark;
  --bg:light-dark(#f6f7f9,#0d0f13);
  --surface:light-dark(#ffffff,#15181e);
  --surface-2:light-dark(#f2f4f7,#1b1f27);
  --hover:light-dark(#eef0f4,#20242d);
  --border:light-dark(#e2e5ea,#272c36);
  --border-strong:light-dark(#cdd2da,#3a404c);
  --text:light-dark(#1a1d23,#e7e9ee);
  --text-2:light-dark(#555d6c,#a2a9b5);
  --text-3:light-dark(#6b7280,#8a929e);
  --accent:light-dark(#1f6feb,#4f94ff);
  --accent-fg:light-dark(#ffffff,#0b1220);
  --accent-soft:color-mix(in srgb,var(--accent) 12%,transparent);
  --passed:light-dark(#1a7f37,#3fb950);
  --failed:light-dark(#cf222e,#f85149);
  --blocked:light-dark(#9a6700,#d29922);
  --skipped:light-dark(#6e7781,#8b949e);
  --pending:light-dark(#6e7781,#8b949e);
  --progress:light-dark(#0969da,#58a6ff);
  --radius:6px; --radius-lg:10px;
  --shadow:0 12px 32px rgba(0,0,0,.18);
  --font:ui-sans-serif,system-ui,-apple-system,"Segoe UI",Roboto,"Helvetica Neue",Arial,sans-serif;
  --mono:ui-monospace,SFMono-Regular,"Cascadia Mono",Consolas,"Liberation Mono",monospace;
}
:root[data-theme=light]{color-scheme:light}
:root[data-theme=dark]{color-scheme:dark}
*{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--text);font:14px/1.5 var(--font);-webkit-font-smoothing:antialiased}
a{color:var(--accent)}
h1{font-size:22px;font-weight:650;letter-spacing:-.01em;margin:0;line-height:1.3}
h2{font-size:18px;font-weight:600;margin:0;line-height:1.35}
h3{font-size:12px;font-weight:600;text-transform:uppercase;letter-spacing:.05em;color:var(--text-3);margin:0 0 10px;display:flex;align-items:center;gap:8px}
p{margin:0}
.mono{font-family:var(--mono);font-size:.92em}
.sub{color:var(--text-3);font-size:13px}
.spacer{flex:1}
.sr-only{position:absolute;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;clip:rect(0,0,0,0);white-space:nowrap;border:0}
:focus-visible{outline:2px solid var(--accent);outline-offset:2px}
svg{width:16px;height:16px;flex:none}

/* ---------- shell ---------- */
.app{display:grid;grid-template-columns:232px minmax(0,1fr);height:100vh}
.sidebar{background:var(--surface);border-right:1px solid var(--border);display:flex;flex-direction:column;gap:2px;padding:16px 12px;overflow:auto}
.brand{display:flex;align-items:center;gap:10px;font-weight:650;font-size:15px;padding:2px 8px}
.logo{width:26px;height:26px;border-radius:7px;background:var(--accent);color:var(--accent-fg);display:grid;place-items:center}
.project{padding:2px 8px 14px 44px;color:var(--text-3);font-size:12.5px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.nav{display:flex;flex-direction:column;gap:2px}
.nav-item{display:flex;align-items:center;gap:10px;padding:7px 10px;border-radius:var(--radius);color:var(--text-2);text-decoration:none;font-weight:500}
.nav-item:hover{background:var(--hover);color:var(--text)}
.nav-item[aria-current=page]{background:var(--accent-soft);color:var(--accent)}
.sidebar-foot{margin-top:auto;display:flex;flex-direction:column;gap:10px;padding:12px 4px 0}
.update{font-size:12.5px;color:var(--text-2);background:var(--accent-soft);border-radius:var(--radius);padding:6px 10px}
.executor{font-size:12.5px;color:var(--text-3);padding:0 6px}
.help-btn{justify-content:flex-start}
main{min-width:0;min-height:0;overflow:auto}
.page{max-width:1120px;margin:0 auto;padding:28px 32px 48px}
.page-split{max-width:none;height:100%;display:flex;flex-direction:column;padding:20px 24px 0}
.page-head{margin-bottom:20px}
.page-split .page-head{margin-bottom:16px}
.head-row{display:flex;align-items:flex-start;justify-content:space-between;gap:16px;flex-wrap:wrap}
.crumbs{display:flex;gap:6px;align-items:center;font-size:13px;color:var(--text-3);margin-bottom:4px}
.crumbs a{color:var(--text-2);text-decoration:none}
.crumbs a:hover{color:var(--accent);text-decoration:underline}
.meta{display:flex;align-items:center;flex-wrap:wrap;gap:6px 14px;margin-top:8px;color:var(--text-2);font-size:13px}
.head-bar{margin-top:14px;max-width:520px}

/* ---------- controls ---------- */
.btn{display:inline-flex;align-items:center;justify-content:center;gap:6px;font:inherit;font-size:13.5px;font-weight:500;line-height:20px;padding:6px 12px;border-radius:var(--radius);border:1px solid var(--border-strong);background:var(--surface);color:var(--text);cursor:pointer;white-space:nowrap;text-decoration:none}
.btn:hover{background:var(--hover)}
.btn[hidden]{display:none}
.btn-primary{background:var(--accent);border-color:var(--accent);color:var(--accent-fg)}
.btn-primary:hover{background:color-mix(in srgb,var(--accent) 86%,#000)}
.btn-ghost{background:transparent;border-color:transparent;color:var(--text-2)}
.btn-ghost:hover{background:var(--hover);color:var(--text)}
.btn-sm{padding:3px 9px;font-size:12.5px}
.btn .tone-ico{color:var(--tone)}
input,textarea{font:inherit;font-size:13.5px;color:var(--text);background:var(--surface);border:1px solid var(--border-strong);border-radius:var(--radius);padding:6px 10px}
input:focus,textarea:focus{outline:none;border-color:var(--accent);box-shadow:0 0 0 3px var(--accent-soft)}
textarea{resize:vertical}
::placeholder{color:var(--text-3)}
.seg{--tone:var(--accent);display:inline-flex;border:1px solid var(--border-strong);border-radius:var(--radius);overflow:hidden;background:var(--surface)}
.seg button{font:inherit;font-size:12.5px;font-weight:500;line-height:20px;padding:3px 10px;border:0;border-right:1px solid var(--border);background:transparent;color:var(--text-2);cursor:pointer}
.seg button:last-child{border-right:0}
.seg button:hover{background:var(--hover);color:var(--text)}
.seg button[aria-pressed=true]{color:var(--tone);background:color-mix(in srgb,var(--tone) 14%,transparent);font-weight:600}
.seg-full{display:flex}
.seg-full button{flex:1}

/* ---------- status ---------- */
.tone-passed{--tone:var(--passed)} .tone-failed{--tone:var(--failed)} .tone-blocked{--tone:var(--blocked)}
.tone-skipped{--tone:var(--skipped)} .tone-pending{--tone:var(--pending)} .tone-progress{--tone:var(--progress)}
.pill{display:inline-flex;align-items:center;gap:6px;padding:0 8px 0 7px;border-radius:999px;font-size:12px;font-weight:600;line-height:22px;white-space:nowrap;color:var(--tone);background:color-mix(in srgb,var(--tone) 13%,transparent)}
.dot{width:8px;height:8px;border-radius:50%;background:var(--tone);flex:none}
.tone-pending .dot,.tone-skipped .dot{background:transparent;box-shadow:inset 0 0 0 1.5px var(--tone)}
.bar{display:flex;height:6px;border-radius:999px;background:var(--surface-2);box-shadow:inset 0 0 0 1px var(--border);overflow:hidden}
.bar span{display:block;height:100%}
.bar .b-passed{background:var(--passed)} .bar .b-failed{background:var(--failed)}
.bar .b-blocked{background:var(--blocked)} .bar .b-skipped{background:var(--skipped)}
.chip{display:inline-block;font-size:12px;line-height:20px;padding:0 8px;border-radius:4px;background:var(--surface-2);border:1px solid var(--border);color:var(--text-2)}

/* ---------- runs table ---------- */
.card{background:var(--surface);border:1px solid var(--border);border-radius:var(--radius-lg)}
table.runs{width:100%;border-collapse:collapse}
.runs th{text-align:left;font-size:12px;font-weight:600;color:var(--text-3);padding:10px 16px;border-bottom:1px solid var(--border)}
.runs td{padding:12px 16px;border-bottom:1px solid var(--border);vertical-align:middle}
.runs tbody tr{position:relative}
.runs tbody tr:last-child td{border-bottom:0}
.runs tbody tr:hover{background:var(--hover)}
.row-link{color:var(--text);font-weight:600;text-decoration:none}
.row-link::after{content:"";position:absolute;inset:0}
.row-link:focus-visible{outline:none}
.runs tr:has(.row-link:focus-visible){outline:2px solid var(--accent);outline-offset:-2px}
.runs td.actions{position:relative;z-index:1;text-align:right;width:1%}
.progress-cell{display:flex;flex-direction:column;gap:6px;min-width:180px}

/* ---------- split view ---------- */
.split{flex:1;min-height:0;display:grid;grid-template-columns:minmax(260px,340px) minmax(0,1fr);background:var(--surface);border:1px solid var(--border);border-bottom:0;border-radius:var(--radius-lg) var(--radius-lg) 0 0;overflow:hidden}
.pane-list{border-right:1px solid var(--border);display:flex;flex-direction:column;min-height:0}
.pane-tools{padding:10px;border-bottom:1px solid var(--border)}
.search{position:relative}
.search svg{position:absolute;left:10px;top:50%;transform:translateY(-50%);color:var(--text-3);pointer-events:none}
.search input{width:100%;padding-left:32px}
.list{flex:1;overflow:auto;padding:6px}
.pane-detail{min-height:0;overflow:auto}
.item{display:flex;align-items:flex-start;gap:10px;padding:8px 10px;border-radius:var(--radius);color:var(--text);text-decoration:none}
.item:hover{background:var(--hover)}
.item[aria-current=page]{background:var(--accent-soft)}
.item .dot{margin-top:6px}
.item-body{flex:1;min-width:0}
.item-title{display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;font-weight:500;line-height:1.4}
.item-meta{display:block;font-size:12px;color:var(--text-3);margin-top:2px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.item-status{font-size:12px;font-weight:600;color:var(--tone);white-space:nowrap;margin-top:1px}
.item-overview{margin-bottom:4px;border-bottom:1px solid var(--border);border-radius:var(--radius) var(--radius) 0 0}
.group-label{display:flex;justify-content:space-between;font-size:11.5px;font-weight:600;text-transform:uppercase;letter-spacing:.05em;color:var(--text-3);padding:12px 10px 4px}
.list-empty{padding:16px 10px;color:var(--text-3);font-size:13px}
.back-mobile{display:none;margin-bottom:12px}
.detail{padding:24px 28px 56px;max-width:880px}
.detail-head .eyebrow{font-family:var(--mono);font-size:12.5px;color:var(--text-3);margin-bottom:2px}
.section{margin-top:28px}
.actionbar{display:flex;flex-wrap:wrap;gap:8px;margin-top:16px}
.callout{margin-top:16px;padding:10px 14px;border-radius:var(--radius);background:var(--surface-2);border:1px solid var(--border);color:var(--text-2);font-size:13.5px}
.callout.tone-failed,.callout.tone-blocked,.callout.tone-skipped,.callout.tone-passed{background:color-mix(in srgb,var(--tone) 8%,transparent);border-color:color-mix(in srgb,var(--tone) 30%,var(--border));color:var(--text);white-space:pre-wrap}
.muted-p{color:var(--text-3);font-size:13.5px}

/* ---------- overview ---------- */
.stats{display:grid;grid-template-columns:repeat(5,minmax(0,1fr));gap:1px;background:var(--border);border:1px solid var(--border);border-radius:var(--radius-lg);overflow:hidden;margin-top:16px}
.stat{background:var(--surface);padding:12px 14px}
.stat-n{font-size:22px;font-weight:600;line-height:1.2}
.stat-l{display:flex;align-items:center;gap:6px;font-size:12.5px;color:var(--text-2);margin-top:2px}
dl.facts{display:grid;grid-template-columns:max-content minmax(0,1fr);gap:6px 24px;margin:0;font-size:13.5px}
dl.facts dt{color:var(--text-3)}
dl.facts dd{margin:0;overflow-wrap:anywhere}

/* ---------- checklists ---------- */
.checklist{display:flex;flex-direction:column;border:1px solid var(--border);border-radius:var(--radius-lg);overflow:hidden;background:var(--surface)}
.check{display:flex;gap:12px;align-items:flex-start;width:100%;text-align:left;font:inherit;color:var(--text);background:transparent;border:0;border-bottom:1px solid var(--border);padding:10px 14px;cursor:pointer}
.check:last-child{border-bottom:0}
.check:hover{background:var(--hover)}
.check:focus-visible{outline-offset:-2px}
.box{width:18px;height:18px;border-radius:4px;border:1.5px solid var(--border-strong);display:grid;place-items:center;flex:none;margin-top:1px;color:transparent;background:var(--surface)}
.box svg{width:13px;height:13px;stroke-width:3}
.check[aria-checked=true] .box{background:var(--passed);border-color:var(--passed);color:#fff}
.check[aria-checked=true] .check-text{color:var(--text-2)}
.check-meta{display:block;font-size:12px;color:var(--text-3)}
ul.plain{margin:0;padding:0 0 0 18px;display:flex;flex-direction:column;gap:4px}

/* ---------- steps ---------- */
ol.steps{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:12px}
.step{background:var(--surface);border:1px solid var(--border);border-left:3px solid var(--tone);border-radius:var(--radius-lg);overflow:hidden}
.step.tone-pending{border-left-color:var(--border-strong)}
.step-body{display:grid;grid-template-columns:24px minmax(0,1fr) auto;gap:4px 12px;padding:14px 16px}
.step-num{width:24px;height:24px;border-radius:50%;background:var(--surface-2);color:var(--text-2);font-size:12px;font-weight:600;display:grid;place-items:center}
.step-action{font-weight:500;white-space:pre-wrap;overflow-wrap:anywhere;padding-top:1px}
.step-expected{color:var(--text-2);margin-top:4px;white-space:pre-wrap;overflow-wrap:anywhere}
/* ---------- inline markup ---------- */
.mk{border-radius:3px;padding:0 2px;color:var(--mk-fg);background:var(--mk-bg)}
.mk-default{--mk-bg:light-dark(#fff3b0,#5c4d00);--mk-fg:light-dark(#1a1d23,#fff7cc)}
.mk-yellow{--mk-bg:light-dark(#fde68a,#6b5a00);--mk-fg:light-dark(#1a1d23,#fde68a)}
.mk-red{--mk-bg:light-dark(#ffc1bc,#7a2622);--mk-fg:light-dark(#3b0a08,#ffd9d6)}
.mk-green{--mk-bg:light-dark(#b7e4a8,#265c22);--mk-fg:light-dark(#0b2b08,#d8f5cf)}
.mk-blue{--mk-bg:light-dark(#b6d4ff,#1f4178);--mk-fg:light-dark(#08214a,#d6e6ff)}
.mk-cyan{--mk-bg:light-dark(#a8e8e8,#14595c);--mk-fg:light-dark(#052b2c,#d3f5f5)}
.mk-magenta{--mk-bg:light-dark(#f2c0f5,#6b2a72);--mk-fg:light-dark(#3d0b42,#f8daf9)}
.mk-code{font-family:var(--mono);font-size:.92em;background:var(--surface-2);border:1px solid var(--border);padding:0 4px;border-radius:4px}
.mk-link{color:var(--accent);text-decoration:underline}
.label{font-size:11px;font-weight:600;text-transform:uppercase;letter-spacing:.05em;color:var(--text-3);margin-right:6px}
.step-extra{grid-column:2 / -1}
.step-body > .pill{align-self:start}
.step-time{font-size:12.5px;color:var(--text-3);margin-top:8px}
.foot-mark,.foot-note,.foot-talk{display:contents}
.note{margin-top:10px;padding:8px 12px;border-radius:var(--radius);background:color-mix(in srgb,var(--tone) 9%,transparent);font-size:13.5px;white-space:pre-wrap;overflow-wrap:anywhere}
.cmd{display:flex;align-items:center;gap:8px;margin-top:10px;background:var(--surface-2);border:1px solid var(--border);border-radius:var(--radius);padding:5px 5px 5px 12px}
.cmd code{flex:1;min-width:0;font-family:var(--mono);font-size:12.5px;white-space:pre-wrap;overflow-wrap:anywhere}
.cmd-last{display:flex;flex-wrap:wrap;align-items:center;gap:8px;margin-top:6px;font-size:12.5px;color:var(--text-2)}
.step-foot{display:flex;flex-wrap:wrap;align-items:center;gap:8px;padding:8px 12px 8px 16px;border-top:1px solid var(--border);background:var(--surface-2)}
.step-foot input{flex:1 1 180px;min-width:0;padding:4px 10px;font-size:13px}

/* ---------- comments ---------- */
.count{font-size:11.5px;font-weight:600;color:var(--text-2);background:var(--surface-2);border:1px solid var(--border);border-radius:999px;padding:0 7px;letter-spacing:0}
.threads{display:flex;flex-direction:column;gap:10px}
.thread{background:var(--surface);border:1px solid var(--border);border-radius:var(--radius-lg);padding:12px 14px}
.thread-head{display:flex;align-items:center;flex-wrap:wrap;gap:8px;font-size:13px}
.avatar{width:24px;height:24px;border-radius:50%;background:var(--surface-2);border:1px solid var(--border);color:var(--text-2);font-size:11px;font-weight:600;display:grid;place-items:center;text-transform:uppercase;flex:none}
.author{font-weight:600}
.kind{font-size:11.5px;font-weight:600;padding:0 6px;border-radius:4px;line-height:20px;background:var(--surface-2);color:var(--text-2)}
.kind-question{background:var(--accent-soft);color:var(--accent)}
.kind-issue{color:var(--failed);background:color-mix(in srgb,var(--failed) 12%,transparent)}
.anchor{font-family:var(--mono);font-size:12px;color:var(--text-2);text-decoration:none}
a.anchor:hover{color:var(--accent);text-decoration:underline}
.thread-text{margin:6px 0 0 32px;white-space:pre-wrap;overflow-wrap:anywhere}
.replies{margin:10px 0 0 32px;padding-left:12px;border-left:2px solid var(--border);display:flex;flex-direction:column;gap:8px}
.reply{border-radius:var(--radius);padding:4px 6px}
.reply .thread-text{margin-left:32px}
.thread-actions{display:flex;gap:4px;margin:6px 0 0 26px}
.step-comments{padding:0 16px 14px 52px}
.step-comments .thread{background:var(--surface-2)}
.waiting{display:inline-flex;align-items:center;gap:6px;font-size:12px;font-weight:600;color:var(--blocked)}
.composer{margin-top:12px;border:1px solid var(--border-strong);border-radius:var(--radius-lg);background:var(--surface);overflow:hidden}
.composer:focus-within{border-color:var(--accent);box-shadow:0 0 0 3px var(--accent-soft)}
.composer textarea{display:block;width:100%;min-height:76px;border:0;border-radius:0;padding:10px 12px;box-shadow:none}
.composer-actions{display:flex;justify-content:flex-end;gap:8px;padding:8px;border-top:1px solid var(--border);background:var(--surface-2)}
.spinner{display:inline-block;width:12px;height:12px;border:2px solid currentColor;border-top-color:transparent;border-radius:50%;animation:cm-spin .8s linear infinite;flex:none}
@keyframes cm-spin{to{transform:rotate(360deg)}}
.reply-new{animation:cm-arrive 5s ease-out 1 both}
@keyframes cm-arrive{0%{background:color-mix(in srgb,var(--passed) 28%,transparent)}100%{background:transparent}}
@media (prefers-reduced-motion:reduce){.spinner,.reply-new{animation:none}}

/* ---------- empty, error, modal ---------- */
.empty{text-align:center;padding:64px 24px;color:var(--text-2)}
.empty h2{color:var(--text);font-size:16px;margin-bottom:6px}
.empty p{margin:0 auto 16px;max-width:420px}
#errorBar{position:fixed;top:16px;right:16px;z-index:60;max-width:440px;display:flex;gap:10px;align-items:flex-start;background:var(--surface);border:1px solid var(--border);border-left:3px solid var(--failed);border-radius:var(--radius-lg);padding:10px 8px 10px 14px;box-shadow:var(--shadow)}
#errorBar[hidden]{display:none}
#errorText{flex:1;padding-top:3px;overflow-wrap:anywhere}
#modalOverlay{position:fixed;inset:0;z-index:50;background:rgba(10,12,16,.45);display:flex;align-items:flex-start;justify-content:center;padding:10vh 16px 16px}
#modalOverlay[hidden]{display:none}
#modalCard{background:var(--surface);border:1px solid var(--border);border-radius:12px;box-shadow:var(--shadow);width:100%;max-width:520px;max-height:80vh;display:flex;flex-direction:column}
#modalCard.wide{max-width:880px}
#modalTitle{font-size:16px;padding:18px 20px 0}
#modalBody{padding:12px 20px 4px;overflow:auto}
#modalBody p{margin-bottom:10px}
.modal-foot{display:flex;justify-content:flex-end;gap:8px;padding:12px 20px 18px}
.modal-foot[hidden]{display:none}
.field{display:flex;flex-direction:column;gap:6px;margin-bottom:14px}
.field label{font-size:13px;font-weight:500}
.field input,.field textarea{width:100%}
.hint{font-size:12.5px;color:var(--text-3)}
pre.output{margin:10px 0 0;background:var(--surface-2);border:1px solid var(--border);border-radius:var(--radius);padding:12px 14px;font:12.5px/1.5 var(--mono);white-space:pre-wrap;overflow-wrap:anywhere;max-height:55vh;overflow:auto}
.running{display:flex;align-items:center;gap:10px;color:var(--text-2);padding:8px 0 14px}
.help h3{margin-top:16px}
.help ul{margin:0;padding-left:18px;display:flex;flex-direction:column;gap:4px}
kbd{font-family:var(--mono);font-size:12px;border:1px solid var(--border-strong);border-bottom-width:2px;border-radius:4px;padding:0 5px;background:var(--surface-2)}

/* ---------- responsive ---------- */
@media (max-width:960px){
  .page-split{height:auto;padding-bottom:32px}
  .split{display:block;border-bottom:1px solid var(--border);border-radius:var(--radius-lg)}
  .pane-list{border-right:0}
  .list{overflow:visible}
  .item-overview{display:none}
  .page-split:not(.has-selection) .pane-list{border-bottom:1px solid var(--border)}
  .has-selection .pane-list{display:none}
  .has-selection .back-mobile{display:inline-flex}
  .pane-detail{overflow:visible}
  .stats{grid-template-columns:repeat(auto-fit,minmax(96px,1fr))}
}
@media (max-width:720px){
  .app{grid-template-columns:1fr;grid-template-rows:auto 1fr;height:auto;min-height:100vh}
  /* One slim, sticky top bar: logo, nav, appearance, help icon. */
  .sidebar{position:sticky;top:0;z-index:10;flex-direction:row;flex-wrap:nowrap;align-items:center;gap:6px;padding:6px 10px;border-right:0;border-bottom:1px solid var(--border);overflow:visible}
  .brand{padding:0}
  .brand-name,.project,.executor,.update,.hide-sm{display:none}
  .nav{flex-direction:row}
  .nav-item{padding:5px 8px;white-space:nowrap}
  .nav-item svg{display:none}
  .sidebar-foot{flex-direction:row;align-items:center;gap:4px;margin:0 0 0 auto;padding:0}
  .sidebar-foot .seg button{padding:2px 7px}
  .help-btn{padding:4px 6px}
  main{overflow:visible}
  .page,.page-split{padding:14px 14px 32px}
  .page-head,.page-split .page-head{margin-bottom:12px}
  /* Title and its action share one row; the action shrinks to its icon. */
  .head-row{flex-wrap:nowrap;gap:10px}
  .head-row > div{min-width:0}
  h1{font-size:19px}
  .head-row > .btn{padding:6px 8px}
  .meta{margin-top:6px;gap:4px 10px}
  .head-bar{margin-top:10px}
  .detail{padding:16px 14px 40px}
  .actionbar{flex-wrap:nowrap;gap:6px}
  .actionbar .btn{flex:1 1 0;min-width:0;padding:6px 4px}
  .actionbar .tone-ico{display:none}
  /* Step footer: the note, the marks and Comment/Ask, each on its own row. */
  .step-foot{flex-direction:column;align-items:stretch;padding:8px 10px}
  .foot-mark,.foot-note,.foot-talk{display:flex;align-items:center;gap:6px}
  .foot-mark .seg{flex:1}
  .foot-mark .seg button{flex:1}
  .col-progress{display:none}
  .step-body{grid-template-columns:24px minmax(0,1fr)}
  .step-body > .pill{grid-column:2;justify-self:start}
  .thread-text,.replies,.reply .thread-text{margin-left:0}
  .thread-actions{margin-left:-6px}
  .step-comments{padding-left:16px}
}
</style>
</head>
<body>
<div class="app">
  <aside class="sidebar">
    <div class="brand"><span class="logo" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg></span><span class="brand-name">CaseManager</span></div>
    <div class="project" id="projName"></div>
    <nav class="nav" aria-label="Main">
      <a class="nav-item" id="navRuns" href="#/runs"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 6h11M9 12h11M9 18h11M4.5 6h.01M4.5 12h.01M4.5 18h.01"/></svg>Test runs</a>
      <a class="nav-item" id="navCases" href="#/cases"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="5" y="3" width="14" height="18" rx="2"/><path d="M9 8h6M9 12h6M9 16h4"/></svg>Test cases</a>
    </nav>
    <div class="sidebar-foot">
      <div id="updateNotice" class="update" hidden></div>
      <div id="executor" class="executor" hidden></div>
      <div class="seg seg-full" role="group" aria-label="Appearance">
        <button type="button" data-action="appearance" data-id="system" aria-pressed="true">Auto</button>
        <button type="button" data-action="appearance" data-id="light" aria-pressed="false">Light</button>
        <button type="button" data-action="appearance" data-id="dark" aria-pressed="false">Dark</button>
      </div>
      <button type="button" class="btn btn-ghost btn-sm help-btn" data-action="help" aria-label="Help"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M9.5 9.5a2.5 2.5 0 1 1 3.5 2.3c-.6.3-1 .8-1 1.5V14M12 17h.01"/></svg><span class="hide-sm">Help</span></button>
    </div>
  </aside>
  <main id="view"></main>
</div>
<div id="errorBar" role="alert" hidden>
  <span id="errorText"></span>
  <button type="button" class="btn btn-ghost btn-sm" data-action="dismiss-error" aria-label="Dismiss error"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg></button>
</div>
<div id="modalOverlay" hidden>
  <div id="modalCard" role="dialog" aria-modal="true" aria-labelledby="modalTitle">
    <h2 id="modalTitle"></h2>
    <div id="modalBody"></div>
    <div class="modal-foot" id="modalFoot">
      <button type="button" class="btn" id="modalCancel">Cancel</button>
      <button type="button" class="btn btn-primary" id="modalConfirm">Confirm</button>
    </div>
  </div>
</div>
<script>
(function () {
  'use strict';
  var META = null;
  var executor = '';
  var state = {
    route: { name: 'runs' }, runs: [], cases: null, run: null,
    runFilter: '', caseFilter: '', knownReplies: {}, fresh: {}, paintedRoute: ''
  };
  var STATUS = { pending: 'Pending', passed: 'Passed', failed: 'Failed', blocked: 'Blocked', skipped: 'Skipped' };
  var VERB = { passed: 'Pass', failed: 'Fail', blocked: 'Block', skipped: 'Skip' };
  var RUN_STATUS = { pending: 'Not started', 'in-progress': 'In progress', completed: 'Completed' };
  var RUN_TONE = { pending: 'pending', 'in-progress': 'progress', completed: 'passed' };
  var KIND = { comment: 'Comment', question: 'Question', issue: 'Issue' };
  var APPEARANCE_KEY = 'casemanager.web.appearance';
  var modal = { handler: null, opener: null };

  function svg(inner) {
    return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">' + inner + '</svg>';
  }
  var ICON = {
    plus: svg('<path d="M12 5v14M5 12h14"/>'),
    play: svg('<path d="M7 5l12 7-12 7z"/>'),
    search: svg('<circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/>'),
    back: svg('<path d="M15 18l-6-6 6-6"/>'),
    check: svg('<path d="M5 12.5l4.5 4.5L19 7.5"/>'),
    send: svg('<path d="M4 12l16-8-6 16-2.5-6.5z"/>'),
    copy: svg('<rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V5a2 2 0 0 1 2-2h10"/>')
  };

  function $(id) { return document.getElementById(id); }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (ch) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch];
    });
  }
  var MARK_COLORS = { yellow: 1, red: 1, green: 1, blue: 1, cyan: 1, magenta: 1 };
  var MARK_TICK = String.fromCharCode(96);
  function markupUrlOk(url) {
    var rest = url.indexOf('https://') === 0 ? url.slice(8) : url.indexOf('http://') === 0 ? url.slice(7) : url.indexOf('mailto:') === 0 ? url.slice(7) : '';
    if (!rest) return false;
    for (var i = 0; i < url.length; i++) {
      var c = url.charCodeAt(i);
      if (c <= 32 || c === 34 || c === 39 || c === 41 || c === 60 || c === 62) return false;
    }
    return true;
  }
  function markupSpans(text) {
    var s = String(text == null ? '' : text);
    var spans = [];
    var plain = '';
    function push(sp) {
      if (!sp.text) return;
      var last = spans[spans.length - 1];
      if (last && last.bold === sp.bold && last.italic === sp.italic && last.code === sp.code && last.mark === sp.mark && last.url === sp.url) last.text += sp.text;
      else spans.push(sp);
    }
    function flushPlain() { if (plain) { push({ text: plain }); plain = ''; } }
    var i = 0;
    while (i < s.length) {
      var ch = s.charAt(i);
      if (ch === '*' && s.charAt(i + 1) === '*') {
        var end = s.indexOf('**', i + 2);
        if (end > i + 2) { flushPlain(); push({ text: s.slice(i + 2, end), bold: true }); i = end + 2; continue; }
        plain += '**'; i += 2; continue;
      }
      if (ch === '*') {
        var endIt = s.indexOf('*', i + 1);
        if (endIt > i + 1) { flushPlain(); push({ text: s.slice(i + 1, endIt), italic: true }); i = endIt + 1; continue; }
        plain += '*'; i += 1; continue;
      }
      if (ch === MARK_TICK) {
        var endCode = s.indexOf(MARK_TICK, i + 1);
        if (endCode > i + 1) { flushPlain(); push({ text: s.slice(i + 1, endCode), code: true }); i = endCode + 1; continue; }
        plain += MARK_TICK; i += 1; continue;
      }
      if (ch === '=' && s.charAt(i + 1) === '=') {
        var endMark = s.indexOf('==', i + 2);
        if (endMark > i + 2) {
          var inner = s.slice(i + 2, endMark);
          var colon = inner.indexOf(':');
          if (colon >= 0) {
            var name = inner.slice(0, colon);
            var rest = inner.slice(colon + 1);
            if (MARK_COLORS[name] && rest) { flushPlain(); push({ text: rest, mark: name }); }
            else plain += s.slice(i, endMark + 2);
          } else {
            flushPlain(); push({ text: inner, mark: 'default' });
          }
          i = endMark + 2; continue;
        }
        plain += '=='; i += 2; continue;
      }
      if (ch === '[') {
        var closeLabel = s.indexOf(']', i + 1);
        if (closeLabel > i + 1 && s.charAt(closeLabel + 1) === '(') {
          var closeUrl = s.indexOf(')', closeLabel + 2);
          var label = s.slice(i + 1, closeLabel);
          var url = closeUrl > closeLabel + 2 ? s.slice(closeLabel + 2, closeUrl) : '';
          var nl = String.fromCharCode(10);
          if (label.indexOf(nl) < 0 && url.indexOf(nl) < 0 && markupUrlOk(url)) {
            flushPlain(); push({ text: label, url: url }); i = closeUrl + 1; continue;
          }
        }
        plain += '['; i += 1; continue;
      }
      plain += ch; i += 1;
    }
    flushPlain();
    return spans;
  }
  function markupHtml(text) {
    return markupSpans(text).map(function (sp) {
      var html = esc(sp.text);
      if (sp.url) html = '<a class="mk-link" href="' + esc(sp.url) + '" target="_blank" rel="noopener noreferrer">' + html + '</a>';
      if (sp.code) html = '<code class="mk-code">' + html + '</code>';
      if (sp.italic) html = '<em>' + html + '</em>';
      if (sp.bold) html = '<strong>' + html + '</strong>';
      if (sp.mark) html = '<mark class="mk mk-' + sp.mark + '">' + html + '</mark>';
      return html;
    }).join('');
  }
  function markupPlain(text) {
    return markupSpans(text).map(function (sp) { return sp.text; }).join('');
  }
  function showError(msg) {
    $('errorText').textContent = msg;
    $('errorBar').hidden = false;
  }
  function clearError() { $('errorBar').hidden = true; }
  function api(path, opts) {
    return fetch(path, opts || {}).then(function (res) {
      return res.text().then(function (text) {
        var body = text;
        try { body = JSON.parse(text); } catch (e) { /* HTML or plain text */ }
        if (!res.ok) {
          var msg = (body && body.error) || res.statusText || ('HTTP ' + res.status);
          throw new Error(msg);
        }
        return body;
      });
    });
  }
  function post(path, obj) {
    return api(path, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(obj || {})
    });
  }
  function enc(s) { return encodeURIComponent(s); }
  function runHref(runId, caseId) { return '#/runs/' + enc(runId) + (caseId ? '/' + enc(caseId) : ''); }
  function runApi(path) { return '/api/runs/' + enc(state.run.id) + (path || ''); }
  function projectNameOf(root) {
    var parts = String(root || '').split(/[\\\\/]/).filter(Boolean);
    return parts[parts.length - 1] || String(root || '');
  }
  function fmtDuration(ms) {
    var n = Math.max(0, Math.round(Number(ms) || 0));
    if (n < 1000) return n + 'ms';
    if (n < 60000) {
      var s = n / 1000;
      return (Math.round(s * 10) / 10) + 's';
    }
    var total = Math.floor(n / 1000);
    var m = Math.floor(total / 60);
    var sec = total % 60;
    if (m < 60) return sec ? m + 'm ' + sec + 's' : m + 'm';
    var h = Math.floor(m / 60);
    var rem = m % 60;
    return rem ? h + 'h ' + rem + 'm' : h + 'h';
  }
  function fmtDate(iso) {
    var d = new Date(iso);
    if (isNaN(d.getTime())) return String(iso || '');
    return d.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
  }
  function timingText(timing) {
    if (!timing) return '';
    if (timing.finishedAt == null || timing.durationMs == null) return 'running since ' + fmtDate(timing.startedAt);
    return fmtDuration(timing.durationMs);
  }
  function pill(tone, label) {
    return '<span class="pill tone-' + esc(tone) + '"><span class="dot" aria-hidden="true"></span>' + esc(label) + '</span>';
  }
  function statusPill(status) { return pill(status, STATUS[status] || status); }
  function runPill(status) { return pill(RUN_TONE[status] || 'pending', RUN_STATUS[status] || status); }
  function countsText(c, total) {
    var parts = [];
    ['passed', 'failed', 'blocked', 'skipped', 'pending'].forEach(function (k) { if (c[k]) parts.push(c[k] + ' ' + k); });
    return (parts.join(', ') || 'no results') + ' of ' + total;
  }
  function bar(c, total) {
    var html = '<div class="bar" role="img" aria-label="' + esc(countsText(c, total)) + '">';
    ['passed', 'failed', 'blocked', 'skipped'].forEach(function (k) {
      if (c[k]) html += '<span class="b-' + k + '" style="width:' + (100 * c[k] / (total || 1)) + '%"></span>';
    });
    return html + '</div>';
  }
  function emptyState(title, text, action) {
    return '<div class="empty" role="status"><h2>' + esc(title) + '</h2><p>' + esc(text) + '</p>' + (action || '') + '</div>';
  }
  function findSnap(caseId) {
    var found = null;
    state.run.cases.forEach(function (c) { if (c.caseId === caseId) found = c; });
    return found;
  }
  function execOf(caseId) { return state.run.executions[caseId] || null; }
  function keepEl(key) {
    var found = null;
    Array.prototype.forEach.call(document.querySelectorAll('[data-keep]'), function (el) {
      if (el.getAttribute('data-keep') === key) found = el;
    });
    return found;
  }

  /* ---------- appearance ---------- */
  function loadAppearance() {
    try { return localStorage.getItem(APPEARANCE_KEY) || 'system'; } catch (e) { return 'system'; }
  }
  function applyAppearance(value) {
    if (value === 'light' || value === 'dark') document.documentElement.setAttribute('data-theme', value);
    else { value = 'system'; document.documentElement.removeAttribute('data-theme'); }
    Array.prototype.forEach.call(document.querySelectorAll('[data-action="appearance"]'), function (b) {
      b.setAttribute('aria-pressed', String(b.getAttribute('data-id') === value));
    });
    try { localStorage.setItem(APPEARANCE_KEY, value); } catch (e) { /* private mode */ }
  }

  /* ---------- modal ---------- */
  function openModal(o) {
    var overlay = $('modalOverlay');
    if (overlay.hidden) modal.opener = document.activeElement;
    $('modalCard').className = o.wide ? 'wide' : '';
    $('modalTitle').textContent = o.title;
    $('modalBody').innerHTML = o.body || '';
    $('modalFoot').hidden = !!o.busy;
    $('modalConfirm').hidden = !o.confirmLabel;
    $('modalConfirm').textContent = o.confirmLabel || '';
    $('modalCancel').textContent = o.confirmLabel ? 'Cancel' : 'Close';
    modal.handler = o.handler || null;
    overlay.hidden = false;
    var first = $('modalBody').querySelector('input,textarea:not([readonly])');
    if (first) first.focus();
    else if (!o.busy) (o.confirmLabel ? $('modalConfirm') : $('modalCancel')).focus();
  }
  function closeModal() {
    $('modalOverlay').hidden = true;
    modal.handler = null;
    var back = modal.opener;
    modal.opener = null;
    if (back && document.body.contains(back) && back.focus) back.focus();
  }
  function confirmModal() {
    var handler = modal.handler;
    closeModal();
    if (handler) {
      var r = handler();
      if (r && r.catch) r.catch(function (err) { showError(err.message); });
    }
  }
  $('modalCancel').addEventListener('click', closeModal);
  $('modalConfirm').addEventListener('click', confirmModal);
  $('modalOverlay').addEventListener('mousedown', function (ev) { if (ev.target === ev.currentTarget) closeModal(); });
  document.addEventListener('keydown', function (ev) {
    var open = !$('modalOverlay').hidden;
    if (open && ev.key === 'Escape') { ev.preventDefault(); closeModal(); return; }
    if (open && ev.key === 'Enter' && ev.target.tagName === 'INPUT' && $('modalBody').contains(ev.target) && modal.handler) {
      ev.preventDefault(); confirmModal(); return;
    }
    if (open && ev.key === 'Tab') {
      var items = Array.prototype.filter.call($('modalCard').querySelectorAll('button,input,textarea,a[href]'), function (el) { return !el.hidden && el.offsetParent !== null; });
      if (!items.length) return;
      var firstEl = items[0], lastEl = items[items.length - 1];
      if (ev.shiftKey && document.activeElement === firstEl) { ev.preventDefault(); lastEl.focus(); }
      else if (!ev.shiftKey && document.activeElement === lastEl) { ev.preventDefault(); firstEl.focus(); }
      return;
    }
    var tag = ev.target.tagName;
    if (!open && ev.key === '/' && tag !== 'INPUT' && tag !== 'TEXTAREA') {
      var search = document.querySelector('#view input[type=search]');
      if (search) { ev.preventDefault(); search.focus(); search.select(); }
    }
  });

  /* ---------- painting: keeps typed text, focus and scroll across re-renders ---------- */
  function focusSelector(el, root) {
    if (!el || el === root || !root.contains(el)) return null;
    if (el.id) return '#' + CSS.escape(el.id);
    var k = el.getAttribute('data-keep');
    if (k) return '[data-keep="' + CSS.escape(k) + '"]';
    var href = el.getAttribute('href');
    if (href) return 'a[href="' + CSS.escape(href) + '"]';
    var a = el.getAttribute('data-action');
    if (!a) return null;
    var sel = '[data-action="' + CSS.escape(a) + '"]';
    ['data-id', 'data-status', 'data-kind', 'data-case'].forEach(function (n) {
      var v = el.getAttribute(n);
      if (v != null) sel += '[' + n + '="' + CSS.escape(v) + '"]';
    });
    return sel;
  }
  function paint(html) {
    var view = $('view');
    var keep = {};
    var scroll = {};
    Array.prototype.forEach.call(view.querySelectorAll('[data-keep]'), function (el) { if (el.value) keep[el.getAttribute('data-keep')] = el.value; });
    Array.prototype.forEach.call(view.querySelectorAll('[data-scroll]'), function (el) { scroll[el.getAttribute('data-scroll')] = el.scrollTop; });
    var active = document.activeElement;
    var focusSel = focusSelector(active, view);
    var selStart = active && typeof active.selectionStart === 'number' ? active.selectionStart : null;
    var selEnd = active && typeof active.selectionEnd === 'number' ? active.selectionEnd : null;
    var routeKey = location.hash;
    var mainTop = state.paintedRoute === routeKey ? view.scrollTop : 0;

    view.innerHTML = html;

    Array.prototype.forEach.call(view.querySelectorAll('[data-keep]'), function (el) {
      var v = keep[el.getAttribute('data-keep')];
      if (v != null) el.value = v;
    });
    Array.prototype.forEach.call(view.querySelectorAll('[data-scroll]'), function (el) {
      var v = scroll[el.getAttribute('data-scroll')];
      if (v != null) el.scrollTop = v;
    });
    view.scrollTop = mainTop;
    state.paintedRoute = routeKey;
    if (focusSel) {
      var target = view.querySelector(focusSel);
      if (target) {
        target.focus({ preventScroll: true });
        if (selStart != null && typeof target.setSelectionRange === 'function') {
          try { target.setSelectionRange(selStart, selEnd); } catch (e) { /* not a text field */ }
        }
      }
    }
  }

  /* ---------- runs list ---------- */
  function viewRuns() {
    var n = state.runs.length;
    var html = '<div class="page"><header class="page-head"><div class="head-row"><div><h1>Test runs</h1>'
      + '<p class="sub">' + (n ? n + (n === 1 ? ' run' : ' runs') + ', newest first' : 'Nothing has been run yet') + '</p></div>'
      + '<button type="button" class="btn btn-primary" data-action="new-run">' + ICON.plus + 'New run</button></div></header>';
    if (!n) {
      html += '<div class="card">' + emptyState('No runs yet', 'A run takes every test case in the project so you can work through them and record results. You can also create one with casemanager run create.',
        '<button type="button" class="btn btn-primary" data-action="new-run">' + ICON.plus + 'New run</button>') + '</div>';
      return html + '</div>';
    }
    html += '<div class="card"><table class="runs"><thead><tr><th scope="col">Run</th><th scope="col">Status</th><th scope="col" class="col-progress">Progress</th><th scope="col"><span class="sr-only">Actions</span></th></tr></thead><tbody>';
    state.runs.forEach(function (s) {
      var c = s.counts;
      var issues = [];
      if (c.failed) issues.push(c.failed + ' failed');
      if (c.blocked) issues.push(c.blocked + ' blocked');
      html += '<tr><td><a class="row-link" href="' + runHref(s.runId) + '">' + esc(s.title) + '</a><div class="sub mono">' + esc(s.runId) + '</div></td>'
        + '<td>' + runPill(s.status) + '</td>'
        + '<td class="col-progress"><div class="progress-cell">' + bar(c, s.totalCases)
        + '<span class="sub">' + c.passed + ' of ' + s.totalCases + ' passed' + (issues.length ? ', ' + issues.join(', ') : '') + '</span></div></td>'
        + '<td class="actions"><button type="button" class="btn btn-ghost btn-sm" data-action="duplicate-run" data-id="' + esc(s.runId) + '" aria-label="Duplicate run ' + esc(s.title) + '">' + ICON.copy + 'Duplicate</button></td></tr>';
    });
    return html + '</tbody></table></div></div>';
  }

  /* ---------- one run ---------- */
  function runCasesHtml() {
    var run = state.run;
    var cur = state.route.caseId;
    var q = state.runFilter.toLowerCase();
    var list = run.cases.filter(function (s) {
      return !q || (s.caseId + ' ' + s.titleSnapshot + ' ' + s.suite + ' ' + s.tags.join(' ')).toLowerCase().indexOf(q) >= 0;
    });
    var html = '<a class="item item-overview" href="' + runHref(run.id) + '"' + (cur ? '' : ' aria-current="page"') + '>'
      + '<span class="item-body"><span class="item-title">Overview</span><span class="item-meta">Setup, results and comments</span></span></a>';
    if (!list.length) html += '<p class="list-empty">No cases match "' + esc(state.runFilter) + '".</p>';
    list.forEach(function (s) {
      var ex = execOf(s.caseId);
      var pre = s.preconditions || [];
      var done = pre.filter(function (p) { return ex && ex.preconditions && ex.preconditions[p.id]; }).length;
      html += '<a class="item tone-' + esc(s.derivedStatus) + '" href="' + runHref(run.id, s.caseId) + '"' + (cur === s.caseId ? ' aria-current="page"' : '') + '>'
        + '<span class="dot" aria-hidden="true"></span><span class="item-body"><span class="item-title">' + markupHtml(s.titleSnapshot) + '</span>'
        + '<span class="item-meta"><span class="mono">' + esc(s.caseId) + '</span> ' + esc(s.suite) + (pre.length ? ', setup ' + done + '/' + pre.length : '') + '</span></span>'
        + '<span class="item-status">' + esc(STATUS[s.derivedStatus] || s.derivedStatus) + '</span></a>';
    });
    return html;
  }

  function viewRun() {
    var run = state.run;
    var caseId = state.route.caseId;
    var snap = caseId ? findSnap(caseId) : null;
    var html = '<div class="page page-split' + (snap ? ' has-selection' : '') + '"><header class="page-head">'
      + '<nav class="crumbs" aria-label="Breadcrumb"><a href="#/runs">Test runs</a><span aria-hidden="true">/</span><span class="mono">' + esc(run.id) + '</span></nav>'
      + '<div class="head-row"><div><h1>' + esc(run.title) + '</h1><div class="meta">' + runPill(run.status)
      + '<span>' + esc(countsText(run.summary.counts, run.summary.totalCases)) + '</span>'
      + (run.timing ? '<span>Time ' + esc(timingText(run.timing)) + '</span>' : '') + '</div></div>'
      + '<button type="button" class="btn" data-action="handoff" aria-label="Send to agent">' + ICON.send + '<span class="hide-sm">Send to agent</span></button></div>'
      + '<div class="head-bar">' + bar(run.summary.counts, run.summary.totalCases) + '</div></header>'
      + '<div class="split"><section class="pane-list" aria-label="Cases in this run">'
      + '<div class="pane-tools"><div class="search">' + ICON.search + '<input type="search" id="runSearch" value="' + esc(state.runFilter) + '" placeholder="Filter cases" aria-label="Filter cases" autocomplete="off"></div></div>'
      + '<nav class="list" id="caseList" data-scroll="list:' + esc(run.id) + '" aria-label="Cases">' + runCasesHtml() + '</nav></section>'
      + '<section class="pane-detail" data-scroll="detail:' + esc(caseId || '') + '" aria-label="' + (snap ? 'Case ' + esc(snap.caseId) : 'Run overview') + '">';
    if (caseId && !snap) html += '<div class="detail">' + emptyState('Case not in this run', caseId + ' is not part of this run.', '<a class="btn" href="' + runHref(run.id) + '">Back to overview</a>') + '</div>';
    else html += snap ? caseDetailHtml(snap) : overviewHtml();
    return html + '</section></div></div>';
  }

  function checkItem(action, p, check) {
    var meta = p.id + (check && check.checkedBy ? ', checked by ' + check.checkedBy : '');
    return '<button type="button" class="check" role="checkbox" aria-checked="' + (check ? 'true' : 'false') + '" data-action="' + action + '" data-id="' + esc(p.id) + '">'
      + '<span class="box">' + ICON.check + '</span><span class="check-text">' + markupHtml(p.text) + '<span class="check-meta">' + esc(meta) + '</span></span></button>';
  }

  function overviewHtml() {
    var run = state.run;
    var c = run.summary.counts;
    var html = '<div class="detail"><h2>Overview</h2><div class="stats">';
    ['passed', 'failed', 'blocked', 'skipped', 'pending'].forEach(function (k) {
      html += '<div class="stat tone-' + k + '"><div class="stat-n">' + c[k] + '</div><div class="stat-l"><span class="dot" aria-hidden="true"></span>' + STATUS[k] + '</div></div>';
    });
    html += '</div>';
    if (run.preconditions && run.preconditions.length) {
      var done = run.preconditions.filter(function (p) { return run.preconditionChecks && run.preconditionChecks[p.id]; }).length;
      html += '<section class="section"><h3>Run setup <span class="count">' + done + '/' + run.preconditions.length + '</span></h3><div class="checklist">';
      run.preconditions.forEach(function (p) { html += checkItem('toggle-run-pre', p, run.preconditionChecks && run.preconditionChecks[p.id]); });
      html += '</div></section>';
    }
    html += '<section class="section"><h3>Details</h3><dl class="facts">'
      + '<dt>Run id</dt><dd class="mono">' + esc(run.id) + '</dd>'
      + '<dt>Created</dt><dd>' + esc(fmtDate(run.createdAt)) + '</dd>'
      + (run.finishedAt ? '<dt>Finished</dt><dd>' + esc(fmtDate(run.finishedAt)) + '</dd>' : '')
      + (run.timing ? '<dt>Time</dt><dd>' + esc(timingText(run.timing)) + '</dd>' : '')
      + (run.baseCommit ? '<dt>Base commit</dt><dd class="mono">' + esc(run.baseCommit) + '</dd>' : '')
      + '<dt>Cases</dt><dd>' + run.summary.totalCases + '</dd>'
      + '</dl></section>';
    html += commentsHtml(null);
    return html + '</div>';
  }

  function stepBody(step, index, right, extra) {
    return '<div class="step-body"><span class="step-num" aria-hidden="true">' + (index + 1) + '</span><div>'
      + '<div class="step-action"><span class="sr-only">Step ' + esc(step.id) + ': </span>' + markupHtml(step.action) + '</div>'
      + (step.expected ? '<div class="step-expected"><span class="label">Expected</span>' + markupHtml(step.expected) + '</div>' : '')
      + '</div>' + (right || '<span></span>')
      + (extra ? '<div class="step-extra">' + extra + '</div>' : '') + '</div>';
  }

  function runStepHtml(snap, step, index) {
    var ex = execOf(snap.caseId);
    var se = ex && ex.steps[step.id] ? ex.steps[step.id] : null;
    var st = se ? se.status : 'pending';
    var extra = '';
    if (step.command) {
      extra += '<div class="cmd"><code>' + esc(step.command) + '</code><button type="button" class="btn btn-sm" data-action="cmd-run" data-id="' + esc(step.id) + '">' + ICON.play + 'Run</button></div>';
      if (se && se.commandRun) {
        var cr = se.commandRun;
        var ok = !cr.timedOut && cr.exitCode === 0;
        extra += '<div class="cmd-last">' + pill(ok ? 'passed' : 'failed', cr.timedOut ? 'Timed out' : 'Exit ' + (cr.exitCode == null ? '-' : cr.exitCode))
          + '<span>' + esc(fmtDuration(cr.durationMs)) + ', ' + esc(fmtDate(cr.ranAt)) + '</span>'
          + '<button type="button" class="btn btn-ghost btn-sm" data-action="cmd-output" data-id="' + esc(step.id) + '">View output</button></div>';
      }
    }
    if (se && se.note) extra += '<div class="note">' + markupHtml(se.note) + '</div>';
    if (se && se.timing) extra += '<div class="step-time">Time ' + esc(timingText(se.timing)) + '</div>';
    var seg = '<div class="seg" role="group" aria-label="Mark step ' + esc(step.id) + '">';
    ['passed', 'failed', 'blocked', 'skipped'].forEach(function (s) {
      seg += '<button type="button" class="tone-' + s + '" data-action="step-mark" data-id="' + esc(step.id) + '" data-status="' + s + '" aria-pressed="' + (st === s) + '">' + VERB[s] + '</button>';
    });
    seg += '</div>';
    var foot = '<div class="step-foot"><div class="foot-note"><input type="text" data-keep="note:' + esc(state.run.id + ':' + snap.caseId + ':' + step.id) + '" placeholder="Note (optional, saved with the mark)" aria-label="Note for step ' + esc(step.id) + '">'
      + '</div><div class="foot-mark">' + seg
      + (st !== 'pending' ? '<button type="button" class="btn btn-ghost btn-sm" data-action="step-mark" data-id="' + esc(step.id) + '" data-status="pending">Reset</button>' : '')
      + '</div><div class="foot-talk">'
      + '<button type="button" class="btn btn-ghost btn-sm" data-action="comment-add" data-kind="comment" data-case="' + esc(snap.caseId) + '" data-step="' + esc(step.id) + '">Comment</button>'
      + '<button type="button" class="btn btn-ghost btn-sm" data-action="comment-add" data-kind="question" data-case="' + esc(snap.caseId) + '" data-step="' + esc(step.id) + '">Ask</button>'
      + '</div></div>';
    var all = state.run.comments || [];
    var threads = all.filter(function (c) { return !c.replyTo && c.caseId === snap.caseId && c.stepId === step.id; }).reverse();
    var talk = threads.length ? '<div class="step-comments"><div class="threads">' + threads.map(function (c) { return threadHtml(c, all, snap.caseId, true); }).join('') + '</div></div>' : '';
    return '<li class="step tone-' + esc(st) + '">' + stepBody(step, index, st === 'pending' ? '' : statusPill(st), extra) + talk + foot + '</li>';
  }

  function caseHead(id, title, suite, tags, extraMeta) {
    var chips = '<span class="chip">' + esc(suite) + '</span>';
    tags.forEach(function (t) { chips += '<span class="chip">#' + esc(t) + '</span>'; });
    return '<div class="detail-head"><div class="eyebrow">' + esc(id) + '</div><h2>' + markupHtml(title) + '</h2><div class="meta">' + (extraMeta || '') + chips + '</div></div>';
  }

  function caseDetailHtml(snap) {
    var run = state.run;
    var ex = execOf(snap.caseId);
    var html = '<div class="detail"><a class="btn btn-ghost btn-sm back-mobile" href="' + runHref(run.id) + '">' + ICON.back + 'All cases</a>'
      + caseHead(snap.caseId, snap.titleSnapshot, snap.suite, snap.tags,
        statusPill(snap.derivedStatus) + (ex && ex.timing ? '<span>Time ' + esc(timingText(ex.timing)) + '</span>' : ''));
    html += '<div class="actionbar" role="group" aria-label="Mark the whole case">'
      + '<button type="button" class="btn tone-passed" data-action="case-mark" data-id="' + esc(snap.caseId) + '" data-status="passed"><span class="tone-ico">' + ICON.check + '</span>Pass<span class="hide-sm"> case</span></button>'
      + '<button type="button" class="btn" data-action="case-mark" data-id="' + esc(snap.caseId) + '" data-status="failed">Fail<span class="hide-sm"> case</span></button>'
      + '<button type="button" class="btn" data-action="case-mark" data-id="' + esc(snap.caseId) + '" data-status="blocked">Block<span class="hide-sm"> case</span></button>'
      + '<button type="button" class="btn" data-action="case-mark" data-id="' + esc(snap.caseId) + '" data-status="skipped">Skip<span class="hide-sm"> case</span></button>'
      + (snap.derivedStatus !== 'pending' ? '<button type="button" class="btn btn-ghost" data-action="case-reset" data-id="' + esc(snap.caseId) + '">Reset</button>' : '')
      + '</div>';
    if (ex && ex.note) html += '<div class="callout tone-' + esc(snap.derivedStatus) + '"><span class="label">Case note</span>' + markupHtml(ex.note) + '</div>';
    var pre = snap.preconditions || [];
    if (pre.length) {
      var done = pre.filter(function (p) { return ex && ex.preconditions && ex.preconditions[p.id]; }).length;
      html += '<section class="section"><h3>Preconditions <span class="count">' + done + '/' + pre.length + '</span></h3><div class="checklist">';
      pre.forEach(function (p) { html += checkItem('toggle-case-pre', p, ex && ex.preconditions && ex.preconditions[p.id]); });
      html += '</div></section>';
    }
    html += '<section class="section"><h3>Steps <span class="count">' + snap.steps.length + '</span></h3><ol class="steps">';
    snap.steps.forEach(function (step, i) { html += runStepHtml(snap, step, i); });
    html += '</ol></section>';
    html += commentsHtml(snap.caseId);
    return html + '</div>';
  }

  /* Replies that appear after the first load of a run flash, then fade (the CSS animation runs ~5s). */
  function noteReplies(run) {
    var known = state.knownReplies[run.id];
    var next = {};
    (run.comments || []).forEach(function (c) {
      if (!c.replyTo) return;
      next[c.id] = true;
      if (known && !known[c.id]) state.fresh[c.id] = Date.now();
    });
    state.knownReplies[run.id] = next;
  }
  function avatar(name) { return '<span class="avatar" aria-hidden="true">' + esc((name || '?').charAt(0)) + '</span>'; }
  function threadHtml(c, all, caseId, inStep) {
    var replies = all.filter(function (r) { return r.replyTo === c.id; });
    var status = c.resolved ? pill('passed', 'Resolved')
      : replies.length ? pill('progress', 'Open')
        : '<span class="waiting"><span class="spinner" role="img" aria-label="waiting for an answer"></span>Waiting for an answer</span>';
    var anchor = '';
    if (!caseId && c.caseId) anchor = '<a class="anchor" href="' + runHref(state.run.id, c.caseId) + '">' + esc(c.caseId + (c.stepId ? ' / ' + c.stepId : '')) + '</a>';
    else if (c.stepId && !inStep) anchor = '<span class="anchor">step ' + esc(c.stepId) + '</span>';
    var html = '<article class="thread"><div class="thread-head">' + avatar(c.author) + '<span class="author">' + esc(c.author || 'Anonymous') + '</span>'
      + '<span class="kind kind-' + esc(c.kind) + '">' + esc(KIND[c.kind] || c.kind) + '</span>' + anchor
      + '<span class="sub" title="' + esc(c.createdAt) + '">' + esc(fmtDate(c.createdAt)) + '</span><span class="spacer"></span>' + status + '</div>'
      + '<div class="thread-text">' + markupHtml(c.text) + '</div>';
    if (replies.length) {
      html += '<div class="replies">';
      replies.forEach(function (r) {
        var age = state.fresh[r.id] ? Date.now() - state.fresh[r.id] : 99999;
        html += '<div class="reply' + (age < 5000 ? ' reply-new" style="animation-delay:-' + age + 'ms' : '') + '"><div class="thread-head">' + avatar(r.author)
          + '<span class="author">' + esc(r.author || 'Anonymous') + '</span><span class="sub" title="' + esc(r.createdAt) + '">' + esc(fmtDate(r.createdAt)) + '</span></div>'
          + '<div class="thread-text">' + markupHtml(r.text) + '</div></div>';
      });
      html += '</div>';
    }
    html += '<div class="thread-actions"><button type="button" class="btn btn-ghost btn-sm" data-action="comment-reply" data-id="' + esc(c.id) + '">Reply</button>'
      + '<button type="button" class="btn btn-ghost btn-sm" data-action="comment-resolve" data-id="' + esc(c.id) + '" data-resolved="' + (c.resolved ? 'false' : 'true') + '">' + (c.resolved ? 'Reopen' : 'Resolve') + '</button></div></article>';
    return html;
  }
  function commentsHtml(caseId) {
    var all = state.run.comments || [];
    /* Newest first (stored oldest first). On a case, step threads sit under their step instead. */
    var snap = caseId ? findSnap(caseId) : null;
    var onStep = function (c) { return !!(snap && c.stepId && snap.steps.some(function (s) { return s.id === c.stepId; })); };
    var top = all.filter(function (c) { return !c.replyTo && (caseId ? c.caseId === caseId && !onStep(c) : true); }).reverse();
    var html = '<section class="section"><h3>' + (caseId ? 'Comments on the case' : 'Comments and questions') + (top.length ? ' <span class="count">' + top.length + '</span>' : '') + '</h3>';
    if (!top.length) html += '<p class="muted-p">' + (caseId ? 'None on the case as a whole. Comments on a step appear under that step.' : 'Nothing yet. Leave a note for the team or ask the agent a question.') + '</p>';
    else html += '<div class="threads">' + top.map(function (c) { return threadHtml(c, all, caseId); }).join('') + '</div>';
    html += '<div class="composer"><textarea rows="3" data-keep="compose:' + esc(state.run.id + ':' + (caseId || '')) + '" placeholder="' + (caseId ? 'Comment on this case or ask a question' : 'Comment on this run or ask a question') + '" aria-label="New comment or question"></textarea>'
      + '<div class="composer-actions"><button type="button" class="btn" data-action="compose" data-kind="question" data-case="' + esc(caseId || '') + '">Ask question</button>'
      + '<button type="button" class="btn btn-primary" data-action="compose" data-kind="comment" data-case="' + esc(caseId || '') + '">Comment</button></div></div>';
    return html + '</section>';
  }

  /* ---------- test cases ---------- */
  function casesListHtml() {
    var cur = state.route.caseId;
    var q = state.caseFilter.toLowerCase();
    var list = state.cases.filter(function (c) {
      return !q || (c.id + ' ' + c.title + ' ' + c.suite + ' ' + c.tags.join(' ')).toLowerCase().indexOf(q) >= 0;
    });
    if (!list.length) return '<p class="list-empty">' + (state.cases.length ? 'No cases match "' + esc(state.caseFilter) + '".' : 'No test cases yet.') + '</p>';
    var groups = {};
    var order = [];
    list.forEach(function (c) {
      if (!groups[c.suite]) { groups[c.suite] = []; order.push(c.suite); }
      groups[c.suite].push(c);
    });
    var html = '';
    order.forEach(function (suite) {
      html += '<div class="group-label"><span>' + esc(suite) + '</span><span>' + groups[suite].length + '</span></div>';
      groups[suite].forEach(function (c) {
        html += '<a class="item" href="#/cases/' + enc(c.id) + '"' + (cur === c.id ? ' aria-current="page"' : '') + '><span class="item-body">'
          + '<span class="item-title">' + markupHtml(c.title) + '</span><span class="item-meta"><span class="mono">' + esc(c.id) + '</span> '
          + c.steps.length + (c.steps.length === 1 ? ' step' : ' steps') + (c.tags.length ? ', #' + esc(c.tags.join(' #')) : '') + '</span></span></a>';
      });
    });
    return html;
  }
  function caseDefHtml(c) {
    var html = '<div class="detail"><a class="btn btn-ghost btn-sm back-mobile" href="#/cases">' + ICON.back + 'All cases</a>'
      + caseHead(c.id, c.title, c.suite, c.tags, '');
    html += '<p class="callout">Read-only definition. To record results, open a run from Test runs.</p>';
    var pre = c.preconditions || [];
    if (pre.length) {
      html += '<section class="section"><h3>Preconditions</h3><ul class="plain">';
      pre.forEach(function (p) { html += '<li>' + markupHtml(p.text) + ' <span class="sub mono">' + esc(p.id) + '</span></li>'; });
      html += '</ul></section>';
    }
    html += '<section class="section"><h3>Steps <span class="count">' + c.steps.length + '</span></h3><ol class="steps">';
    c.steps.forEach(function (step, i) {
      html += '<li class="step tone-pending">' + stepBody(step, i, '', step.command ? '<div class="cmd"><code>' + esc(step.command) + '</code></div>' : '') + '</li>';
    });
    return html + '</ol></section></div>';
  }
  function viewCases() {
    var caseId = state.route.caseId;
    var c = null;
    state.cases.forEach(function (x) { if (x.id === caseId) c = x; });
    var html = '<div class="page page-split' + (caseId ? ' has-selection' : '') + '"><header class="page-head"><h1>Test cases</h1>'
      + '<p class="sub">' + state.cases.length + (state.cases.length === 1 ? ' case' : ' cases') + ' in ' + esc(projectNameOf(META.projectRoot)) + '</p></header>'
      + '<div class="split"><section class="pane-list" aria-label="Test cases">'
      + '<div class="pane-tools"><div class="search">' + ICON.search + '<input type="search" id="caseSearch" value="' + esc(state.caseFilter) + '" placeholder="Filter by id, title, suite or tag" aria-label="Filter test cases" autocomplete="off"></div></div>'
      + '<nav class="list" id="globalCaseList" data-scroll="cases" aria-label="Cases">' + casesListHtml() + '</nav></section>'
      + '<section class="pane-detail" data-scroll="def:' + esc(caseId || '') + '" aria-label="Case definition">';
    if (c) html += caseDefHtml(c);
    else if (caseId) html += '<div class="detail">' + emptyState('Case not found', caseId + ' does not exist in this project.', '<a class="btn" href="#/cases">All cases</a>') + '</div>';
    else html += emptyState('Select a case', 'Pick a test case on the left to read its preconditions and steps.', '');
    return html + '</section></div></div>';
  }

  /* ---------- routing ---------- */
  function parseHash() {
    var parts = location.hash.replace(/^#\\/?/, '').split('/').filter(Boolean).map(function (p) {
      try { return decodeURIComponent(p); } catch (e) { return p; }
    });
    if (parts[0] === 'cases') return { name: 'cases', caseId: parts[1] || null };
    if (parts[0] === 'runs' && parts[1]) return { name: 'run', runId: parts[1], caseId: parts[2] || null };
    return { name: 'runs' };
  }
  function loadRuns() { return api('/api/runs').then(function (runs) { state.runs = runs; }); }
  function loadCases() { return api('/api/cases').then(function (cases) { state.cases = cases; }); }
  function loadRun(id) {
    return api('/api/runs/' + enc(id)).then(function (run) { noteReplies(run); state.run = run; });
  }
  function render() {
    var r = state.route;
    var onCases = r.name === 'cases';
    $(onCases ? 'navCases' : 'navRuns').setAttribute('aria-current', 'page');
    $(onCases ? 'navRuns' : 'navCases').removeAttribute('aria-current');
    var title = 'Test runs';
    if (r.name === 'runs') paint(viewRuns());
    else if (r.name === 'cases') { paint(viewCases()); title = 'Test cases'; }
    else { paint(viewRun()); title = state.run.title; }
    document.title = title + ' - CaseManager';
  }
  function route(force) {
    var prev = state.route;
    var r = parseHash();
    state.route = r;
    var p;
    if (r.name === 'runs') p = loadRuns();
    else if (r.name === 'cases') p = state.cases && !force ? Promise.resolve() : loadCases();
    else {
      if (prev.runId !== r.runId) state.runFilter = '';
      p = state.run && state.run.id === r.runId && !force ? Promise.resolve() : loadRun(r.runId);
    }
    return p.then(render).catch(function (err) {
      showError(err.message);
      if (r.name === 'run') location.hash = '#/runs';
    });
  }
  function reloadRun() { return loadRun(state.run.id).then(render); }
  window.addEventListener('hashchange', function () { route(false); });

  /* ---------- actions ---------- */
  function markStep(stepId, status) {
    var caseId = state.route.caseId;
    var noteEl = keepEl('note:' + state.run.id + ':' + caseId + ':' + stepId);
    var note = noteEl ? noteEl.value : '';
    return post(runApi('/cases/' + enc(caseId) + '/steps/' + enc(stepId) + '/result'), {
      status: status, note: note, executor: executor
    }).then(function () {
      if (noteEl) noteEl.value = '';
      return reloadRun();
    });
  }
  function markCase(caseId, status, note) {
    return post(runApi('/cases/' + enc(caseId) + '/result'), {
      status: status, note: note || '', executor: executor
    }).then(reloadRun);
  }
  function confirmWholeCase(caseId, status) {
    var body = '<p>Every step of <span class="mono">' + esc(caseId) + '</span> is marked <b>' + esc(STATUS[status].toLowerCase()) + '</b>.</p>';
    if (status !== 'passed') body += '<div class="field"><label for="modalNote">Note</label><input type="text" id="modalNote" placeholder="What happened? (optional)"></div>';
    openModal({
      title: VERB[status] + ' the whole case?', body: body, confirmLabel: VERB[status] + ' case',
      handler: function () {
        var noteEl = $('modalNote');
        return markCase(caseId, status, noteEl ? noteEl.value : '');
      }
    });
  }
  function postComment(body) {
    body.author = executor;
    return post(runApi('/comments'), body).then(reloadRun);
  }
  function commentModal(title, body) {
    openModal({
      title: title, confirmLabel: 'Save',
      body: '<div class="field"><label for="modalText" class="sr-only">Text</label><textarea id="modalText" rows="4"></textarea></div>',
      handler: function () {
        var text = $('modalText').value.trim();
        if (!text) return Promise.resolve();
        body.text = text;
        return postComment(body);
      }
    });
  }
  function handoffFlow() {
    var runId = state.run.id;
    return post('/api/runs/' + enc(runId) + '/agent-request', {}).then(function () {
      return api('/api/runs/' + enc(runId) + '/handoff');
    }).then(function (r) {
      var done = function (msg) {
        openModal({
          title: 'Agent prompt', wide: true,
          body: '<p class="hint">' + esc(msg) + '</p><textarea readonly rows="14" class="mono" style="width:100%">' + esc(r.text) + '</textarea>'
        });
      };
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(r.text).then(function () { done('A listening agent has been notified, and the prompt is copied to your clipboard.'); }, function () { done('Copy the prompt below and paste it to your agent.'); });
      } else done('Copy the prompt below and paste it to your agent.');
    });
  }
  function showOutput(cr) {
    var ok = !cr.timedOut && cr.exitCode === 0;
    openModal({
      title: 'Command output', wide: true,
      body: '<div class="meta">' + pill(ok ? 'passed' : 'failed', cr.timedOut ? 'Timed out' : 'Exit ' + (cr.exitCode == null ? '-' : cr.exitCode))
        + '<span>' + esc(fmtDuration(cr.durationMs)) + '</span>' + (cr.outputTruncated ? '<span>Output truncated in the stored record</span>' : '') + '</div>'
        + '<pre class="output"><span class="sub">$ ' + esc(cr.command) + '</span>\\n' + esc(cr.output || '(no output)') + '</pre>'
        + '<p class="hint" style="margin-top:10px">Running a command never marks the step. Mark it yourself on the case.</p>'
    });
  }
  function runCommandFlow(stepId) {
    var caseId = state.route.caseId;
    var path = runApi('/cases/' + enc(caseId) + '/steps/' + enc(stepId) + '/command');
    return post(path, { confirm: false }).then(function (preview) {
      openModal({
        title: 'Run this command?', confirmLabel: 'Run command',
        body: '<pre class="output">' + esc(preview.command) + '</pre><p class="hint" style="margin-top:10px">Working directory: ' + esc(META.projectRoot) + '</p>',
        handler: function () {
          openModal({ title: 'Running command', busy: true, body: '<p class="running"><span class="spinner" aria-hidden="true"></span>Running. The output appears here when it finishes.</p>' });
          return post(path, { confirm: true, executor: executor }).then(function (outcome) {
            noteReplies(outcome.run);
            state.run = outcome.run;
            render();
            showOutput(outcome.commandRun);
          }, function (err) { closeModal(); throw err; });
        }
      });
    });
  }
  function helpHtml() {
    return '<div class="help">'
      + '<h3>Runs</h3><ul><li>A run takes every test case in the project. Open one to work through its cases.</li>'
      + '<li>The run Overview holds the setup checklist, the results and the comments on the whole run.</li>'
      + '<li>Duplicate a run to repeat it from scratch.</li></ul>'
      + '<h3>Cases</h3><ul><li>Tick the preconditions, then mark each step Pass, Fail, Block or Skip. A note you type is saved with the mark.</li>'
      + '<li>Mark the whole case from the buttons under its title.</li>'
      + '<li>Command steps run only after you confirm, never mark the step themselves, and refuse while preconditions are unchecked.</li></ul>'
      + '<h3>Comments and agents</h3><ul><li>Comment on a run, a case or a step, or ask a question. Reply and Resolve keep threads tidy.</li>'
      + '<li>Send to agent notifies a listening agent and copies a prompt that hands it the run.</li></ul>'
      + '<h3>Keyboard</h3><ul><li><kbd>/</kbd> focuses the filter. <kbd>Esc</kbd> closes a dialog. Back and Forward in the browser move between pages.</li></ul>'
      + '<p class="hint" style="margin-top:16px">Everything is saved to the .casemanager JSON files, and this page reloads live when they change elsewhere. Appearance is remembered in this browser.</p></div>';
  }

  document.addEventListener('input', function (ev) {
    var t = ev.target;
    if (t.id === 'runSearch') { state.runFilter = t.value; $('caseList').innerHTML = runCasesHtml(); }
    else if (t.id === 'caseSearch') { state.caseFilter = t.value; $('globalCaseList').innerHTML = casesListHtml(); }
  });

  document.addEventListener('click', function (ev) {
    var btn = ev.target.closest ? ev.target.closest('[data-action]') : null;
    if (!btn) return;
    var action = btn.getAttribute('data-action');
    var id = btn.getAttribute('data-id') || '';
    var p = null;
    try {
      if (action === 'appearance') applyAppearance(id);
      else if (action === 'help') openModal({ title: 'Help', body: helpHtml(), wide: true });
      else if (action === 'dismiss-error') clearError();
      else if (action === 'duplicate-run') {
        p = post('/api/runs/' + enc(id) + '/duplicate', {}).then(loadRuns).then(render);
      } else if (action === 'new-run') {
        openModal({
          title: 'New run', confirmLabel: 'Create run',
          body: '<div class="field"><label for="newRunTitle">Title</label><input type="text" id="newRunTitle" placeholder="Optional, for example Release smoke test"></div>'
            + '<div class="field"><label for="newRunPre">Run setup checklist</label><textarea id="newRunPre" rows="4" placeholder="Optional, one item per line"></textarea>'
            + '<span class="hint">The run includes every test case in the project.</span></div>',
          handler: function () {
            var title = $('newRunTitle') ? $('newRunTitle').value.trim() : '';
            var preText = $('newRunPre') ? $('newRunPre').value : '';
            var pre = preText.split('\\n').map(function (s) { return s.trim(); }).filter(Boolean);
            var payload = {};
            if (title) payload.title = title;
            if (pre.length) payload.preconditions = pre;
            return post('/api/runs', payload).then(function (run) { location.hash = runHref(run.id); });
          }
        });
      } else if (action === 'toggle-run-pre') {
        var check = state.run.preconditionChecks && state.run.preconditionChecks[id];
        p = post(runApi('/preconditions/' + enc(id)), { checked: !check, executor: executor }).then(reloadRun);
      } else if (action === 'toggle-case-pre') {
        var cid0 = state.route.caseId;
        var ex0 = execOf(cid0);
        var check2 = ex0 && ex0.preconditions && ex0.preconditions[id];
        p = post(runApi('/cases/' + enc(cid0) + '/preconditions/' + enc(id)), { checked: !check2, executor: executor }).then(reloadRun);
      } else if (action === 'step-mark') {
        p = markStep(id, btn.getAttribute('data-status'));
      } else if (action === 'case-mark') {
        confirmWholeCase(id, btn.getAttribute('data-status') || 'passed');
      } else if (action === 'case-reset') {
        p = markCase(id, 'pending', '');
      } else if (action === 'compose') {
        var box = btn.closest('.composer').querySelector('textarea');
        var text = box.value.trim();
        if (!text) { box.focus(); return; }
        var cid = btn.getAttribute('data-case');
        p = post(runApi('/comments'), { kind: btn.getAttribute('data-kind'), caseId: cid || undefined, text: text, author: executor })
          .then(function () { box.value = ''; return reloadRun(); });
      } else if (action === 'comment-add') {
        var sid = btn.getAttribute('data-step');
        var isQ = btn.getAttribute('data-kind') === 'question';
        commentModal((isQ ? 'Ask a question' : 'Add a comment') + (sid ? ' on step ' + sid : ''), { kind: btn.getAttribute('data-kind'), caseId: btn.getAttribute('data-case') || undefined, stepId: sid || undefined });
      } else if (action === 'comment-reply') {
        commentModal('Reply', { replyTo: id });
      } else if (action === 'comment-resolve') {
        p = post(runApi('/comments/' + enc(id) + '/resolve'), { resolved: btn.getAttribute('data-resolved') === 'true' }).then(reloadRun);
      } else if (action === 'handoff') {
        p = handoffFlow();
      } else if (action === 'cmd-run') {
        p = runCommandFlow(id);
      } else if (action === 'cmd-output') {
        var ex1 = execOf(state.route.caseId);
        var se1 = ex1 && ex1.steps[id];
        if (se1 && se1.commandRun) showOutput(se1.commandRun);
      }
    } catch (err) {
      showError(err.message);
      return;
    }
    if (p && p.catch) {
      clearError();
      p.catch(function (err) { showError(err.message); });
    }
  });

  /* ---------- init ---------- */
  function init() {
    applyAppearance(loadAppearance());
    return api('/api/meta').then(function (meta) {
      META = meta;
      executor = meta.executor || '';
      $('projName').textContent = projectNameOf(meta.projectRoot);
      $('projName').title = meta.projectRoot;
      if (executor) { $('executor').textContent = 'Recording as ' + executor; $('executor').hidden = false; }
      if (meta.update && meta.update.available && meta.update.latestVersion) {
        $('updateNotice').textContent = 'Version ' + meta.update.latestVersion + ' is available';
        $('updateNotice').hidden = false;
      }
      if (window.EventSource) {
        var es = new EventSource('/api/events');
        es.addEventListener('reload', function () { route(true); });
      }
      if (!location.hash) history.replaceState(null, '', '#/runs');
      return route(true);
    }).catch(function (err) { showError(err.message); });
  }
  init();
})();
</script>
</body>
</html>
`;
