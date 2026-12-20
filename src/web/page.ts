/**
 * The web UI page (AL-web): one self-contained HTML string served by
 * src/web/server.ts. Vanilla JS calls the JSON API under /api - no build
 * step, no extra dependency. Views mirror the TUI screens: Test Runs,
 * Test Cases, run cases, case detail, command output, help.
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
  --bg:#0a1120; --fg:#d7dee8; --heading:#22d3ee; --sel:#22d3ee; --border:#2b5fc7;
  --muted:#8a97a8; --cmd:#facc15; --warn:#facc15; --err:#f87171;
  --st-pending:gray; --st-passed:green; --st-failed:red; --st-blocked:yellow; --st-skipped:gray;
}
*{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--fg);font-family:ui-monospace,SFMono-Regular,Consolas,'Liberation Mono',monospace;font-size:15px;line-height:1.45}
body.compact{font-size:13px;line-height:1.3}
body.compact .project-line{display:none}
body.compact main{padding:8px}
header{display:flex;align-items:center;gap:12px;flex-wrap:wrap;padding:10px 16px;border-bottom:1px solid var(--border)}
body.compact header{padding:6px 10px}
.brand{color:var(--heading);font-weight:700}
.muted{color:var(--muted)}
button{font:inherit;background:transparent;color:var(--fg);border:1px solid var(--border);border-radius:4px;padding:4px 10px;cursor:pointer}
button:hover{border-color:var(--heading);color:var(--heading)}
button.primary{border-color:var(--heading);color:var(--heading);font-weight:700}
button.tab.active{background:var(--sel);color:var(--bg);font-weight:700;border-color:var(--sel)}
button:focus-visible,a:focus-visible,input:focus-visible,select:focus-visible{outline:2px solid var(--sel);outline-offset:1px}
input,select,textarea{font:inherit;background:transparent;color:var(--fg);border:1px solid var(--border);border-radius:4px;padding:4px 8px}
textarea{width:100%;min-height:64px}
select option{color:#111}
main{max-width:1150px;margin:0 auto;padding:18px 16px 40px}
h1{font-size:17px;color:var(--heading);margin:0 0 4px}
h2{font-size:15px;color:var(--heading);margin:16px 0 6px}
.row{display:flex;align-items:center;gap:10px;padding:6px 8px;border-radius:4px;flex-wrap:wrap}
.row:hover{background:rgba(127,127,127,.10)}
.tag{font-weight:700;white-space:nowrap}
.st-pending{color:var(--st-pending)} .st-passed{color:var(--st-passed)} .st-failed{color:var(--st-failed)}
.st-blocked{color:var(--st-blocked)} .st-skipped{color:var(--st-skipped)}
.field{margin-left:14px}
.field .k{color:var(--muted)}
.cmdtext{color:var(--cmd)}
.nowrap{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
body.wrap .nowrap{white-space:normal}
.step{border-top:1px solid rgba(127,127,127,.25);padding:10px 4px}
.spinner{display:inline-block;width:.9em;height:.9em;border:2px solid currentColor;border-top-color:transparent;border-radius:50%;animation:cm-spin .8s linear infinite;vertical-align:-2px;margin-right:6px}
@keyframes cm-spin{to{transform:rotate(360deg)}}
.reply-new{animation:cm-arrive 5s ease-out 1 both}
@keyframes cm-arrive{0%{background:rgba(46,160,67,.4)}7%{background:transparent}14%{background:rgba(46,160,67,.4)}21%{background:transparent}28%{background:rgba(46,160,67,.4)}35%{background:transparent}42%{background:rgba(46,160,67,.4)}100%{background:transparent}}
@media (prefers-reduced-motion:reduce){.spinner,.reply-new{animation:none}}
.step-actions{display:flex;gap:6px;flex-wrap:wrap;align-items:center;margin-top:6px}
.step-actions input{flex:1 1 160px}
.pre-line{font-weight:400}
.pre-line.checked{color:var(--st-passed)}
#errorBar{margin:0 16px 0;padding:8px 12px;border:1px solid var(--err);color:var(--err);border-radius:4px}
#modalOverlay{position:fixed;inset:0;background:rgba(0,0,0,.55);display:flex;align-items:center;justify-content:center;padding:16px}
#modalOverlay[hidden]{display:none}
#modalCard{background:var(--bg);border:1px solid var(--border);border-radius:6px;max-width:640px;width:100%;padding:18px}
#modalCard h2{margin-top:0}
.modal-btns{display:flex;gap:8px;justify-content:flex-end;margin-top:16px;flex-wrap:wrap}
pre.output{background:rgba(127,127,127,.12);padding:12px;border-radius:4px;white-space:pre-wrap;word-break:break-word;max-height:55vh;overflow:auto}
.exit-ok{color:var(--st-passed)} .exit-bad{color:var(--st-failed)}
.spacer{flex:1}
label.chk{display:inline-flex;gap:5px;align-items:center;cursor:pointer}
</style>
</head>
<body>
<header>
  <span class="brand">CaseManager</span>
  <span class="muted">- <span id="projName">?</span> - <span id="themeName">dark</span></span>
  <span id="updateNotice" class="muted" hidden></span>
  <span class="spacer"></span>
  <button type="button" id="tabRuns" class="tab active" data-action="tab-runs">Test Runs</button>
  <button type="button" id="tabCases" class="tab" data-action="tab-cases">Test Cases</button>
  <select id="themeSel" aria-label="Theme"></select>
  <label class="chk"><input type="checkbox" id="compactChk"> compact</label>
  <label class="chk"><input type="checkbox" id="wrapChk"> wrap</label>
  <button type="button" data-action="help" aria-label="Help">?</button>
  <button type="button" data-action="refresh">Refresh</button>
</header>
<div id="errorBar" hidden role="alert"></div>
<div id="helpPanel" hidden style="max-width:1150px;margin:0 auto;padding:12px 16px;border-bottom:1px solid var(--border)">
  <h2>Help</h2>
  <p>Test Runs: open a run, duplicate it, or start a new run from all cases (optional title and run-level setup items, one per line). Inside a run: tick run setup items, filter cases, open a case.</p>
  <p>Case detail: tick case preconditions, mark steps (pass/fail/block/skip/reset - fail and block store the note you typed), pass/fail/block/skip/reset the whole case (also from the case list), add comments and questions to a run or case (Reply and Resolve keep them tidy), copy an agent prompt that hands the run to an agent, and run command steps. Commands ask for confirmation first and never auto-mark a step; they refuse while preconditions are unchecked. Manual marks are not gated.</p>
  <p>Test Cases: filter cases and view a definition read-only. Display: the theme picker saves your pick to config.json, compact and wrap are session-only here, like the TUI keys c/w. Everything writes to the same .casemanager JSON files; this page reloads live when they change elsewhere.</p>
</div>
<main id="view" aria-live="polite"></main>
<div id="modalOverlay" hidden>
  <div id="modalCard" role="dialog" aria-modal="true" aria-labelledby="modalTitle">
    <h2 id="modalTitle"></h2>
    <div id="modalBody"></div>
    <div class="modal-btns">
      <button type="button" id="modalCancel">Cancel</button>
      <button type="button" id="modalConfirm" class="primary">Confirm</button>
    </div>
  </div>
</div>
<script>
(function () {
  'use strict';
  var META = null;
  var executor = '';
  var compactMode = 'auto';
  var state = {
    view: 'runs', runs: [], cases: [], run: null, currentCaseId: null,
    caseDef: null, lastCommandRun: null, runFilter: '', caseFilter: ''
  };
  var STATUS_LABELS = { pending: 'PEND', passed: 'PASS', failed: 'FAIL', blocked: 'BLOCK', skipped: 'SKIP' };
  var STATUS_SHAPES = { pending: '.', passed: '+', failed: 'x', blocked: '!', skipped: '-' };
  var RUN_SHAPES = { pending: '.', 'in-progress': '!', completed: '+' };
  var modalConfirmHandler = null;

  function $(id) { return document.getElementById(id); }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (ch) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch];
    });
  }
  function truncate(text, max) {
    var n = Math.max(10, max || 80);
    text = String(text == null ? '' : text);
    return text.length <= n ? text : text.slice(0, n - 3) + '...';
  }
  function showError(msg) {
    var el = $('errorBar');
    el.textContent = msg;
    el.hidden = false;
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
  function statusTag(status) {
    var label = STATUS_LABELS[status] || String(status).toUpperCase();
    var shape = STATUS_SHAPES[status] || '.';
    return '<span class="tag st-' + esc(status) + '">' + shape + ' [' + label + ']</span>';
  }
  function runStatusTag(status) {
    var shape = RUN_SHAPES[status] || '.';
    return '<span class="tag st-' + (status === 'completed' ? 'passed' : status === 'in-progress' ? 'blocked' : 'pending') + '">' + shape + ' [' + esc(status) + ']</span>';
  }
  function projectNameOf(root) {
    var parts = String(root || '').split(/[\\\\/]/).filter(Boolean);
    return parts[parts.length - 1] || String(root || '');
  }
  function setTab(which) {
    $('tabRuns').className = 'tab' + (which === 'runs' ? ' active' : '');
    $('tabCases').className = 'tab' + (which === 'cases' ? ' active' : '');
  }
  function projectLine() {
    var root = META ? META.projectRoot : '';
    return '<div class="muted project-line">Project: ' + esc(projectNameOf(root)) + ' (' + esc(root) + ')</div>';
  }
  function countsLine(summary) {
    var c = summary.counts;
    return c.passed + ' passed, ' + c.failed + ' failed, ' + c.blocked + ' blocked, ' + c.skipped + ' skipped, ' + c.pending + ' pending (of ' + summary.totalCases + ')';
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
  function timingText(timing) {
    if (!timing) return '';
    if (timing.finishedAt == null || timing.durationMs == null) return 'running since ' + timing.startedAt;
    return fmtDuration(timing.durationMs) + ' (' + timing.startedAt + ' -> ' + timing.finishedAt + ')';
  }

  /* ---------- modal ---------- */
  function openModal(title, bodyHtml, confirmLabel, handler) {
    $('modalTitle').textContent = title;
    $('modalBody').innerHTML = bodyHtml;
    $('modalConfirm').textContent = confirmLabel || 'Confirm';
    modalConfirmHandler = handler;
    $('modalOverlay').hidden = false;
    var first = $('modalBody').querySelector('input,textarea');
    if (first) first.focus();
  }
  function closeModal() {
    $('modalOverlay').hidden = true;
    modalConfirmHandler = null;
  }
  $('modalCancel').addEventListener('click', closeModal);
  $('modalOverlay').addEventListener('click', function (ev) { if (ev.target === ev.currentTarget) closeModal(); });
  $('modalConfirm').addEventListener('click', function () {
    var handler = modalConfirmHandler;
    closeModal();
    if (handler) {
      var r = handler();
      if (r && r.catch) r.catch(function (err) { showError(err.message); });
    }
  });

  /* ---------- theme / display ---------- */
  function applyTheme(name) {
    if (!META) return;
    var t = META.themes[name] || META.themes.dark;
    var r = document.documentElement.style;
    r.setProperty('--bg', t.background || '#0a1120');
    r.setProperty('--fg', t.foreground || '#d7dee8');
    r.setProperty('--heading', t.heading);
    r.setProperty('--sel', t.selection);
    r.setProperty('--border', t.border);
    r.setProperty('--muted', t.muted);
    r.setProperty('--cmd', t.command);
    r.setProperty('--warn', t.warning);
    r.setProperty('--err', t.error);
    r.setProperty('--st-pending', t.status.pending);
    r.setProperty('--st-passed', t.status.passed);
    r.setProperty('--st-failed', t.status.failed);
    r.setProperty('--st-blocked', t.status.blocked);
    r.setProperty('--st-skipped', t.status.skipped);
    $('themeName').textContent = name;
    $('themeSel').value = name;
  }
  function applyCompact() {
    var on = compactMode === 'auto'
      ? (window.innerWidth < 1000 || window.innerHeight < 560)
      : compactMode === true;
    document.body.classList.toggle('compact', on);
    $('compactChk').checked = on;
  }
  function applyWrap(on) {
    document.body.classList.toggle('wrap', on);
    $('wrapChk').checked = on;
  }
  $('themeSel').addEventListener('change', function () {
    applyTheme(this.value);
    post('/api/theme', { theme: this.value }).catch(function (err) { showError(err.message); });
  });
  $('compactChk').addEventListener('change', function () { compactMode = this.checked; applyCompact(); });
  $('wrapChk').addEventListener('change', function () { applyWrap(this.checked); });
  window.addEventListener('resize', function () { if (compactMode === 'auto') applyCompact(); });

  /* ---------- views ---------- */
  function renderRuns() {
    setTab('runs');
    var html = '<h1>Test Runs (newest first) - ' + esc(projectNameOf(META.projectRoot)) + '</h1>';
    html += '<p><button type="button" class="primary" data-action="new-run">New run</button></p>';
    if (!state.runs.length) {
      html += '<p class="muted">No runs yet. Create one with the button above or: casemanager run create</p>';
    }
    state.runs.forEach(function (s) {
      var c = s.counts;
      html += '<div class="row">' + runStatusTag(s.status)
        + '<button type="button" data-action="open-run" data-id="' + esc(s.runId) + '">' + esc(truncate(s.title, 60)) + '</button>'
        + '<span class="muted">' + esc(s.runId) + ' - ' + c.passed + '/' + s.totalCases + ' passed, ' + c.failed + ' failed, ' + c.pending + ' pending</span>'
        + '<span class="spacer"></span>'
        + '<button type="button" data-action="duplicate-run" data-id="' + esc(s.runId) + '">Duplicate</button>'
        + '</div>';
    });
    $('view').innerHTML = html;
  }

  function preconditionToggleButton(action, p, check) {
    var cls = 'pre-line' + (check ? ' checked' : '');
    var label = (check ? '[x]' : '[ ]') + ' ' + p.id + ' ' + p.text + (check && check.checkedBy ? ' (' + check.checkedBy + ')' : '');
    return '<div class="row"><button type="button" class="' + cls + '" data-action="' + action + '" data-id="' + esc(p.id) + '" aria-pressed="' + (check ? 'true' : 'false') + '">' + esc(label) + '</button></div>';
  }

  function filteredRunCases() {
    var run = state.run;
    if (!state.runFilter) return run.cases;
    var q = state.runFilter.toLowerCase();
    return run.cases.filter(function (snap) {
      return (snap.caseId + ' ' + snap.titleSnapshot + ' ' + snap.suite + ' ' + snap.tags.join(' ')).toLowerCase().indexOf(q) >= 0;
    });
  }

  function renderCaseList() {
    var run = state.run;
    var list = filteredRunCases();
    var html = '';
    list.forEach(function (snap) {
      var exec = run.executions[snap.caseId] || null;
      var pre = snap.preconditions || [];
      var done = pre.filter(function (p) { return exec && exec.preconditions && exec.preconditions[p.id]; }).length;
      var preText = pre.length ? ' - preconditions ' + done + '/' + pre.length + ' checked' : '';
      var caseTime = exec && exec.timing ? ' - time ' + timingText(exec.timing) : '';
      html += '<div class="row">' + statusTag(snap.derivedStatus)
        + '<button type="button" data-action="open-case" data-id="' + esc(snap.caseId) + '">' + esc(snap.caseId) + ' - ' + esc(snap.titleSnapshot) + '</button>'
        + '<span class="muted">' + esc(preText + caseTime) + '</span><span class="spacer"></span>'
        + '<button type="button" data-action="case-mark" data-id="' + esc(snap.caseId) + '" data-status="passed">Pass</button>'
        + '<button type="button" data-action="case-fail" data-id="' + esc(snap.caseId) + '">Fail</button>'
        + '<button type="button" data-action="case-mark" data-id="' + esc(snap.caseId) + '" data-status="blocked">Block</button>'
        + '<button type="button" data-action="case-mark" data-id="' + esc(snap.caseId) + '" data-status="skipped">Skip</button>'
        + '<button type="button" data-action="case-reset" data-id="' + esc(snap.caseId) + '">Reset</button>'
        + '</div>';
    });
    if (!list.length) html = '<p class="muted">No cases match.</p>';
    var el = $('caseList');
    if (el) el.innerHTML = html;
  }

  function renderRunCases() {
    setTab('runs');
    var run = state.run;
    var html = '<p><button type="button" data-action="back-runs">&lt; Test Runs</button></p>';
    html += '<h1>Run ' + esc(run.id) + ' - ' + esc(run.title) + '</h1>';
    html += '<div>' + runStatusTag(run.status) + ' <span class="muted">- ' + esc(countsLine(run.summary)) + '</span></div>';
    if (run.timing) html += '<div class="muted">Time: ' + esc(timingText(run.timing)) + '</div>';
    html += projectLine();
    html += '<p><label class="muted">Filter cases:</label> <input id="runSearch" type="search" value="' + esc(state.runFilter) + '" placeholder="substring"></p>';
    if (run.preconditions && run.preconditions.length) {
      html += '<h2>Run setup preconditions:</h2>';
      run.preconditions.forEach(function (p) {
        html += preconditionToggleButton('toggle-run-pre', p, run.preconditionChecks && run.preconditionChecks[p.id]);
      });
    }
    if (run.preconditions && run.preconditions.length) html += '<h2>Cases:</h2>';
    html += '<div id="caseList"></div>';
    html += commentsBlock(null);
    $('view').innerHTML = html;
    var search = $('runSearch');
    search.addEventListener('input', function () {
      state.runFilter = this.value;
      renderCaseList();
    });
    renderCaseList();
  }

  function stepBlock(snap, step) {
    var exec = state.run.executions[snap.caseId] || null;
    var stepExec = exec && exec.steps[step.id] ? exec.steps[step.id] : null;
    var status = stepExec ? stepExec.status : 'pending';
    var html = '<div class="step">';
    html += '<div>' + statusTag(status) + ' <b>' + esc(step.id) + ':</b> <span class="nowrap">' + esc(step.action) + '</span></div>';
    if (step.expected) html += '<div class="field"><span class="k">expected:</span> ' + esc(step.expected) + '</div>';
    if (step.command) {
      html += '<div class="field"><span class="k">command:</span> <span class="cmdtext">' + esc(step.command) + '</span>'
        + ' <button type="button" data-action="cmd-run" data-id="' + esc(step.id) + '">Run</button></div>';
    }
    if (stepExec && stepExec.note) html += '<div class="field"><span class="k">note:</span> ' + esc(stepExec.note) + '</div>';
    if (stepExec && stepExec.timing) html += '<div class="field muted">time: ' + esc(timingText(stepExec.timing)) + '</div>';
    if (stepExec && stepExec.commandRun) {
      var cr = stepExec.commandRun;
      html += '<div class="field muted">last run: exit=' + (cr.exitCode == null ? 'null' : cr.exitCode) + ' ' + cr.durationMs + 'ms' + (cr.timedOut ? ' TIMED OUT' : '') + '</div>';
    }
    html += '<div class="step-actions"><input type="text" placeholder="note (stored with fail/block)" data-note-for="' + esc(step.id) + '" aria-label="Note for step ' + esc(step.id) + '">'
      + '<button type="button" data-action="step-mark" data-id="' + esc(step.id) + '" data-status="passed">Pass</button>'
      + '<button type="button" data-action="step-mark" data-id="' + esc(step.id) + '" data-status="failed">Fail</button>'
      + '<button type="button" data-action="step-mark" data-id="' + esc(step.id) + '" data-status="blocked">Block</button>'
      + '<button type="button" data-action="step-mark" data-id="' + esc(step.id) + '" data-status="skipped">Skip</button>'
      + '<button type="button" data-action="step-mark" data-id="' + esc(step.id) + '" data-status="pending">Reset</button>'
      + '<button type="button" data-action="comment-add" data-kind="comment" data-case="' + esc(snap.caseId) + '" data-step="' + esc(step.id) + '">Comment</button>'
      + '<button type="button" data-action="comment-add" data-kind="question" data-case="' + esc(snap.caseId) + '" data-step="' + esc(step.id) + '">Ask</button>'
      + '</div></div>';
    return html;
  }

  function renderDetail() {
    setTab('runs');
    var run = state.run;
    var snap = null;
    run.cases.forEach(function (c) { if (c.caseId === state.currentCaseId) snap = c; });
    if (!snap) { $('view').innerHTML = '<p>No case selected.</p>'; return; }
    var exec = run.executions[snap.caseId] || null;
    var html = '<p><button type="button" data-action="back-run">&lt; Cases in run</button></p>';
    html += '<h1>' + statusTag(snap.derivedStatus) + ' ' + esc(snap.caseId) + ' - ' + esc(snap.titleSnapshot) + '</h1>';
    html += '<div class="muted">Suite: ' + esc(snap.suite) + (snap.tags.length ? '  Tags: ' + esc(snap.tags.join(', ')) : '') + '</div>';
    if (exec && exec.timing) html += '<div class="muted">Case time: ' + esc(timingText(exec.timing)) + '</div>';
    html += projectLine();
    var pre = snap.preconditions || [];
    if (pre.length) {
      html += '<h2>Preconditions:</h2>';
      pre.forEach(function (p) {
        html += preconditionToggleButton('toggle-case-pre', p, exec && exec.preconditions && exec.preconditions[p.id]);
      });
      html += '<h2>Steps:</h2>';
    }
    snap.steps.forEach(function (step) { html += stepBlock(snap, step); });
    if (exec && exec.note) html += '<p>Case note: ' + esc(exec.note) + '</p>';
    html += '<h2>Whole case</h2><div class="step-actions">'
      + '<button type="button" data-action="case-mark" data-id="' + esc(snap.caseId) + '" data-status="passed">Pass case</button>'
      + '<button type="button" data-action="case-fail" data-id="' + esc(snap.caseId) + '">Fail case (with note)</button>'
      + '<button type="button" data-action="case-mark" data-id="' + esc(snap.caseId) + '" data-status="blocked">Block case</button>'
      + '<button type="button" data-action="case-mark" data-id="' + esc(snap.caseId) + '" data-status="skipped">Skip case</button>'
      + '<button type="button" data-action="case-reset" data-id="' + esc(snap.caseId) + '">Reset case</button>'
      + '</div>';
    html += commentsBlock(snap.caseId);
    $('view').innerHTML = html;
  }

  function renderOutput() {
    var cr = state.lastCommandRun;
    setTab('runs');
    var html = '<p><button type="button" data-action="back-detail">&lt; Back to case</button></p>';
    if (!cr) { html += '<p class="muted">No command run yet.</p>'; $('view').innerHTML = html; return; }
    var bad = cr.timedOut || cr.exitCode !== 0;
    html += '<h1>$ ' + esc(cr.command) + '</h1>';
    html += '<p class="' + (bad ? 'exit-bad' : 'exit-ok') + '"><b>' + (bad ? 'x' : '+') + ' exit=' + (cr.exitCode == null ? 'null' : cr.exitCode) + ' duration=' + cr.durationMs + 'ms' + (cr.timedOut ? ' TIMED OUT' : '') + (cr.outputTruncated ? ' (output truncated in stored record)' : '') + '</b></p>';
    html += '<pre class="output">' + esc(cr.output || '(no output)') + '</pre>';
    html += '<p class="muted">Marking stays manual (buttons on the case detail).</p>';
    $('view').innerHTML = html;
  }

  function filteredGlobalCases() {
    if (!state.caseFilter) return state.cases;
    var q = state.caseFilter.toLowerCase();
    return state.cases.filter(function (c) {
      return (c.id + ' ' + c.title + ' ' + c.suite + ' ' + c.tags.join(' ')).toLowerCase().indexOf(q) >= 0;
    });
  }

  function renderCaseListGlobal() {
    var list = filteredGlobalCases();
    var html = '';
    list.forEach(function (c) {
      html += '<div class="row"><button type="button" data-action="open-case-def" data-id="' + esc(c.id) + '">' + esc(c.id) + ' [' + esc(c.suite) + ']' + (c.tags.length ? ' (' + esc(c.tags.join(', ')) + ')' : '') + ' ' + esc(c.title) + ' - ' + c.steps.length + ' step(s)</button></div>';
    });
    if (!list.length) html = '<p class="muted">No cases match.</p>';
    var el = $('globalCaseList');
    if (el) el.innerHTML = html;
  }

  function renderCases() {
    setTab('cases');
    var html = '<h1>Test Cases (' + state.cases.length + ') - ' + esc(projectNameOf(META.projectRoot)) + '</h1>';
    html += '<p><label class="muted">Filter:</label> <input id="caseSearch" type="search" value="' + esc(state.caseFilter) + '" placeholder="substring"></p>';
    html += '<div id="globalCaseList"></div>';
    $('view').innerHTML = html;
    $('caseSearch').addEventListener('input', function () {
      state.caseFilter = this.value;
      renderCaseListGlobal();
    });
    renderCaseListGlobal();
  }

  function renderCaseView() {
    setTab('cases');
    var c = state.caseDef;
    var html = '<p><button type="button" data-action="tab-cases">&lt; Test Cases</button></p>';
    if (!c) { html += '<p>No case selected.</p>'; $('view').innerHTML = html; return; }
    html += '<h1>' + esc(c.id) + ' - ' + esc(c.title) + '</h1>';
    html += '<div class="muted">Suite: ' + esc(c.suite) + (c.tags.length ? '  Tags: ' + esc(c.tags.join(', ')) : '') + '</div>';
    html += projectLine();
    var pre = c.preconditions || [];
    if (pre.length) {
      html += '<h2>Preconditions:</h2>';
      pre.forEach(function (p) { html += '<div class="field">- ' + esc(p.id) + ': ' + esc(p.text) + '</div>'; });
      html += '<h2>Steps:</h2>';
    }
    c.steps.forEach(function (step) {
      html += '<div class="step"><div><b>' + esc(step.id) + ':</b> <span class="nowrap">' + esc(step.action) + '</span></div>';
      if (step.expected) html += '<div class="field"><span class="k">expected:</span> ' + esc(step.expected) + '</div>';
      if (step.command) html += '<div class="field"><span class="k">command:</span> <span class="cmdtext">' + esc(step.command) + '</span></div>';
      html += '</div>';
    });
    html += '<p class="muted">Read-only view. To execute this case, open a run from Test Runs.</p>';
    $('view').innerHTML = html;
  }

  function renderCurrent() {
    if (state.view === 'runs') renderRuns();
    else if (state.view === 'cases') renderCases();
    else if (state.view === 'runCases') renderRunCases();
    else if (state.view === 'detail') renderDetail();
    else if (state.view === 'output') renderOutput();
    else if (state.view === 'caseView') renderCaseView();
  }

  /* ---------- data loading ---------- */
  function loadRuns() {
    return api('/api/runs').then(function (runs) { state.runs = runs; });
  }
  function loadCases() {
    return api('/api/cases').then(function (cases) { state.cases = cases; });
  }
  function loadRun(id) {
    return api('/api/runs/' + encodeURIComponent(id)).then(function (run) { noteReplies(run); state.run = run; });
  }
  function reloadCurrent() {
    clearError();
    var p;
    if (state.view === 'runs') p = loadRuns();
    else if (state.view === 'cases') p = loadCases();
    else if (state.view === 'caseView' && state.caseDef) p = api('/api/cases/' + encodeURIComponent(state.caseDef.id)).then(function (c) { state.caseDef = c; });
    else if ((state.view === 'runCases' || state.view === 'detail' || state.view === 'output') && state.run) p = loadRun(state.run.id);
    else p = Promise.resolve();
    return p.then(renderCurrent).catch(function (err) {
      showError(err.message);
      if (state.view !== 'runs') { state.view = 'runs'; loadRuns().then(renderCurrent).catch(function () {}); }
    });
  }
  function showRuns() { state.view = 'runs'; return loadRuns().then(renderCurrent); }
  function showCases() { state.view = 'cases'; return loadCases().then(renderCurrent); }
  function showRun(id) {
    return loadRun(id).then(function () { state.view = 'runCases'; state.runFilter = ''; renderCurrent(); });
  }
  function showDetail(caseId) {
    state.currentCaseId = caseId;
    state.view = 'detail';
    renderCurrent();
  }

  /* ---------- actions ---------- */
  function noteFor(stepId) {
    var el = document.querySelector('[data-note-for="' + stepId + '"]');
    return el ? el.value : '';
  }
  function markStep(stepId, status) {
    var runId = state.run.id;
    var caseId = state.currentCaseId;
    return post('/api/runs/' + encodeURIComponent(runId) + '/cases/' + encodeURIComponent(caseId) + '/steps/' + encodeURIComponent(stepId) + '/result', {
      status: status, note: noteFor(stepId), executor: executor
    }).then(function () { return loadRun(runId); }).then(renderCurrent);
  }
  function markCase(caseId, status, note) {
    var runId = state.run.id;
    return post('/api/runs/' + encodeURIComponent(runId) + '/cases/' + encodeURIComponent(caseId) + '/result', {
      status: status, note: note || '', executor: executor
    }).then(function () { return loadRun(runId); }).then(function () {
      if (state.view === 'detail') renderDetail(); else renderCurrent();
    });
  }
  function confirmWholeCase(caseId, status) {
    var bodyHtml = '<p>This applies the status <b>' + esc(status) + '</b> to every step of ' + esc(caseId) + '.</p>';
    if (status !== 'passed') bodyHtml += '<p><label>Note: <input type="text" id="modalNote" style="width:70%"></label></p>';
    openModal('Mark the whole case as ' + status + '?', bodyHtml, 'Mark', function () {
      var noteEl = $('modalNote');
      return markCase(caseId, status, noteEl ? noteEl.value : '');
    });
  }
  /* Replies that appear after the first load of a run flash, then fade (the CSS animation runs ~5s). */
  function noteReplies(run) {
    state.knownReplies = state.knownReplies || {};
    state.fresh = state.fresh || {};
    var known = state.knownReplies[run.id];
    var next = {};
    (run.comments || []).forEach(function (c) {
      if (!c.replyTo) return;
      next[c.id] = true;
      if (known && !known[c.id]) state.fresh[c.id] = Date.now();
    });
    state.knownReplies[run.id] = next;
  }
  function commentsBlock(caseId) {
    var all = state.run.comments || [];
    var top = all.filter(function (c) { return !c.replyTo && (caseId ? c.caseId === caseId : true); });
    var html = '<h2>Comments and questions</h2>';
    if (!top.length) html += '<p class="muted">None yet.</p>';
    top.forEach(function (c) {
      var at = c.caseId && !caseId ? ' [' + c.caseId + (c.stepId ? '/' + c.stepId : '') + ']' : (c.stepId ? ' [step ' + c.stepId + ']' : '');
      html += '<div class="step"><div>' + esc(c.kind) + ' ' + esc(c.id) + esc(at) + ' <span class="muted">' + esc(c.author || '-') + ' - ' + esc(c.createdAt) + '</span> '
        + (c.resolved ? '<span class="tag st-passed">[resolved]</span>'
          : (all.some(function (r) { return r.replyTo === c.id; }) ? '<span class="tag st-blocked">[open]</span>'
            : '<span class="tag st-blocked"><span class="spinner" role="img" aria-label="waiting for an answer"></span>waiting for answer</span>'))
        + '</div><div>' + esc(c.text) + '</div>';
      all.filter(function (r) { return r.replyTo === c.id; }).forEach(function (r) {
        var age = state.fresh && state.fresh[r.id] ? Date.now() - state.fresh[r.id] : 99999;
        html += '<div class="muted' + (age < 5000 ? ' reply-new' : '') + '"' + (age < 5000 ? ' style="animation-delay:-' + age + 'ms"' : '') + '>reply ' + esc(r.id) + ' - ' + esc(r.author || '-') + ': ' + esc(r.text) + '</div>';
      });
      html += '<div class="step-actions"><button type="button" data-action="comment-reply" data-id="' + esc(c.id) + '">Reply</button>'
        + '<button type="button" data-action="comment-resolve" data-id="' + esc(c.id) + '" data-resolved="' + (c.resolved ? 'false' : 'true') + '">' + (c.resolved ? 'Reopen' : 'Resolve') + '</button></div></div>';
    });
    html += '<div class="step-actions">'
      + '<button type="button" data-action="comment-add" data-kind="comment" data-case="' + esc(caseId || '') + '">Add comment</button>'
      + '<button type="button" data-action="comment-add" data-kind="question" data-case="' + esc(caseId || '') + '">Ask question</button>'
      + (caseId ? '' : '<button type="button" data-action="handoff">Send to agent</button>')
      + '</div>';
    return html;
  }
  function postComment(body) {
    var runId = state.run.id;
    body.author = executor;
    return post('/api/runs/' + encodeURIComponent(runId) + '/comments', body).then(function () { return loadRun(runId); }).then(renderCurrent);
  }
  function commentModal(title, body) {
    openModal(title, '<p><textarea id="modalText" rows="4" style="width:90%"></textarea></p>', 'Save', function () {
      var text = $('modalText').value.trim();
      if (!text) return Promise.resolve();
      body.text = text;
      return postComment(body);
    });
  }
  function handoffFlow() {
    return post('/api/runs/' + encodeURIComponent(state.run.id) + '/agent-request', {}).then(function () {
      return api('/api/runs/' + encodeURIComponent(state.run.id) + '/handoff');
    }).then(function (r) {
      var done = function (msg) {
        openModal('Agent prompt', '<p class="muted">' + esc(msg) + '</p><textarea readonly rows="12" style="width:95%">' + esc(r.text) + '</textarea>', 'Close', function () {});
      };
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(r.text).then(function () { done('Agent notified if it is listening; prompt copied to the clipboard.'); }, function () { done('Copy it from below and paste it to your agent.'); });
      } else done('Copy it from below and paste it to your agent.');
    });
  }
  function runCommandFlow(stepId) {
    var runId = state.run.id;
    var caseId = state.currentCaseId;
    var path = '/api/runs/' + encodeURIComponent(runId) + '/cases/' + encodeURIComponent(caseId) + '/steps/' + encodeURIComponent(stepId) + '/command';
    return post(path, { confirm: false }).then(function (preview) {
      var bodyHtml = '<p class="cmdtext">' + esc(preview.command) + '</p><p class="muted">Working directory: ' + esc(META.projectRoot) + '</p>';
      openModal('Run this command?', bodyHtml, 'Run it', function () {
        return post(path, { confirm: true, executor: executor }).then(function (outcome) {
          state.lastCommandRun = outcome.commandRun;
          state.run = outcome.run;
          state.view = 'output';
          renderCurrent();
        });
      });
    });
  }

  document.addEventListener('click', function (ev) {
    var btn = ev.target.closest ? ev.target.closest('[data-action]') : null;
    if (!btn) return;
    var action = btn.getAttribute('data-action');
    var id = btn.getAttribute('data-id') || '';
    var p = null;
    try {
      if (action === 'tab-runs') p = showRuns();
      else if (action === 'tab-cases') p = showCases();
      else if (action === 'help') { var h = $('helpPanel'); h.hidden = !h.hidden; }
      else if (action === 'refresh') p = reloadCurrent();
      else if (action === 'open-run') p = showRun(id);
      else if (action === 'duplicate-run') {
        p = post('/api/runs/' + encodeURIComponent(id) + '/duplicate', {}).then(function () { return loadRuns(); }).then(renderCurrent);
      } else if (action === 'new-run') {
        openModal('New run',
          '<p><label>Title: <input type="text" id="newRunTitle" style="width:80%" placeholder="optional"></label></p>'
          + '<p><label>Run setup preconditions (one per line, optional):</label><br><textarea id="newRunPre"></textarea></p>'
          + '<p class="muted">Created from all cases, like the TUI n key.</p>',
          'Create run', function () {
            var title = $('newRunTitle') ? $('newRunTitle').value.trim() : '';
            var preText = $('newRunPre') ? $('newRunPre').value : '';
            var pre = preText.split('\\n').map(function (s) { return s.trim(); }).filter(Boolean);
            var payload = {};
            if (title) payload.title = title;
            if (pre.length) payload.preconditions = pre;
            return post('/api/runs', payload).then(function (run) {
              return loadRuns().then(function () { return showRun(run.id); });
            });
          });
      } else if (action === 'back-runs') p = loadRuns().then(function () { state.view = 'runs'; renderCurrent(); });
      else if (action === 'back-run') { state.view = 'runCases'; renderCurrent(); }
      else if (action === 'back-detail') { state.view = 'detail'; renderCurrent(); }
      else if (action === 'open-case') showDetail(id);
      else if (action === 'open-case-def') {
        p = api('/api/cases/' + encodeURIComponent(id)).then(function (c) {
          state.caseDef = c; state.view = 'caseView'; renderCurrent();
        });
      } else if (action === 'toggle-run-pre') {
        var runId = state.run.id;
        var check = state.run.preconditionChecks && state.run.preconditionChecks[id];
        p = post('/api/runs/' + encodeURIComponent(runId) + '/preconditions/' + encodeURIComponent(id), { checked: !check, executor: executor })
          .then(function () { return loadRun(runId); }).then(renderCurrent);
      } else if (action === 'toggle-case-pre') {
        var runId2 = state.run.id;
        var snap = null;
        state.run.cases.forEach(function (c) { if (c.caseId === state.currentCaseId) snap = c; });
        var exec2 = snap ? state.run.executions[snap.caseId] : null;
        var check2 = exec2 && exec2.preconditions && exec2.preconditions[id];
        p = post('/api/runs/' + encodeURIComponent(runId2) + '/cases/' + encodeURIComponent(state.currentCaseId) + '/preconditions/' + encodeURIComponent(id), { checked: !check2, executor: executor })
          .then(function () { return loadRun(runId2); }).then(renderCurrent);
      } else if (action === 'step-mark') {
        p = markStep(id, btn.getAttribute('data-status'));
      } else if (action === 'case-mark') {
        confirmWholeCase(id, btn.getAttribute('data-status') || 'passed');
      } else if (action === 'comment-add') {
        var cid = btn.getAttribute('data-case');
        var sid = btn.getAttribute('data-step');
        commentModal((btn.getAttribute('data-kind') === 'question' ? 'Ask a question' : 'Add a comment') + (sid ? ' on step ' + sid : ''), { kind: btn.getAttribute('data-kind'), caseId: cid || undefined, stepId: sid || undefined });
      } else if (action === 'comment-reply') {
        commentModal('Reply to ' + id, { replyTo: id });
      } else if (action === 'comment-resolve') {
        var rid = state.run.id;
        p = post('/api/runs/' + encodeURIComponent(rid) + '/comments/' + encodeURIComponent(id) + '/resolve', { resolved: btn.getAttribute('data-resolved') === 'true' })
          .then(function () { return loadRun(rid); }).then(renderCurrent);
      } else if (action === 'handoff') {
        p = handoffFlow();
      } else if (action === 'case-fail') {
        confirmWholeCase(id, 'failed');
      } else if (action === 'case-reset') {
        p = markCase(id, 'pending', '');
      } else if (action === 'cmd-run') {
        p = runCommandFlow(id);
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
    return api('/api/meta').then(function (meta) {
      META = meta;
      executor = meta.executor || '';
      compactMode = meta.initialCompact;
      var sel = $('themeSel');
      meta.themeNames.forEach(function (name) {
        var opt = document.createElement('option');
        opt.value = name;
        opt.textContent = name;
        sel.appendChild(opt);
      });
      $('projName').textContent = projectNameOf(meta.projectRoot);
      applyTheme(meta.initialTheme || 'dark');
      applyCompact();
      applyWrap(meta.initialWrap === true);
      if (meta.update && meta.update.available && meta.update.latestVersion) {
        var u = $('updateNotice');
        u.textContent = '- update v' + meta.update.latestVersion + ' available';
        u.hidden = false;
      }
      if (window.EventSource) {
        var es = new EventSource('/api/events');
        es.addEventListener('reload', function () { reloadCurrent(); });
      }
      return loadRuns();
    }).then(renderCurrent).catch(function (err) { showError(err.message); });
  }
  init();
})();
</script>
</body>
</html>
`;
