import { linewiseRange } from './operators';
import { isBlank, lineEnd, lineIndex, lineStart, lineStartOf, runEnd, runStart, scanBalanced } from './text';

/** A text object selects [start, end). */
export interface TextRange {
  start: number;
  end: number;
  linewise?: boolean;
}

export type TextObjectFn = (text: string, cursor: number, count: number, around: boolean) => TextRange | null;

/**
 * The "a" in aw and a": take the blanks after [start, end), or the blanks
 * before it when there are none after. `ls`/`le` bound the line.
 */
function withBlanks(text: string, start: number, end: number, ls: number, le: number): TextRange {
  if (end < le && isBlank(text[end])) {
    while (end < le && isBlank(text[end])) {
      end++;
    }

    return { start, end };
  }

  while (start > ls && isBlank(text[start - 1])) {
    start--;
  }

  return { start, end };
}

// ---------- words ----------

function wordObject(big: boolean): TextObjectFn {
  return (text, cursor, count, around) => {
    const ls = lineStart(text, cursor);
    const le = lineEnd(text, cursor);

    if (le === ls) {
      return null;
    }

    const pos = Math.min(cursor, le - 1);
    const nextRun = (p: number) => runEnd(text, p, big, le);
    const start = runStart(text, pos, big, ls);
    let end = nextRun(pos);
    const startedOnSpace = isBlank(text[pos]);

    if (!around) {
      // Each extra count adds the next run, alternating word and whitespace.
      for (let i = 1; i < count && end < le; i++) {
        end = nextRun(end);
      }

      return { start, end };
    }

    // "aw" on whitespace: the whitespace plus the following word.
    if (startedOnSpace && end < le) {
      end = nextRun(end);
    }

    for (let i = 1; i < count; i++) {
      while (end < le && isBlank(text[end])) {
        end++;
      }

      if (end < le) {
        end = nextRun(end);
      }
    }

    if (startedOnSpace) {
      return { start, end };
    }

    return withBlanks(text, start, end, ls, le);
  };
}

// ---------- brackets ----------

function bracketObject(open: string, close: string): TextObjectFn {
  return (text, cursor, count, around) => {
    // The unmatched `open` at or before `from`.
    const enclosingOpen = (from: number) => scanBalanced(text, from, -1, close, open, 1);
    let openPos = text[cursor] === open ? cursor : enclosingOpen(text[cursor] === close ? cursor - 1 : cursor);

    for (let n = 1; n < count && openPos !== null; n++) {
      openPos = enclosingOpen(openPos - 1);
    }

    if (openPos === null) {
      return null;
    }

    const closePos = scanBalanced(text, openPos, 1, open, close);

    if (closePos === null) {
      return null;
    }

    if (around) {
      return { start: openPos, end: closePos + 1 };
    }

    const start = openPos + 1;
    const end = closePos;
    // Like Vim: "i{" on a block whose braces sit on their own lines selects
    // the lines in between, linewise.
    const closeLineStart = lineStart(text, end);

    if (
      text[start] === '\n' &&
      closeLineStart > start + 1 &&
      /^[ \t]*$/.test(text.slice(closeLineStart, end))
    ) {
      return { start: start + 1, end: closeLineStart - 1, linewise: true };
    }

    return { start, end };
  };
}

// ---------- quotes ----------

function quoteObject(q: string): TextObjectFn {
  return (text, cursor, _count, around) => {
    const ls = lineStart(text, cursor);
    const le = lineEnd(text, cursor);
    const quotes: number[] = [];

    for (let p = ls; p < le; p++) {
      if (text[p] === q && text[p - 1] !== '\\') {
        quotes.push(p);
      }
    }

    let open = -1;
    let close = -1;
    const at = quotes.indexOf(cursor);

    if (at >= 0) {
      // On a quote: pair it with its neighbour (quotes pair up left to right).
      if (at % 2 === 0) {
        open = quotes[at];
        close = quotes[at + 1] ?? -1;
      } else {
        open = quotes[at - 1];
        close = quotes[at];
      }
    } else {
      const before = quotes.filter((p) => p < cursor);
      const after = quotes.filter((p) => p > cursor);

      if (before.length % 2 === 1 && after.length > 0) {
        open = before[before.length - 1];
        close = after[0];
      } else if (after.length >= 2) {
        // Not inside quotes: use the first quoted string after the cursor.
        open = after[0];
        close = after[1];
      }
    }

    if (open < 0 || close < 0) {
      return null;
    }

    if (!around) {
      return { start: open + 1, end: close };
    }

    return withBlanks(text, open, close + 1, ls, le);
  };
}

// ---------- paragraphs ----------

const paragraphObject: TextObjectFn = (text, cursor, count, around) => {
  const lines = text.split('\n');
  const idx = lineIndex(text, cursor);
  const blank = (i: number) => lines[i].trim() === '';
  const kind = blank(idx);
  let first = idx;

  while (first > 0 && blank(first - 1) === kind) {
    first--;
  }

  let last = idx;

  for (let n = 0; n < count; n++) {
    if (n > 0) {
      last++;
    }

    if (last >= lines.length) {
      break;
    }

    const k = blank(last);

    while (last + 1 < lines.length && blank(last + 1) === k) {
      last++;
    }
  }

  if (around) {
    while (last + 1 < lines.length && blank(last + 1) && !kind) {
      last++;
    }
  }

  last = Math.min(last, lines.length - 1);

  return linewiseRange(text, lineStartOf(text, first), lineStartOf(text, last));
};

export const TEXT_OBJECTS: Record<string, TextObjectFn> = {
  w: wordObject(false),
  W: wordObject(true),
  '(': bracketObject('(', ')'),
  ')': bracketObject('(', ')'),
  b: bracketObject('(', ')'),
  '{': bracketObject('{', '}'),
  '}': bracketObject('{', '}'),
  B: bracketObject('{', '}'),
  '[': bracketObject('[', ']'),
  ']': bracketObject('[', ']'),
  '<': bracketObject('<', '>'),
  '>': bracketObject('<', '>'),
  '"': quoteObject('"'),
  "'": quoteObject("'"),
  '`': quoteObject('`'),
  p: paragraphObject,
};
