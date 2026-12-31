import type { MarkColor } from '../core/markup.js';
import type { RunStatus, Status, TuiThemeName } from '../core/types.js';

export const TUI_THEME_NAMES: readonly TuiThemeName[] = [
  'dark',
  'light',
  'high-contrast',
  'colourblind-safe',
  'solarized-dark',
  'solarized-light',
  'nord',
  'dracula',
  'catppuccin',
];
export const TUI_THEME_ENV = 'CASEMANAGER_TUI_THEME';

/** Below this terminal width or height the TUI switches to compact layout (unless overridden). */
export const COMPACT_MAX_COLS = 100;
export const COMPACT_MAX_ROWS = 28;

export function isCompactTerminal(columns: number, rows: number): boolean {
  return columns < COMPACT_MAX_COLS || rows < COMPACT_MAX_ROWS;
}

export interface TuiTheme {
  name: TuiThemeName;
  /** Painted behind the whole TUI so text colours stay legible on any terminal background. */
  background?: string;
  /** Default text colour; undefined leaves the terminal default foreground. */
  foreground?: string;
  heading: string;
  selection: string;
  border: string;
  muted: string;
  command: string;
  warning: string;
  error: string;
  status: Record<Status, string>;
}

/**
 * Highlight palette for markup. Each entry paints its own background and
 * foreground so readability does not depend on the active TUI theme; the
 * default highlight borrows the theme's selection/background pair.
 */
export const MARK_STYLES: Record<MarkColor, { background: string; foreground: string }> = {
  yellow: { background: '#f2d64b', foreground: '#1a1a1a' },
  red: { background: '#f28b82', foreground: '#1a1a1a' },
  green: { background: '#a8d985', foreground: '#1a1a1a' },
  blue: { background: '#9ecbff', foreground: '#1a1a1a' },
  cyan: { background: '#9be7e7', foreground: '#1a1a1a' },
  magenta: { background: '#f0a6f5', foreground: '#1a1a1a' },
};

export function markStyle(theme: TuiTheme, mark: MarkColor | 'default'): { background: string; foreground: string } {
  if (mark === 'default') return { background: theme.selection, foreground: theme.background ?? '#000000' };
  return MARK_STYLES[mark];
}

const DARK_STATUSES: Record<Status, string> = {
  pending: 'gray',
  passed: 'green',
  failed: 'red',
  blocked: 'yellow',
  skipped: 'gray',
};

export const THEMES: Record<TuiThemeName, TuiTheme> = {
  dark: {
    name: 'dark',
    // Explicit like every other theme: with no foreground/background the TUI
    // inherits the terminal defaults, which are black-on-dark (unreadable)
    // on some terminals (e.g. Bazzite) - body text must not depend on them.
    background: '#161616',
    foreground: '#e8e8e8',
    heading: 'cyan',
    selection: 'cyan',
    border: 'blue',
    muted: 'gray',
    command: 'yellow',
    warning: 'yellow',
    error: 'red',
    status: DARK_STATUSES,
  },
  light: {
    name: 'light',
    background: '#ffffff',
    foreground: '#111111',
    heading: '#0047ab',
    selection: '#0047ab',
    border: '#5b6b7f',
    muted: '#4b5563',
    command: '#9a3412',
    warning: '#92400e',
    error: '#b91c1c',
    status: {
      pending: '#6b7280',
      passed: '#15803d',
      failed: '#b91c1c',
      blocked: '#b45309',
      skipped: '#6b7280',
    },
  },
  'high-contrast': {
    name: 'high-contrast',
    background: '#000000',
    foreground: '#ffffff',
    heading: '#ffff00',
    selection: '#00ffff',
    border: '#ffffff',
    muted: '#f2f2f2',
    command: '#ff9e00',
    warning: '#ffff00',
    error: '#ff5252',
    status: {
      pending: '#d6d6d6',
      passed: '#00e676',
      failed: '#ff5252',
      blocked: '#ffb300',
      skipped: '#d6d6d6',
    },
  },
  // Okabe-Ito palette, lightened for a dark terminal: statuses differ in hue
  // and luminance, and every status also carries a shape + text label.
  'colourblind-safe': {
    name: 'colourblind-safe',
    background: '#0b1526',
    foreground: '#f0f4f8',
    heading: '#56b4e9',
    selection: '#f0e442',
    border: '#56b4e9',
    muted: '#b8c6db',
    command: '#e69f00',
    warning: '#e69f00',
    error: '#ff8a7a',
    status: {
      pending: '#b8c6db',
      passed: '#00c48c',
      failed: '#f8766d',
      blocked: '#e69f00',
      skipped: '#9ecae9',
    },
  },
  // Solarized accents slightly brightened for the dark teal background.
  'solarized-dark': {
    name: 'solarized-dark',
    background: '#002b36',
    foreground: '#93a1a1',
    heading: '#268bd2',
    selection: '#2aa198',
    border: '#586e75',
    muted: '#839496',
    command: '#d96c2c',
    warning: '#c19a00',
    error: '#e05a4e',
    status: {
      pending: '#839496',
      passed: '#98b400',
      failed: '#e05a4e',
      blocked: '#c19a00',
      skipped: '#708284',
    },
  },
  'solarized-light': {
    name: 'solarized-light',
    background: '#fdf6e3',
    foreground: '#586e75',
    heading: '#268bd2',
    selection: '#2aa198',
    border: '#93a1a1',
    muted: '#657b83',
    command: '#cb4e16',
    warning: '#9a7500',
    error: '#c02f28',
    status: {
      pending: '#657b83',
      passed: '#6f8f00',
      failed: '#c02f28',
      blocked: '#9a7500',
      skipped: '#93a1a1',
    },
  },
  nord: {
    name: 'nord',
    background: '#2e3440',
    foreground: '#d8dee9',
    heading: '#88c0d0',
    selection: '#81a1c1',
    border: '#4c566a',
    muted: '#a5b0c5',
    command: '#b48ead',
    warning: '#ebcb8b',
    error: '#bf616a',
    status: {
      pending: '#a5b0c5',
      passed: '#a3be8c',
      failed: '#bf616a',
      blocked: '#ebcb8b',
      skipped: '#7b88a1',
    },
  },
  dracula: {
    name: 'dracula',
    background: '#282a36',
    foreground: '#f8f8f2',
    heading: '#bd93f9',
    selection: '#ff79c6',
    border: '#44475a',
    muted: '#a3a6c2',
    command: '#ffb86c',
    warning: '#f1fa8c',
    error: '#ff5555',
    status: {
      pending: '#a3a6c2',
      passed: '#50fa7b',
      failed: '#ff5555',
      blocked: '#f1fa8c',
      skipped: '#7d81a8',
    },
  },
  // Catppuccin Mocha.
  catppuccin: {
    name: 'catppuccin',
    background: '#1e1e2e',
    foreground: '#cdd6f4',
    heading: '#89b4fa',
    selection: '#cba6f7',
    border: '#45475a',
    muted: '#a6adc8',
    command: '#fab387',
    warning: '#f9e2af',
    error: '#f38ba8',
    status: {
      pending: '#a6adc8',
      passed: '#a6e3a1',
      failed: '#f38ba8',
      blocked: '#f9e2af',
      skipped: '#7f849c',
    },
  },
};

export function parseThemeName(value: unknown): TuiThemeName | undefined {
  return typeof value === 'string' && (TUI_THEME_NAMES as readonly string[]).includes(value)
    ? (value as TuiThemeName)
    : undefined;
}

export function nextTheme(name: TuiThemeName): TuiThemeName {
  const idx = TUI_THEME_NAMES.indexOf(name);
  return TUI_THEME_NAMES[(idx + 1) % TUI_THEME_NAMES.length]!;
}

/** Precedence: explicit (CLI --theme / App prop) > env > config > dark. Invalid values are skipped. */
export function resolveThemeName(opts: {
  explicit?: string;
  env?: string | undefined;
  config?: string | undefined;
}): TuiThemeName {
  return parseThemeName(opts.explicit) ?? parseThemeName(opts.env) ?? parseThemeName(opts.config) ?? 'dark';
}

/** Distinct shape per status, so colour is never the only signal (paired with the [LABEL] text). */
export const STATUS_SHAPES: Record<Status, string> = {
  pending: '.',
  passed: '+',
  failed: 'x',
  blocked: '!',
  skipped: '-',
};

export const RUN_STATUS_SHAPES: Record<RunStatus, string> = {
  pending: '.',
  'in-progress': '!',
  completed: '+',
};

/** Word-wrap into lines of at most `width` columns; long words are hard-broken. */
export function wrapText(text: string, width: number): string[] {
  const limit = Math.max(1, width);
  const lines: string[] = [];
  for (const paragraph of text.split('\n')) {
    if (paragraph.length === 0) {
      lines.push('');
      continue;
    }
    let current = '';
    const pushWord = (word: string) => {
      if (current.length > 0 && current.length + 1 + word.length <= limit) {
        current += ` ${word}`;
        return;
      }
      if (current.length > 0) lines.push(current);
      current = word;
      while (current.length > limit) {
        lines.push(current.slice(0, limit));
        current = current.slice(limit);
      }
    };
    for (const word of paragraph.split(/\s+/).filter(Boolean)) pushWord(word);
    lines.push(current);
  }
  return lines.length > 0 ? lines : [''];
}

/**
 * Half-open range around `selected` whose item line counts sum to at most
 * `budget`; the selected item is always included, even if it alone overflows.
 */
export function fitStepRange(
  total: number,
  selected: number,
  budget: number,
  linesAt: (index: number) => number,
): [number, number] {
  if (total <= 0) return [0, 0];
  const sel = Math.min(Math.max(0, selected), total - 1);
  let start = sel;
  let end = sel + 1;
  let used = linesAt(sel);
  for (;;) {
    let grew = false;
    if (end < total && used + linesAt(end) <= budget) {
      used += linesAt(end);
      end += 1;
      grew = true;
    }
    if (start > 0 && used + linesAt(start - 1) <= budget) {
      used += linesAt(start - 1);
      start -= 1;
      grew = true;
    }
    if (!grew) break;
  }
  return [start, end];
}

/** Half-open range from the first item fitting `budget` lines; the first item is always included. */
export function fitRangeFromStart(total: number, budget: number, linesAt: (index: number) => number): [number, number] {
  if (total <= 0) return [0, 0];
  let end = 1;
  let used = linesAt(0);
  while (end < total && used + linesAt(end) <= budget) {
    used += linesAt(end);
    end += 1;
  }
  return [0, end];
}
