import { firstNonBlank, isBlank, lineEnd, lineIndex, lineStart, lineStartOf } from './text';

const OPERATORS = ['d', 'c', 'y', '>', '<', 'gu', 'gU', 'g~'] as const;

export type Operator = (typeof OPERATORS)[number];

export function isOperator(key: string): key is Operator {
  return (OPERATORS as readonly string[]).includes(key);
}

/** A resolved operator range. For linewise ranges, start/end span whole lines. */
export interface OpRange {
  start: number;
  end: number;
  linewise: boolean;
}

/** Expand a pair of positions into the full lines that contain them. */
export function linewiseRange(text: string, a: number, b: number): OpRange {
  const lo = Math.min(a, b);
  const hi = Math.max(a, b);

  return { start: lineStart(text, lo), end: lineEnd(text, hi), linewise: true };
}

/** The whole lines a range touches (for > and <, which always work on lines). */
export function toLinewise(text: string, r: OpRange): OpRange {
  return r.linewise ? r : linewiseRange(text, r.start, Math.max(r.start, r.end - 1));
}

/** Range covering `count` lines starting at the cursor's line. */
export function linesRange(text: string, cursor: number, count: number): OpRange {
  const first = lineIndex(text, cursor);
  const lastStart = lineStartOf(text, first + count - 1);

  return { start: lineStart(text, cursor), end: lineEnd(text, lastStart), linewise: true };
}

/** Text of a linewise range as Vim stores it: lines plus a trailing newline. */
export function linewiseText(text: string, r: OpRange): string {
  return `${text.slice(r.start, r.end)}\n`;
}

/**
 * Delete whole lines. Returns the new text and where the cursor lands
 * (first non-blank of the line that took their place).
 */
export function deleteLines(text: string, r: OpRange): { text: string; cursor: number } {
  let from = r.start;
  let to = r.end;

  if (to < text.length) {
    to += 1; // eat the trailing newline
  } else if (from > 0) {
    from -= 1; // last line: eat the preceding newline instead
  }

  const next = text.slice(0, from) + text.slice(to);
  const at = Math.min(from === r.start ? from : lineStart(next, from), next.length);

  return { text: next, cursor: firstNonBlank(next, at) };
}

export function toggleCase(s: string): string {
  let out = '';

  for (const ch of s) {
    const up = ch.toUpperCase();

    out += ch === up ? ch.toLowerCase() : up;
  }

  return out;
}

/** Indent (dir 1) or dedent (dir -1) each non-empty line in [start, end]. */
export function shiftLines(text: string, r: OpRange, dir: 1 | -1, width: number): string {
  const block = text.slice(r.start, r.end);
  const pad = ' '.repeat(width);
  const shifted = block
    .split('\n')
    .map((line) => {
      if (dir === 1) {
        return line === '' ? line : pad + line;
      }

      let i = 0;
      let col = 0;

      while (i < line.length && isBlank(line[i]) && col < width) {
        col += line[i] === '\t' ? width : 1;
        i++;
      }

      return line.slice(i);
    })
    .join('\n');

  return text.slice(0, r.start) + shifted + text.slice(r.end);
}

/** Join `count` lines (at least two) starting at the cursor's line, like J. */
export function joinLines(
  text: string,
  cursor: number,
  count: number,
  insertSpace = true,
): { text: string; cursor: number } | null {
  const joins = Math.max(1, count - 1);
  let t = text;
  let at = cursor;

  for (let i = 0; i < joins; i++) {
    const nl = lineEnd(t, at);

    if (nl >= t.length) {
      return i === 0 ? null : { text: t, cursor: at };
    }

    const next = firstNonBlank(t, nl + 1);
    let left = nl;

    if (insertSpace) {
      while (left > lineStart(t, nl) && isBlank(t[left - 1])) {
        left--;
      }
    }

    const nextChar = t[next];
    const sep = !insertSpace || nextChar === undefined || nextChar === '\n' || nextChar === ')' || left === lineStart(t, nl) ? '' : ' ';

    t = t.slice(0, left) + sep + t.slice(next);
    at = left;
  }

  return { text: t, cursor: at };
}
