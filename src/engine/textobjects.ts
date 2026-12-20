import { charClass, isBlank, lineEnd, lineStart } from './text';

/** A text object selects [start, end). */
export interface TextRange {
  start: number;
  end: number;
  linewise?: boolean;
}

export type TextObjectFn = (text: string, cursor: number, count: number, around: boolean) => TextRange | null;

// ---------- words ----------

function wordObject(big: boolean): TextObjectFn {
  return (text, cursor, count, around) => {
    const ls = lineStart(text, cursor);
    const le = lineEnd(text, cursor);

    if (le === ls) {
      return null;
    }

    const pos = Math.min(cursor, le - 1);

    const runEnd = (p: number): number => {
      const cls = charClass(text[p], big);

      while (p < le && charClass(text[p], big) === cls) {
        p++;
      }

      return p;
    };

    const runStart = (p: number): number => {
      const cls = charClass(text[p], big);

      while (p > ls && charClass(text[p - 1], big) === cls) {
        p--;
      }

      return p;
    };

    const start = runStart(pos);
    let end = runEnd(pos);
    const startedOnSpace = isBlank(text[pos]);

    if (!around) {
      // Each extra count adds the next run, alternating word and whitespace.
      for (let i = 1; i < count && end < le; i++) {
        end = runEnd(end);
      }

      return { start, end };
    }

    // "aw" on whitespace: the whitespace plus the following word.
    if (startedOnSpace && end < le) {
      end = runEnd(end);
    }

    for (let i = 1; i < count; i++) {
      while (end < le && isBlank(text[end])) {
        end++;
      }

      if (end < le) {
        end = runEnd(end);
      }
    }

    if (startedOnSpace) {
      return { start, end };
    }

    // Include trailing whitespace, or leading whitespace if there is none.
    if (end < le && isBlank(text[end])) {
      while (end < le && isBlank(text[end])) {
        end++;
      }

      return { start, end };
    }

    let s = start;

    while (s > ls && isBlank(text[s - 1])) {
      s--;
    }

    return { start: s, end };
  };
}

// ---------- brackets ----------

function findEnclosingOpen(text: string, from: number, open: string, close: string): number {
  let depth = 0;

  for (let q = from; q >= 0; q--) {
    if (text[q] === close) {
      depth++;
    } else if (text[q] === open) {
      if (depth === 0) {
        return q;
      }

      depth--;
    }
  }

  return -1;
}

function bracketObject(open: string, close: string): TextObjectFn {
  return (text, cursor, count, around) => {
    let openPos: number;

    if (text[cursor] === open) {
      openPos = cursor;
    } else if (text[cursor] === close) {
      openPos = findEnclosingOpen(text, cursor - 1, open, close);
    } else {
      openPos = findEnclosingOpen(text, cursor, open, close);
    }

    for (let n = 1; n < count && openPos >= 0; n++) {
      openPos = findEnclosingOpen(text, openPos - 1, open, close);
    }

    if (openPos < 0) {
      return null;
    }

    // Find the matching close.
    let depth = 0;
    let closePos = -1;

    for (let q = openPos; q < text.length; q++) {
      if (text[q] === open) {
        depth++;
      } else if (text[q] === close && --depth === 0) {
        closePos = q;
        break;
      }
    }

    if (closePos < 0) {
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

    let start = open;
    let end = close + 1;

    if (end < le && isBlank(text[end])) {
      while (end < le && isBlank(text[end])) {
        end++;
      }
    } else {
      while (start > ls && isBlank(text[start - 1])) {
        start--;
      }
    }

    return { start, end };
  };
}

// ---------- paragraphs ----------

const paragraphObject: TextObjectFn = (text, cursor, count, around) => {
  const lines = text.split('\n');
  const starts: number[] = [];
  let off = 0;

  for (const l of lines) {
    starts.push(off);
    off += l.length + 1;
  }

  let idx = 0;

  while (idx + 1 < starts.length && starts[idx + 1] <= cursor) {
    idx++;
  }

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

  return { start: starts[first], end: starts[last] + lines[last].length, linewise: true };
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
