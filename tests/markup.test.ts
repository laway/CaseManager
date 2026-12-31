import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MARK_COLORS, markupPlainText, parseMarkup, truncateMarkup, wrapMarkup } from '../src/core/markup.ts';
import { MARK_STYLES, THEMES, markStyle } from '../src/tui/theme.ts';
import { WEB_PAGE } from '../src/web/page.ts';

test('parseMarkup: bold, italic, code, highlights, links and literal text', () => {
  assert.deepEqual(parseMarkup('plain **bold** *it* `code`'), [
    { text: 'plain ' },
    { text: 'bold', bold: true },
    { text: ' ' },
    { text: 'it', italic: true },
    { text: ' ' },
    { text: 'code', code: true },
  ]);

  assert.deepEqual(parseMarkup('==default== and ==green:ok== ==magenta:hot=='), [
    { text: 'default', mark: 'default' },
    { text: ' and ' },
    { text: 'ok', mark: 'green' },
    { text: ' ' },
    { text: 'hot', mark: 'magenta' },
  ]);
  assert.deepEqual(
    parseMarkup(MARK_COLORS.map((c) => `==${c}:x==`).join(' ')).filter((s) => s.mark).map((s) => s.mark),
    [...MARK_COLORS],
  );

  assert.deepEqual(parseMarkup('see [the docs](https://example.com/a?b=1) and [mail](mailto:qa@example.com)'), [
    { text: 'see ' },
    { text: 'the docs', url: 'https://example.com/a?b=1' },
    { text: ' and ' },
    { text: 'mail', url: 'mailto:qa@example.com' },
  ]);
});

test('parseMarkup: unknown, unsafe or unmatched markers stay literal', () => {
  assert.equal(markupPlainText('**open'), '**open');
  assert.equal(markupPlainText('==purple:nope=='), '==purple:nope==');
  assert.equal(markupPlainText('==x:=='), '==x:==');
  assert.equal(markupPlainText('[x](javascript:alert(1))'), '[x](javascript:alert(1))');
  assert.equal(markupPlainText('[x](ftp://example.com)'), '[x](ftp://example.com)');
  assert.equal(markupPlainText('[x](https://example.com/a b)'), '[x](https://example.com/a b)');
  assert.equal(markupPlainText('a < b & c'), 'a < b & c');
  assert.deepEqual(parseMarkup('`**not bold** ==not mark==`'), [{ text: '**not bold** ==not mark==', code: true }]);
});

test('markupPlainText and truncateMarkup hide markers and clip on visible text', () => {
  assert.equal(markupPlainText('**bold** ==red:red== [link](https://example.com)'), 'bold red link');
  assert.equal(markupPlainText('**bold** text'), 'bold text');
  assert.deepEqual(truncateMarkup('**bold** text', 6), [
    { text: 'bol', bold: true },
    { text: '...' },
  ]);
  assert.deepEqual(truncateMarkup('**ok**', 10), [{ text: 'ok', bold: true }]);
});

test('wrapMarkup: wraps on visible width and preserves styles across lines', () => {
  const lines = wrapMarkup('**alpha beta** gamma', 8);
  assert.deepEqual(
    lines.map((spans) => ({ text: spans.map((s) => s.text).join(''), bold: spans.filter((s) => s.bold).map((s) => s.text).join('') })),
    [
      { text: 'alpha', bold: 'alpha' },
      { text: 'beta', bold: 'beta' },
      { text: 'gamma', bold: '' },
    ],
  );
  assert.deepEqual(wrapMarkup('abcdefghij', 4).map((l) => l.map((s) => s.text).join('')), ['abcd', 'efgh', 'ij']);
  assert.deepEqual(wrapMarkup('a\n\nb', 10).map((l) => l.map((s) => s.text).join('')), ['a', '', 'b']);
  assert.deepEqual(wrapMarkup('', 10), [[]]);
});

function webMarkup() {
  const start = WEB_PAGE.indexOf('function esc(s) {');
  const end = WEB_PAGE.indexOf('function showError(msg) {');
  assert.ok(start >= 0 && end > start, 'markup helpers live in the web page script');
  const code = WEB_PAGE.slice(start, end);
  return new Function(`${code}; return { markupHtml, markupPlain };`)() as {
    markupHtml: (text: string) => string;
    markupPlain: (text: string) => string;
  };
}

test('TUI mark palette: every named colour has contrast and the default follows the theme selection', () => {
  for (const color of MARK_COLORS) {
    const style = MARK_STYLES[color];
    assert.ok(style.background && style.foreground, `${color} mark paints its own background and foreground`);
    assert.notEqual(style.background, style.foreground, `${color} mark text contrasts with its background`);
  }
  const dark = THEMES.dark;
  assert.deepEqual(markStyle(dark, 'default'), { background: dark.selection, foreground: dark.background });
});

test('web markupHtml: escapes text, renders styles and safe links, mirrors the parser grammar', () => {
  const { markupHtml, markupPlain } = webMarkup();
  assert.equal(markupHtml('plain <b> & **bold**'), 'plain &lt;b&gt; &amp; <strong>bold</strong>');
  assert.equal(markupHtml('*it* `code` ==yellow:hot=='), '<em>it</em> <code class="mk-code">code</code> <mark class="mk mk-yellow">hot</mark>');
  assert.equal(markupHtml('==plain=='), '<mark class="mk mk-default">plain</mark>');
  assert.equal(
    markupHtml('[docs](https://example.com/x?a=1&b=2)'),
    '<a class="mk-link" href="https://example.com/x?a=1&amp;b=2" target="_blank" rel="noopener noreferrer">docs</a>',
  );
  assert.equal(markupHtml('[bad](javascript:alert(1))'), '[bad](javascript:alert(1))');
  assert.equal(markupHtml('[bad](https://example.com/<script>)'), '[bad](https://example.com/&lt;script&gt;)');
  assert.equal(markupPlain('**bold** ==red:red== [link](https://example.com)'), 'bold red link');
  assert.match(WEB_PAGE, /\.mk-yellow\{/);
});
