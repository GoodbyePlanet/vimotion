import { isWordChar, lineEnd, runEnd, runStart } from './text';

export interface SearchQuery {
  pattern: string;
  forward: boolean;
  /** Match whole keywords only (used by * and #). */
  wholeWord: boolean;
  ignoreCase: boolean;
}

/** Smartcase: ignore case unless the pattern has an uppercase letter. */
export function makeQuery(pattern: string, forward: boolean, wholeWord = false): SearchQuery {
  const ignoreCase = !wholeWord && pattern === pattern.toLowerCase();

  return { pattern, forward, wholeWord, ignoreCase };
}

/** Is [start, end) a whole keyword, with no word character right outside it? */
function isWholeWord(text: string, start: number, end: number): boolean {
  return !isWordChar(text[start - 1]) && !isWordChar(text[end]);
}

/** All match offsets, in order. */
function findAll(text: string, q: SearchQuery): number[] {
  if (!q.pattern) {
    return [];
  }

  const hay = q.ignoreCase ? text.toLowerCase() : text;
  const needle = q.ignoreCase ? q.pattern.toLowerCase() : q.pattern;
  const out: number[] = [];

  for (let i = hay.indexOf(needle); i >= 0; i = hay.indexOf(needle, i + 1)) {
    if (!q.wholeWord || isWholeWord(text, i, i + needle.length)) {
      out.push(i);
    }
  }

  return out;
}

/**
 * Next match strictly after (or before) `from`, wrapping around.
 * `reverse` flips the query's direction (used by N).
 */
export function searchFrom(
  text: string,
  from: number,
  q: SearchQuery,
  reverse = false,
): { pos: number; wrapped: boolean } | null {
  const matches = findAll(text, q);

  if (matches.length === 0) {
    return null;
  }

  const forward = q.forward !== reverse;

  if (forward) {
    const next = matches.find((m) => m > from);

    return next !== undefined ? { pos: next, wrapped: false } : { pos: matches[0], wrapped: true };
  }

  for (let i = matches.length - 1; i >= 0; i--) {
    if (matches[i] < from) {
      return { pos: matches[i], wrapped: false };
    }
  }

  return { pos: matches[matches.length - 1], wrapped: true };
}

/** The keyword under or after the cursor on the current line (for * and #). */
export function wordUnderCursor(text: string, cursor: number): { word: string; start: number } | null {
  const end = lineEnd(text, cursor);
  let p = cursor;

  while (p < end && !isWordChar(text[p])) {
    p++;
  }

  if (p >= end) {
    return null;
  }

  const start = runStart(text, p);

  return { word: text.slice(start, runEnd(text, p)), start };
}
