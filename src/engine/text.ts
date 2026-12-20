// Pure text helpers. Positions are UTF-16 offsets into the text, like
// HTMLInputElement.selectionStart.

export function lineStart(text: string, pos: number): number {
  if (pos <= 0) {
    return 0;
  }

  return text.lastIndexOf('\n', pos - 1) + 1;
}

/** Offset of the line's terminating '\n', or text.length for the last line. */
export function lineEnd(text: string, pos: number): number {
  const i = text.indexOf('\n', pos);

  return i < 0 ? text.length : i;
}

export function lineIndex(text: string, pos: number): number {
  let n = 0;

  for (let i = text.indexOf('\n'); i >= 0 && i < pos; i = text.indexOf('\n', i + 1)) {
    n++;
  }

  return n;
}

export function lineCount(text: string): number {
  let n = 1;

  for (let i = text.indexOf('\n'); i >= 0; i = text.indexOf('\n', i + 1)) {
    n++;
  }

  return n;
}

/** Start offset of the zero-based line `n` (clamped to the last line). */
export function lineStartOf(text: string, n: number): number {
  let pos = 0;

  for (let i = 0; i < n; i++) {
    const nl = text.indexOf('\n', pos);

    if (nl < 0) {
      break;
    }

    pos = nl + 1;
  }

  return pos;
}

export function column(text: string, pos: number): number {
  return pos - lineStart(text, pos);
}

export function isBlank(ch: string | undefined): boolean {
  return ch === ' ' || ch === '\t';
}

export function isSpace(ch: string | undefined): boolean {
  return ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r' || ch === '\f' || ch === '\v';
}

/** Offset of the first non-blank character on the line containing pos. */
export function firstNonBlank(text: string, pos: number): number {
  const end = lineEnd(text, pos);
  let p = lineStart(text, pos);

  while (p < end && isBlank(text[p])) {
    p++;
  }

  return p;
}

export function indentOf(text: string, pos: number): string {
  const start = lineStart(text, pos);

  return text.slice(start, firstNonBlank(text, pos));
}

/** Clamp a cursor for Normal mode: it may not sit on the '\n' of a non-empty line. */
export function clampNormal(text: string, pos: number): number {
  pos = Math.max(0, Math.min(pos, text.length));
  const start = lineStart(text, pos);
  const end = lineEnd(text, pos);

  if (pos >= end && end > start) {
    return end - 1;
  }

  return pos;
}

const WORD_RE = /[\p{L}\p{N}_]/u;

/** Character class for word motions: 0 = whitespace, 1 = punctuation, 2 = keyword. */
export function charClass(ch: string | undefined, bigWord = false): 0 | 1 | 2 {
  if (ch === undefined || isSpace(ch)) {
    return 0;
  }

  if (bigWord) {
    return 2;
  }

  return WORD_RE.test(ch) ? 2 : 1;
}

export function isWordChar(ch: string | undefined): boolean {
  return ch !== undefined && WORD_RE.test(ch);
}

/** True when pos is the start of an empty line (Vim's word motions stop there). */
export function isEmptyLine(text: string, pos: number): boolean {
  return (pos === text.length || text[pos] === '\n') && (pos === 0 || text[pos - 1] === '\n');
}

export function replaceRange(text: string, start: number, end: number, insert: string): string {
  return text.slice(0, start) + insert + text.slice(end);
}

/** Minimal single-region diff between two strings. */
export function diffText(
  before: string,
  after: string,
): { start: number; removed: string; inserted: string } | null {
  if (before === after) {
    return null;
  }

  let start = 0;
  const max = Math.min(before.length, after.length);

  while (start < max && before[start] === after[start]) {
    start++;
  }

  let endB = before.length;
  let endA = after.length;

  while (endB > start && endA > start && before[endB - 1] === after[endA - 1]) {
    endB--;
    endA--;
  }

  return { start, removed: before.slice(start, endB), inserted: after.slice(start, endA) };
}
