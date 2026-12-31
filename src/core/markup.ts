/**
 * Inline markup shared by the web UI and the TUI. Text stays plain strings in
 * the JSON files; markup is parsed at render time. Grammar (non-nested):
 * **bold**, *italic*, `code`, ==highlight==, ==color:text==,
 * [label](https://url). Unknown or unmatched markers stay literal.
 */

export const MARK_COLORS = ['yellow', 'red', 'green', 'blue', 'cyan', 'magenta'] as const;
export type MarkColor = (typeof MARK_COLORS)[number];

export interface MarkupSpan {
  text: string;
  bold?: true;
  italic?: true;
  code?: true;
  mark?: MarkColor | 'default';
  url?: string;
}

const LINK_RE = /^(https?:\/\/[^\s)<>"']+|mailto:[^\s)<>"']+)$/;

function sameStyle(a: MarkupSpan, b: MarkupSpan): boolean {
  return a.bold === b.bold && a.italic === b.italic && a.code === b.code && a.mark === b.mark && a.url === b.url;
}

function pushSpan(spans: MarkupSpan[], span: MarkupSpan): void {
  if (!span.text) return;
  const last = spans[spans.length - 1];
  if (last && sameStyle(last, span)) last.text += span.text;
  else spans.push(span);
}

export function parseMarkup(text: string): MarkupSpan[] {
  const spans: MarkupSpan[] = [];
  let plain = '';
  const flushPlain = () => {
    if (plain) {
      pushSpan(spans, { text: plain });
      plain = '';
    }
  };
  let i = 0;
  while (i < text.length) {
    const ch = text[i]!;
    if (ch === '*' && text[i + 1] === '*') {
      const end = text.indexOf('**', i + 2);
      if (end > i + 2) {
        flushPlain();
        pushSpan(spans, { text: text.slice(i + 2, end), bold: true });
        i = end + 2;
        continue;
      }
      plain += '**';
      i += 2;
      continue;
    }
    if (ch === '*') {
      const end = text.indexOf('*', i + 1);
      if (end > i + 1) {
        flushPlain();
        pushSpan(spans, { text: text.slice(i + 1, end), italic: true });
        i = end + 1;
        continue;
      }
      plain += '*';
      i += 1;
      continue;
    }
    if (ch === '`') {
      const end = text.indexOf('`', i + 1);
      if (end > i + 1) {
        flushPlain();
        pushSpan(spans, { text: text.slice(i + 1, end), code: true });
        i = end + 1;
        continue;
      }
      plain += '`';
      i += 1;
      continue;
    }
    if (ch === '=' && text[i + 1] === '=') {
      const end = text.indexOf('==', i + 2);
      if (end > i + 2) {
        const inner = text.slice(i + 2, end);
        const colon = inner.indexOf(':');
        if (colon >= 0) {
          const name = inner.slice(0, colon);
          const rest = inner.slice(colon + 1);
          if ((MARK_COLORS as readonly string[]).includes(name) && rest) {
            flushPlain();
            pushSpan(spans, { text: rest, mark: name as MarkColor });
          } else {
            // Unknown/empty colour name: leave the whole construct literal.
            plain += text.slice(i, end + 2);
          }
          i = end + 2;
          continue;
        }
        flushPlain();
        pushSpan(spans, { text: inner, mark: 'default' });
        i = end + 2;
        continue;
      }
      plain += '==';
      i += 2;
      continue;
    }
    if (ch === '[') {
      const closeLabel = text.indexOf(']', i + 1);
      if (closeLabel > i + 1 && text[closeLabel + 1] === '(') {
        const closeUrl = text.indexOf(')', closeLabel + 2);
        const label = text.slice(i + 1, closeLabel);
        const url = closeUrl > closeLabel + 2 ? text.slice(closeLabel + 2, closeUrl) : '';
        if (LINK_RE.test(url) && !label.includes('\n') && !url.includes('\n')) {
          flushPlain();
          pushSpan(spans, { text: label, url });
          i = closeUrl + 1;
          continue;
        }
      }
      plain += '[';
      i += 1;
      continue;
    }
    plain += ch;
    i += 1;
  }
  flushPlain();
  return spans;
}

export function markupPlainText(text: string): string {
  return parseMarkup(text)
    .map((s) => s.text)
    .join('');
}

function splitParagraphs(spans: MarkupSpan[]): MarkupSpan[][] {
  const paragraphs: MarkupSpan[][] = [[]];
  for (const span of spans) {
    const parts = span.text.split('\n');
    parts.forEach((part, index) => {
      if (index > 0) paragraphs.push([]);
      if (part) pushSpan(paragraphs[paragraphs.length - 1]!, { ...span, text: part });
    });
  }
  return paragraphs;
}

function spanChars(spans: MarkupSpan[]): MarkupSpan[] {
  const chars: MarkupSpan[] = [];
  for (const span of spans) {
    for (const ch of span.text) chars.push({ ...span, text: ch });
  }
  return chars;
}

/**
 * Word-wrap markup like wrapText() but over visible text, keeping styles on
 * each line. Long words are hard-broken; blank paragraphs stay empty lines.
 */
export function wrapMarkup(text: string, width: number): MarkupSpan[][] {
  const limit = Math.max(1, width);
  const lines: MarkupSpan[][] = [];
  const paragraphs = splitParagraphs(parseMarkup(text));
  for (const paragraph of paragraphs) {
    const chars = spanChars(paragraph);
    // Split into whitespace-separated words (ruffle whitespace to single spaces like wrapText).
    const words: MarkupSpan[][] = [];
    let word: MarkupSpan[] = [];
    for (const ch of chars) {
      if (/\s/.test(ch.text)) {
        if (word.length) words.push(word);
        word = [];
      } else {
        word.push(ch);
      }
    }
    if (word.length) words.push(word);
    if (words.length === 0) {
      lines.push([]);
      continue;
    }
    let current: MarkupSpan[] = [];
    let curLen = 0;
    const pushCurrent = () => {
      const merged: MarkupSpan[] = [];
      for (const part of current) pushSpan(merged, part);
      lines.push(merged);
      current = [];
      curLen = 0;
    };
    for (const w of words) {
      if (curLen > 0 && curLen + 1 + w.length <= limit) {
        pushSpan(current, { text: ' ' });
        curLen += 1;
        for (const part of w) pushSpan(current, part);
        curLen += w.length;
        continue;
      }
      if (curLen > 0) pushCurrent();
      if (w.length > limit) {
        let rest = w;
        while (rest.length > limit) {
          for (const part of rest.slice(0, limit)) pushSpan(current, part);
          curLen = limit;
          pushCurrent();
          rest = rest.slice(limit);
        }
        for (const part of rest) pushSpan(current, part);
        curLen = rest.length;
      } else {
        for (const part of w) pushSpan(current, part);
        curLen = w.length;
      }
    }
    if (curLen > 0) pushCurrent();
  }
  return lines.length > 0 ? lines : [[]];
}

/** Parse and clip to `max` visible cells, adding "..." when clipped. */
export function truncateMarkup(text: string, max: number): MarkupSpan[] {
  const spans = parseMarkup(text);
  const plain = spans.map((s) => s.text).join('');
  if (plain.length <= max) return spans;
  const budget = Math.max(0, max - 3);
  const out: MarkupSpan[] = [];
  let taken = 0;
  for (const span of spans) {
    if (taken >= budget) break;
    const room = budget - taken;
    const piece = span.text.length <= room ? span.text : span.text.slice(0, room);
    if (piece) pushSpan(out, { ...span, text: piece });
    taken += piece.length;
  }
  if (max >= 3) pushSpan(out, { text: '...' });
  return out;
}
