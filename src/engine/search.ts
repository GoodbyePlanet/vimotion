import { isWordChar, lineEnd } from './text';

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

function matchesAt(text: string, hay: string, q: SearchQuery, needle: string, i: number): boolean {
  if (hay.startsWith(needle, i) === false) {
    return false;
  }

  if (!q.wholeWord) {
    return true;
  }

  return !isWordChar(text[i - 1]) && !isWordChar(text[i + needle.length]);
}

/** All match offsets, in order. */
export function findAll(text: string, q: SearchQuery): number[] {
  if (!q.pattern) {
    return [];
  }

  const hay = q.ignoreCase ? text.toLowerCase() : text;
  const needle = q.ignoreCase ? q.pattern.toLowerCase() : q.pattern;
  const out: number[] = [];

  for (let i = hay.indexOf(needle); i >= 0; i = hay.indexOf(needle, i + 1)) {
    if (matchesAt(text, hay, q, needle, i)) {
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

  let s = p;

  while (s > 0 && isWordChar(text[s - 1])) {
    s--;
  }

  let e = p;

  while (e < text.length && isWordChar(text[e])) {
    e++;
  }

  return { word: text.slice(s, e), start: s };
}
