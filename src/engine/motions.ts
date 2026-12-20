import {
  charClass,
  column,
  firstNonBlank,
  isEmptyLine,
  isSpace,
  lineCount,
  lineEnd,
  lineIndex,
  lineStart,
  lineStartOf,
} from './text';

export type MotionType = 'exclusive' | 'inclusive' | 'linewise';

export interface MotionResult {
  pos: number;
  type: MotionType;
  /** Desired column for later j/k. Omitted: use the new position's column. */
  col?: number;
  /** j/k keep the desired column instead of resetting it. */
  keepCol?: boolean;
}

export interface MotionContext {
  text: string;
  cursor: number;
  count: number;
  hasCount: boolean;
  desiredCol: number;
  /** Operator the motion is for, if any ("d", "c", "y", ...). */
  operator?: string;
  /** Character argument for f/F/t/T. */
  arg?: string;
}

export type MotionFn = (ctx: MotionContext) => MotionResult | null;

// ---------- word motions ----------

export function nextWordStart(text: string, pos: number, big: boolean): number {
  const len = text.length;

  if (pos >= len) {
    return len;
  }

  let p = pos;
  const cls = charClass(text[p], big);

  if (cls !== 0) {
    while (p < len && charClass(text[p], big) === cls) {
      p++;
    }
  }

  while (p < len && isSpace(text[p])) {
    if (text[p] === '\n') {
      p++;

      if (p < len && text[p] === '\n') {
        break; // empty line counts as a word
      }

      continue;
    }

    p++;
  }

  return p;
}

export function nextWordEnd(text: string, pos: number, big: boolean): number {
  const len = text.length;
  let p = pos + 1;

  while (p < len && isSpace(text[p])) {
    p++;
  }

  if (p >= len) {
    return Math.max(pos, len - 1);
  }

  const cls = charClass(text[p], big);

  while (p + 1 < len && charClass(text[p + 1], big) === cls) {
    p++;
  }

  return p;
}

export function prevWordStart(text: string, pos: number, big: boolean): number {
  let p = pos - 1;

  while (p >= 0 && isSpace(text[p])) {
    if (isEmptyLine(text, p)) {
      return p;
    }

    p--;
  }

  if (p < 0) {
    return 0;
  }

  const cls = charClass(text[p], big);

  while (p > 0 && charClass(text[p - 1], big) === cls) {
    p--;
  }

  return p;
}

export function prevWordEnd(text: string, pos: number, big: boolean): number {
  let p = pos;
  const cls = charClass(text[p], big);

  if (cls !== 0) {
    while (p >= 0 && charClass(text[p], big) === cls) {
      p--;
    }
  }

  while (p >= 0 && isSpace(text[p])) {
    if (p !== pos && isEmptyLine(text, p)) {
      return p;
    }

    p--;
  }

  return Math.max(p, 0);
}

function repeat(n: number, start: number, step: (p: number) => number): number {
  let p = start;

  for (let i = 0; i < n; i++) {
    const next = step(p);

    if (next === p) {
      break;
    }

    p = next;
  }

  return p;
}

function wordForward(big: boolean): MotionFn {
  return ({ text, cursor, count, operator }) => {
    if (cursor >= text.length) {
      return null;
    }

    // "cw" on a non-blank behaves like "ce" (but stays inside the current word).
    if (operator === 'c' && !isSpace(text[cursor])) {
      let p = cursor;

      for (let i = 0; i < count; i++) {
        if (i === 0) {
          const cls = charClass(text[p], big);

          while (p + 1 < text.length && charClass(text[p + 1], big) === cls) {
            p++;
          }
        } else {
          p = nextWordEnd(text, p, big);
        }
      }

      return { pos: p, type: 'inclusive' };
    }

    let pos = repeat(count, cursor, (p) => nextWordStart(text, p, big));

    // With an operator, "dw" on the last word of a line stops at the line end.
    if (operator && lineIndex(text, pos) > lineIndex(text, cursor)) {
      let q = pos - 1;

      while (q > cursor && isSpace(text[q])) {
        q--;
      }

      pos = Math.max(lineEnd(text, q), cursor + 1);

      if (q === cursor && isSpace(text[cursor])) {
        pos = lineEnd(text, cursor);
      }
    }

    return { pos, type: 'exclusive' };
  };
}

function wordEnd(big: boolean): MotionFn {
  return ({ text, cursor, count }) => ({
    pos: repeat(count, cursor, (p) => nextWordEnd(text, p, big)),
    type: 'inclusive',
  });
}

function wordBackward(big: boolean): MotionFn {
  return ({ text, cursor, count }) => {
    if (cursor === 0) {
      return null;
    }

    return { pos: repeat(count, cursor, (p) => prevWordStart(text, p, big)), type: 'exclusive' };
  };
}

function wordEndBackward(big: boolean): MotionFn {
  return ({ text, cursor, count }) => {
    if (cursor === 0) {
      return null;
    }

    return { pos: repeat(count, cursor, (p) => prevWordEnd(text, p, big)), type: 'inclusive' };
  };
}

// ---------- line motions ----------

/** Position on zero-based line `line` at desired column `col`. */
export function posAtColumn(text: string, line: number, col: number): number {
  const start = lineStartOf(text, line);
  const end = lineEnd(text, start);
  const maxCol = Math.max(0, end - start - 1);

  return start + Math.min(col, maxCol);
}

function verticalMotion(dir: 1 | -1): MotionFn {
  return ({ text, cursor, count, desiredCol }) => {
    const cur = lineIndex(text, cursor);
    const last = lineCount(text) - 1;
    const target = Math.max(0, Math.min(last, cur + dir * count));

    if (target === cur) {
      return null;
    }

    return { pos: posAtColumn(text, target, desiredCol), type: 'linewise', keepCol: true };
  };
}

function lineFirstNonBlankMotion(offset: (count: number) => number): MotionFn {
  return ({ text, cursor, count }) => {
    const cur = lineIndex(text, cursor);
    const target = cur + offset(count);

    if (target < 0 || target > lineCount(text) - 1) {
      return null;
    }

    return { pos: firstNonBlank(text, lineStartOf(text, target)), type: 'linewise' };
  };
}

const lineStartMotion: MotionFn = ({ text, cursor }) => ({ pos: lineStart(text, cursor), type: 'exclusive' });

const firstNonBlankMotion: MotionFn = ({ text, cursor }) => ({
  pos: firstNonBlank(text, cursor),
  type: 'exclusive',
});

const lineEndMotion: MotionFn = ({ text, cursor, count }) => {
  const line = Math.min(lineIndex(text, cursor) + count - 1, lineCount(text) - 1);
  const start = lineStartOf(text, line);
  const end = lineEnd(text, start);

  if (end === start) {
    return { pos: end, type: 'exclusive', col: Infinity };
  }

  return { pos: end - 1, type: 'inclusive', col: Infinity };
};

const gotoLine =
  (defaultLast: boolean): MotionFn =>
  ({ text, count, hasCount }) => {
    const last = lineCount(text) - 1;
    const line = hasCount ? Math.min(Math.max(count - 1, 0), last) : defaultLast ? last : 0;

    return { pos: firstNonBlank(text, lineStartOf(text, line)), type: 'linewise' };
  };

// ---------- horizontal ----------

const left: MotionFn = ({ text, cursor, count }) => {
  const pos = Math.max(lineStart(text, cursor), cursor - count);

  return pos === cursor ? null : { pos, type: 'exclusive' };
};

const right: MotionFn = ({ text, cursor, count, operator }) => {
  const end = lineEnd(text, cursor);
  const limit = operator ? end : Math.max(lineStart(text, cursor), end - 1);
  const pos = Math.min(limit, cursor + count);

  return pos === cursor ? null : { pos, type: 'exclusive' };
};

// ---------- find char ----------

export function findChar(
  text: string,
  cursor: number,
  kind: 'f' | 'F' | 't' | 'T',
  ch: string,
  count: number,
  isRepeat = false,
): number | null {
  const start = lineStart(text, cursor);
  const end = lineEnd(text, cursor);

  if (kind === 'f' || kind === 't') {
    let p = cursor + (kind === 't' && isRepeat ? 1 : 0);

    for (let i = 0; i < count; i++) {
      p = text.indexOf(ch, p + 1);

      if (p < 0 || p >= end) {
        return null;
      }
    }

    return kind === 't' ? p - 1 : p;
  }

  let p = cursor - (kind === 'T' && isRepeat ? 1 : 0);

  for (let i = 0; i < count; i++) {
    p = p - 1 < start ? -1 : text.lastIndexOf(ch, p - 1);

    if (p < start) {
      return null;
    }
  }

  return kind === 'T' ? p + 1 : p;
}

function findMotion(kind: 'f' | 'F' | 't' | 'T'): MotionFn {
  return ({ text, cursor, count, arg }) => {
    if (!arg) {
      return null;
    }

    const pos = findChar(text, cursor, kind, arg, count);

    if (pos === null) {
      return null;
    }

    return { pos, type: kind === 'f' || kind === 't' ? 'inclusive' : 'exclusive' };
  };
}

// ---------- paragraphs and brackets ----------

function paragraphMotion(dir: 1 | -1): MotionFn {
  return ({ text, cursor, count }) => {
    const lines = text.split('\n');
    const last = lines.length - 1;
    let i = lineIndex(text, cursor);

    for (let c = 0; c < count; c++) {
      while (i + dir >= 0 && i + dir <= last && lines[i] === '' && lines[i + dir] === '') {
        i += dir;
      }

      if (lines[i] === '') {
        i += dir;
      }

      while (i >= 0 && i <= last && lines[i] !== '') {
        i += dir;
      }

      if (i < 0 || i > last) {
        break;
      }
    }

    if (i < 0) {
      return { pos: 0, type: 'exclusive' };
    }

    if (i > last) {
      return { pos: text.length, type: 'exclusive' };
    }

    return { pos: lineStartOf(text, i), type: 'exclusive' };
  };
}

const PAIRS: Record<string, string> = { '(': ')', '[': ']', '{': '}', ')': '(', ']': '[', '}': '{' };

export function matchBracket(text: string, pos: number): number | null {
  const open = text[pos];
  const close = PAIRS[open];

  if (!close) {
    return null;
  }

  const forward = open === '(' || open === '[' || open === '{';
  let depth = 0;

  for (let p = pos; p >= 0 && p < text.length; p += forward ? 1 : -1) {
    if (text[p] === open) {
      depth++;
    } else if (text[p] === close && --depth === 0) {
      return p;
    }
  }

  return null;
}

const percent: MotionFn = ({ text, cursor }) => {
  const end = lineEnd(text, cursor);

  for (let p = cursor; p < end; p++) {
    if (PAIRS[text[p]]) {
      const m = matchBracket(text, p);

      return m === null ? null : { pos: m, type: 'inclusive' };
    }
  }

  return null;
};

export const MOTIONS: Record<string, MotionFn> = {
  h: left,
  '<Left>': left,
  '<BS>': left,
  l: right,
  '<Right>': right,
  ' ': right,
  j: verticalMotion(1),
  '<Down>': verticalMotion(1),
  k: verticalMotion(-1),
  '<Up>': verticalMotion(-1),
  '+': lineFirstNonBlankMotion((c) => c),
  '-': lineFirstNonBlankMotion((c) => -c),
  _: lineFirstNonBlankMotion((c) => c - 1),
  w: wordForward(false),
  W: wordForward(true),
  b: wordBackward(false),
  B: wordBackward(true),
  e: wordEnd(false),
  E: wordEnd(true),
  ge: wordEndBackward(false),
  gE: wordEndBackward(true),
  '0': lineStartMotion,
  '<Home>': lineStartMotion,
  '^': firstNonBlankMotion,
  $: lineEndMotion,
  '<End>': lineEndMotion,
  gg: gotoLine(false),
  G: gotoLine(true),
  '}': paragraphMotion(1),
  '{': paragraphMotion(-1),
  '%': percent,
  f: findMotion('f'),
  F: findMotion('F'),
  t: findMotion('t'),
  T: findMotion('T'),
};

/** Motions whose next key is a character argument. */
export const CHAR_ARG_MOTIONS = new Set(['f', 'F', 't', 'T']);

export { column };
