import { type Key, isPrintable, keysToDisplay } from './keynotation';
import type { MapMode } from './mappings';
import { CHAR_ARG_MOTIONS, findChar, MOTIONS, type MotionResult, posAtColumn } from './motions';
import {
  deleteLines,
  joinLines,
  linesRange,
  linewiseRange,
  linewiseText,
  type OpRange,
  shiftLines,
  toggleCase,
} from './operators';
import { type ClipboardBridge, Registers } from './registers';
import { makeQuery, type SearchQuery, searchFrom, wordUnderCursor } from './search';
import {
  charClass,
  clampNormal,
  column,
  diffText,
  firstNonBlank,
  indentOf,
  isBlank,
  isSpace,
  isWordChar,
  lineCount,
  lineEnd,
  lineIndex,
  lineStart,
  lineStartOf,
  replaceRange,
} from './text';
import { TEXT_OBJECTS } from './textobjects';
import { type Snapshot, UndoStack } from './undo';

export type Mode = 'normal' | 'insert' | 'visual' | 'visualLine' | 'cmdline';

export interface EngineOptions {
  /** textarea (true) or single-line input (false). */
  multiline: boolean;
  tabWidth: number;
  autoCloseBrackets: boolean;
  /** Lines moved by <C-d>/<C-u> when no count is given. */
  scrollLines: () => number;
}

export interface Effects {
  /** Range to flash after a yank. */
  yank?: { start: number; end: number };
  /** Lines to scroll the field (positive = down). */
  scroll?: number;
  /** Short status message ("Pattern not found: foo"). */
  message?: string;
}

interface Pending {
  /** Every key of the command so far, for the pending display. */
  keys: Key[];
  /** Keys of the command without counts, for dot repeat. */
  repeatKeys: Key[];
  register?: string;
  count1: string;
  op?: string;
  count2: string;
  /** Multi-key prefix waiting for its next key: g, ", f/F/t/T, r, i/a. */
  prefix: string;
}

interface InsertSession {
  before: Snapshot;
  baseline: string;
  count: number;
  /** Text inserted before each repetition when a count is given (o/O). */
  repeatPrefix: string;
  /** Command keys for dot repeat, or null when not repeatable. */
  repeatKeys: Key[] | null;
  repeatCount: number | null;
}

interface CmdLine {
  type: '/' | '?';
  text: string;
  returnMode: 'normal' | 'visual' | 'visualLine';
  pending: Pending;
}

interface LastChange {
  keys: Key[];
  count: number | null;
  insertText?: string;
}

const OPERATORS = new Set(['d', 'c', 'y', '>', '<']);
const G_OPERATORS = new Set(['u', 'U', '~']);
const ESCAPES = new Set(['<Esc>', '<C-[>', '<C-c>']);
const OPEN_PAIRS: Record<string, string> = { '(': ')', '[': ']', '{': '}' };
const CLOSERS = new Set([')', ']', '}']);
const QUOTES = new Set(['"', "'", '`']);
const MAX_COUNT = 9999;

function emptyPending(): Pending {
  return { keys: [], repeatKeys: [], count1: '', count2: '', prefix: '' };
}

/**
 * The Vim engine. It owns the text, cursor, mode, registers and undo history
 * of one editable field and knows nothing about the DOM: feed it keys, then
 * read `text`, `cursor`, `mode` and `takeEffects()`.
 */
export class Vim {
  text = '';
  cursor = 0;
  mode: Mode = 'normal';
  /** Visual-mode anchor (the end that does not move). */
  anchor = 0;
  /** Column j/k try to keep. */
  desiredCol = 0;

  readonly undo = new UndoStack();
  registers: Registers;
  cmdline: CmdLine | null = null;

  private p: Pending = emptyPending();
  private insert: InsertSession | null = null;
  private lastSearch: SearchQuery | null = null;
  private lastFind: { kind: 'f' | 'F' | 't' | 'T'; ch: string } | null = null;
  private lastChange: LastChange | null = null;
  private replaying = false;
  private effects: Effects = {};

  constructor(
    public options: EngineOptions,
    registers?: Registers,
  ) {
    this.registers = registers ?? new Registers();
  }

  // ---------------------------------------------------------------- public

  /** Replace the engine's view of the field (call before feeding keys). */
  sync(text: string, cursor: number): void {
    cursor = Math.max(0, Math.min(cursor, text.length));

    if (this.mode === 'normal') {
      cursor = clampNormal(text, cursor);
    }

    // Only an outside change (typing, a click) resets the column j/k remember.
    if (text !== this.text || cursor !== this.cursor) {
      this.desiredCol = column(text, cursor);
    }

    this.text = text;
    this.cursor = cursor;
  }

  setClipboard(bridge: ClipboardBridge | null, sync: boolean): void {
    this.registers.setClipboard(bridge);
    this.registers.clipboardSync = sync;
  }

  /** Enter a mode directly (on focus, from mouse selection...). */
  setMode(mode: 'normal' | 'insert'): void {
    this.p = emptyPending();
    this.cmdline = null;

    if (mode === 'insert') {
      if (this.mode !== 'insert') {
        this.beginInsert(this.cursor, { repeatKeys: null });
      }

      return;
    }

    if (this.mode === 'insert') {
      this.endInsert(false);
    }

    this.mode = 'normal';
    this.cursor = clampNormal(this.text, this.cursor);
  }

  /** Start Visual mode with the given anchor and cursor (mouse selection). */
  setVisual(anchor: number, cursor: number): void {
    if (this.mode === 'insert') {
      this.endInsert(false);
    }

    this.p = emptyPending();
    this.mode = 'visual';
    this.anchor = anchor;
    this.cursor = cursor;
  }

  /** The Vim mode used for looking up mappings, or null when none apply. */
  mappingMode(): MapMode | null {
    if (this.mode === 'insert') {
      return 'i';
    }

    if (this.mode === 'cmdline') {
      return null;
    }

    if (this.p.prefix !== '' && this.p.prefix !== 'g') {
      return null;
    }

    if (this.mode === 'visual' || this.mode === 'visualLine') {
      return 'v';
    }

    return this.p.op ? 'o' : 'n';
  }

  /** Text for the pending-command indicator. */
  pendingDisplay(): string {
    if (this.cmdline) {
      return `${this.cmdline.type}${this.cmdline.text}`;
    }

    return keysToDisplay(this.p.keys);
  }

  /** In Insert mode, should this key go to the engine instead of the browser? */
  wantsInsertKey(key: Key): boolean {
    if (key === '<Esc>' || key === '<C-[>') {
      return true;
    }

    if (key === '<C-w>' || key === '<C-u>' || key === '<C-h>') {
      return true;
    }

    if (!this.options.autoCloseBrackets) {
      return false;
    }

    if (key in OPEN_PAIRS || CLOSERS.has(key) || QUOTES.has(key)) {
      return true;
    }

    return key === '<BS>' && this.betweenPair();
  }

  /** Current selection range for Visual modes, [start, end). */
  visualRange(): OpRange {
    const s = Math.min(this.anchor, this.cursor);
    const e = Math.max(this.anchor, this.cursor);

    if (this.mode === 'visualLine') {
      return linewiseRange(this.text, s, e);
    }

    return { start: s, end: Math.min(e + 1, this.text.length), linewise: false };
  }

  takeEffects(): Effects {
    const e = this.effects;

    this.effects = {};

    return e;
  }

  /** Feed one key. Returns false when the key was not used (let the browser have it). */
  feed(key: Key): boolean {
    switch (this.mode) {
      case 'insert':
        return this.handleInsert(key);

      case 'cmdline':
        return this.handleCmdline(key);

      default:
        return this.handleCommand(key);
    }
  }

  /**
   * Remove `s` from just before the cursor if it is there (used to take back
   * keys of an Insert-mode mapping such as "jj" that were already typed).
   */
  removeBeforeCursor(s: string): boolean {
    if (s === '' || this.cursor < s.length || this.text.slice(this.cursor - s.length, this.cursor) !== s) {
      return false;
    }

    this.deleteBefore(s.length);

    return true;
  }

  /**
   * A browser paste (Cmd/Ctrl+V). Normal mode puts it after the cursor and
   * Visual mode replaces the selection, as Neovim does.
   */
  pasteText(raw: string): void {
    let text = raw.replace(/\r\n?/g, '\n');

    if (!this.options.multiline) {
      text = text.replace(/\n/g, ' ');
    }

    if (text === '') {
      return;
    }

    if (this.mode === 'insert') {
      this.insertText(text);

      return;
    }

    this.saveUndo();
    let at: number;

    if (this.isVisual) {
      const r = this.visualRange();

      this.text = replaceRange(this.text, r.start, r.end, '');
      at = r.start;
    } else {
      at = lineEnd(this.text, this.cursor) === this.cursor ? this.cursor : this.cursor + 1;
    }

    this.text = replaceRange(this.text, at, at, text);
    this.mode = 'normal';
    this.p = emptyPending();
    this.cursor = clampNormal(this.text, at + text.length - 1);
    this.desiredCol = column(this.text, this.cursor);
  }

  /** Insert text at the cursor in Insert mode (used by dot repeat and paste). */
  insertText(s: string): void {
    this.text = replaceRange(this.text, this.cursor, this.cursor, s);
    this.cursor += s.length;
  }

  // ------------------------------------------------------- command parsing

  private get isVisual(): boolean {
    return this.mode === 'visual' || this.mode === 'visualLine';
  }

  private count(): number {
    const a = this.p.count1 ? parseInt(this.p.count1, 10) : 1;
    const b = this.p.count2 ? parseInt(this.p.count2, 10) : 1;

    return Math.min(a * b, MAX_COUNT);
  }

  private hasCount(): boolean {
    return this.p.count1 !== '' || this.p.count2 !== '';
  }

  private cancel(): boolean {
    this.p = emptyPending();

    return true;
  }

  private handleCommand(key: Key): boolean {
    const p = this.p;

    p.keys.push(key);

    if (ESCAPES.has(key)) {
      const hadPending = p.keys.length > 1;

      this.p = emptyPending();

      if (this.isVisual) {
        this.exitVisual();

        return true;
      }

      return hadPending;
    }

    // Keys that complete a prefix.
    if (p.prefix !== '') {
      const prefix = p.prefix;

      p.prefix = '';
      p.repeatKeys.push(key);

      return this.handlePrefixed(prefix, key);
    }

    // Counts.
    const counting = p.op ? 'count2' : 'count1';

    if (/^[1-9]$/.test(key) || (key === '0' && p[counting] !== '')) {
      p[counting] += key;

      return true;
    }

    p.repeatKeys.push(key);

    if (key === '"' && !p.op) {
      return this.setPrefix('"');
    }

    if (CHAR_ARG_MOTIONS.has(key)) {
      return this.setPrefix(key);
    }

    if (key === 'g') {
      return this.setPrefix('g');
    }

    if ((p.op || this.isVisual) && (key === 'i' || key === 'a')) {
      return this.setPrefix(key);
    }

    // guu / gUU / g~~ : the operator's last key doubles it.
    if (p.op && p.op.length === 2 && key === p.op[1]) {
      return this.doubledOperator(p.op);
    }

    if (OPERATORS.has(key)) {
      return this.operatorKey(key);
    }

    if (key in MOTIONS) {
      return this.motion(() => MOTIONS[key](this.motionContext()));
    }

    if (key === ';' || key === ',') {
      return this.repeatFind(key === ',');
    }

    if (key === 'n' || key === 'N') {
      return this.motion(() => this.searchNext(key === 'N'));
    }

    if (key === '*' || key === '#') {
      return this.motion(() => this.searchWord(key === '*'));
    }

    if (key === '/' || key === '?') {
      return this.startCmdline(key);
    }

    if (p.op) {
      return this.cancel(); // unknown key after an operator
    }

    if (this.isVisual) {
      return this.visualCommand(key);
    }

    return this.normalCommand(key);
  }

  private setPrefix(prefix: string): boolean {
    this.p.prefix = prefix;

    return true;
  }

  private handlePrefixed(prefix: string, key: Key): boolean {
    switch (prefix) {
      case '"':
        if (/^[a-zA-Z0-9"+*_]$/.test(key)) {
          this.p.register = key;

          return true;
        }

        return this.cancel();

      case 'f':
      case 'F':
      case 't':
      case 'T': {
        if (!isPrintable(key)) {
          return this.cancel();
        }

        this.lastFind = { kind: prefix, ch: key };

        return this.motion(() => MOTIONS[prefix]({ ...this.motionContext(), arg: key }));
      }

      case 'r':
        return this.replaceChars(key);

      case 'i':
      case 'a':
        return this.textObject(key, prefix === 'a');

      case 'g':
        return this.gCommand(key);

      default:
        return this.cancel();
    }
  }

  private gCommand(key: Key): boolean {
    const p = this.p;

    if (key === 'g' || key === 'e' || key === 'E') {
      const name = `g${key}`;

      return this.motion(() => MOTIONS[name](this.motionContext()));
    }

    if (G_OPERATORS.has(key)) {
      const op = `g${key}`;

      if (this.isVisual) {
        return this.applyVisual(op);
      }

      if (p.op === op) {
        return this.doubledOperator(op);
      }

      if (p.op) {
        return this.cancel();
      }

      p.op = op;

      return true;
    }

    if (key === 'J' && !p.op) {
      if (this.isVisual) {
        return this.visualJoin(false);
      }

      return this.join(false);
    }

    return this.cancel();
  }

  private operatorKey(key: Key): boolean {
    const p = this.p;

    if (this.isVisual) {
      return this.applyVisual(key);
    }

    if (p.op === key) {
      return this.doubledOperator(key);
    }

    if (p.op) {
      return this.cancel();
    }

    p.op = key;

    return true;
  }

  private motionContext() {
    return {
      text: this.text,
      cursor: this.cursor,
      count: this.count(),
      hasCount: this.hasCount(),
      desiredCol: this.desiredCol,
      operator: this.p.op,
    };
  }

  /** Run a motion: move the cursor, extend the selection, or apply the pending operator. */
  private motion(compute: () => MotionResult | null): boolean {
    const res = compute();

    if (!res) {
      return this.cancel();
    }

    if (this.p.op) {
      return this.operatorOverMotion(res);
    }

    let pos = res.pos;

    if (this.mode === 'normal') {
      pos = clampNormal(this.text, pos);
    } else {
      pos = Math.max(0, Math.min(pos, this.text.length));
    }

    this.cursor = pos;

    if (!res.keepCol) {
      this.desiredCol = res.col ?? column(this.text, pos);
    }

    return this.cancel();
  }

  private operatorOverMotion(res: MotionResult): boolean {
    const text = this.text;
    let range: OpRange;

    if (res.type === 'linewise') {
      range = linewiseRange(text, this.cursor, res.pos);
    } else {
      const start = Math.min(this.cursor, res.pos);
      let end = Math.max(this.cursor, res.pos);

      if (res.type === 'inclusive') {
        end = Math.min(end + 1, text.length);
      }

      range = { start, end, linewise: false };

      // Vim's rule for exclusive motions ending in column 0 of a later line.
      if (
        res.type === 'exclusive' &&
        end > start &&
        end === lineStart(text, end) &&
        lineIndex(text, end) > lineIndex(text, start)
      ) {
        range.end = end - 1;

        if (start <= firstNonBlank(text, start)) {
          range = linewiseRange(text, start, end - 1);
        }
      }
    }

    return this.applyOperator(this.p.op!, range, res.pos);
  }

  private doubledOperator(op: string): boolean {
    return this.applyOperator(op, linesRange(this.text, this.cursor, this.count()));
  }

  private textObject(key: Key, around: boolean): boolean {
    const fn = TEXT_OBJECTS[key];

    if (!fn) {
      return this.cancel();
    }

    const res = fn(this.text, this.cursor, this.count(), around);

    if (!res) {
      return this.cancel();
    }

    if (this.isVisual) {
      this.anchor = res.start;
      this.cursor = Math.max(res.start, res.end - 1);

      if (res.linewise) {
        this.mode = 'visualLine';
      }

      return this.cancel();
    }

    if (res.end <= res.start && !res.linewise && this.p.op !== 'c') {
      return this.cancel();
    }

    return this.applyOperator(this.p.op!, { start: res.start, end: res.end, linewise: !!res.linewise });
  }

  private repeatFind(reverse: boolean): boolean {
    const lf = this.lastFind;

    if (!lf) {
      return this.cancel();
    }

    const flip: Record<string, 'f' | 'F' | 't' | 'T'> = { f: 'F', F: 'f', t: 'T', T: 't' };
    const kind = reverse ? flip[lf.kind] : lf.kind;

    return this.motion(() => {
      const pos = findChar(this.text, this.cursor, kind, lf.ch, this.count(), true);

      if (pos === null) {
        return null;
      }

      return { pos, type: kind === 'f' || kind === 't' ? 'inclusive' : 'exclusive' };
    });
  }

  // ---------------------------------------------------------------- search

  private runSearch(q: SearchQuery, from: number, reverse: boolean, count: number): MotionResult | null {
    let pos = from;

    for (let i = 0; i < count; i++) {
      const r = searchFrom(this.text, pos, q, reverse);

      if (!r) {
        this.effects.message = `Pattern not found: ${q.pattern}`;

        return null;
      }

      if (r.wrapped) {
        this.effects.message = q.forward !== reverse ? 'Search hit BOTTOM, continuing at TOP' : 'Search hit TOP, continuing at BOTTOM';
      }

      pos = r.pos;
    }

    return { pos, type: 'exclusive' };
  }

  private searchNext(reverse: boolean): MotionResult | null {
    if (!this.lastSearch) {
      this.effects.message = 'No previous search';

      return null;
    }

    return this.runSearch(this.lastSearch, this.cursor, reverse, this.count());
  }

  private searchWord(forward: boolean): MotionResult | null {
    const w = wordUnderCursor(this.text, this.cursor);

    if (!w) {
      this.effects.message = 'No string under cursor';

      return null;
    }

    this.lastSearch = makeQuery(w.word, forward, true);

    return this.runSearch(this.lastSearch, w.start, false, this.count());
  }

  private startCmdline(type: string): boolean {
    const returnMode = this.mode === 'visual' || this.mode === 'visualLine' ? this.mode : 'normal';

    this.cmdline = { type: type as '/' | '?', text: '', returnMode, pending: this.p };
    this.mode = 'cmdline';

    return true;
  }

  private handleCmdline(key: Key): boolean {
    const cl = this.cmdline!;

    const leave = () => {
      this.mode = cl.returnMode;
      this.cmdline = null;
    };

    if (ESCAPES.has(key)) {
      leave();

      return this.cancel();
    }

    if (key === '<CR>') {
      leave();
      const pattern = cl.text || this.lastSearch?.pattern;

      if (!pattern) {
        return this.cancel();
      }

      this.p = cl.pending;
      this.p.repeatKeys.push(...[...cl.text], '<CR>');
      this.lastSearch = makeQuery(pattern, cl.type === '/');
      const q = this.lastSearch;

      return this.motion(() => this.runSearch(q, this.cursor, false, this.count()));
    }

    if (key === '<BS>' || key === '<C-h>') {
      if (cl.text === '') {
        leave();

        return this.cancel();
      }

      cl.text = [...cl.text].slice(0, -1).join('');

      return true;
    }

    if (key === '<C-u>') {
      cl.text = '';

      return true;
    }

    if (key === '<C-w>') {
      cl.text = cl.text.replace(/\s*\S+\s*$/, '');

      return true;
    }

    if (isPrintable(key)) {
      cl.text += key;
    }

    return true;
  }

  // ------------------------------------------------------------- operators

  private snapshot(): Snapshot {
    return { text: this.text, cursor: this.cursor };
  }

  private saveUndo(): void {
    this.undo.push(this.snapshot());
  }

  /** Remember the finished command for "." (non-insert changes). */
  private recordChange(): void {
    if (this.replaying) {
      return;
    }

    this.lastChange = {
      keys: [...this.p.repeatKeys],
      count: this.hasCount() ? this.count() : null,
    };
  }

  private applyOperator(op: string, range: OpRange, motionPos?: number): boolean {
    const text = this.text;
    const reg = this.p.register;
    const content = range.linewise ? linewiseText(text, range) : text.slice(range.start, range.end);

    switch (op) {
      case 'y': {
        this.registers.store(reg, { text: content, linewise: range.linewise }, 'yank');
        this.effects.yank = { start: range.start, end: range.end };

        if (!range.linewise) {
          this.cursor = range.start;
        } else if (motionPos !== undefined && motionPos < this.cursor && lineIndex(text, range.start) < lineIndex(text, this.cursor)) {
          this.cursor = posAtColumn(text, lineIndex(text, range.start), column(text, this.cursor));
        }

        this.cursor = clampNormal(this.text, this.cursor);

        return this.cancel();
      }

      case 'd': {
        this.saveUndo();
        this.registers.store(reg, { text: content, linewise: range.linewise }, 'delete');

        if (range.linewise) {
          const r = deleteLines(text, range);

          this.text = r.text;
          this.cursor = r.cursor;
        } else {
          this.text = replaceRange(text, range.start, range.end, '');
          this.cursor = clampNormal(this.text, range.start);
        }

        this.desiredCol = column(this.text, this.cursor);
        this.recordChange();

        return this.cancel();
      }

      case 'c': {
        const before = this.snapshot();

        this.registers.store(reg, { text: content, linewise: range.linewise }, 'delete');
        let at = range.start;

        if (range.linewise) {
          const indent = indentOf(text, range.start);

          this.text = replaceRange(text, range.start, range.end, indent);
          at = range.start + indent.length;
        } else {
          this.text = replaceRange(text, range.start, range.end, '');
        }

        this.beginInsert(at, { before, repeatKeys: this.p.repeatKeys });
        this.p = emptyPending();

        return true;
      }

      case '>':
      case '<': {
        this.saveUndo();
        const lines = range.linewise ? range : linewiseRange(text, range.start, Math.max(range.start, range.end - 1));

        this.text = shiftLines(text, lines, op === '>' ? 1 : -1, this.options.tabWidth);
        this.cursor = firstNonBlank(this.text, lines.start);
        this.recordChange();

        return this.cancel();
      }

      case 'gu':
      case 'gU':
      case 'g~': {
        this.saveUndo();
        const slice = text.slice(range.start, range.end);
        const changed = op === 'gu' ? slice.toLowerCase() : op === 'gU' ? slice.toUpperCase() : toggleCase(slice);

        this.text = replaceRange(text, range.start, range.end, changed);
        this.cursor = clampNormal(this.text, range.start);
        this.recordChange();

        return this.cancel();
      }

      default:
        return this.cancel();
    }
  }

  // ------------------------------------------------------- normal commands

  private normalCommand(key: Key): boolean {
    const count = this.count();
    const text = this.text;
    const c = this.cursor;

    switch (key) {
      case 'i':
      case '<Insert>':
        return this.startInsert(c, count);

      case 'a':
        return this.startInsert(lineEnd(text, c) > c ? c + 1 : c, count);

      case 'I':
        return this.startInsert(firstNonBlank(text, c), count);

      case 'A':
        return this.startInsert(lineEnd(text, c), count);

      case 'o':
      case 'O':
        return this.openLine(key === 'O', count);

      case 'x':
      case '<Del>': {
        const end = Math.min(c + count, lineEnd(text, c));

        if (end <= c) {
          return this.cancel();
        }

        return this.applyOperator('d', { start: c, end, linewise: false });
      }

      case 'X': {
        const start = Math.max(lineStart(text, c), c - count);

        if (start >= c) {
          return this.cancel();
        }

        return this.applyOperator('d', { start, end: c, linewise: false });
      }

      case 's': {
        const end = Math.min(c + count, lineEnd(text, c));

        return this.applyOperator('c', { start: c, end, linewise: false });
      }

      case 'S':
        return this.applyOperator('c', linesRange(text, c, count));

      case 'C':
      case 'D': {
        const lastLine = Math.min(lineIndex(text, c) + count - 1, lineCount(text) - 1);
        const end = lineEnd(text, lineStartOf(text, lastLine));

        return this.applyOperator(key === 'C' ? 'c' : 'd', { start: c, end, linewise: false });
      }

      case 'Y':
        return this.applyOperator('y', linesRange(text, c, count));

      case 'p':
      case 'P':
        return this.put(key === 'P', count);

      case 'r':
        return this.setPrefix('r');

      case 'J':
        return this.join(true);

      case '~': {
        const end = Math.min(c + count, lineEnd(text, c));

        if (end <= c) {
          return this.cancel();
        }

        this.saveUndo();
        this.text = replaceRange(text, c, end, toggleCase(text.slice(c, end)));
        this.cursor = clampNormal(this.text, end);
        this.recordChange();

        return this.cancel();
      }

      case 'u':
        return this.undoRedo(false, count);

      case '<C-r>':
        return this.undoRedo(true, count);

      case '.':
        return this.repeatLastChange();

      case 'v':
      case 'V':
        this.mode = key === 'v' ? 'visual' : 'visualLine';
        this.anchor = c;

        return this.cancel();

      case '<C-d>':
      case '<C-u>':
        return this.scroll(key === '<C-d>' ? 1 : -1);

      default:
        this.cancel();

        // Swallow stray printable keys so they never type into the field.
        return isPrintable(key);
    }
  }

  private startInsert(at: number, count: number): boolean {
    this.beginInsert(at, { count, repeatKeys: this.p.repeatKeys, repeatCount: this.hasCount() ? count : null });
    this.p = emptyPending();

    return true;
  }

  private openLine(above: boolean, count: number): boolean {
    const text = this.text;
    const c = this.cursor;

    if (!this.options.multiline) {
      return this.startInsert(above ? 0 : text.length, count);
    }

    const before = this.snapshot();
    const indent = indentOf(text, c);
    let at: number;

    if (above) {
      const ls = lineStart(text, c);

      this.text = replaceRange(text, ls, ls, `${indent}\n`);
      at = ls + indent.length;
    } else {
      const le = lineEnd(text, c);

      this.text = replaceRange(text, le, le, `\n${indent}`);
      at = le + 1 + indent.length;
    }

    this.beginInsert(at, {
      before,
      count,
      repeatPrefix: `\n${indent}`,
      repeatKeys: this.p.repeatKeys,
      repeatCount: this.hasCount() ? count : null,
    });
    this.p = emptyPending();

    return true;
  }

  private put(before: boolean, count: number): boolean {
    const reg = this.registers.get(this.p.register);

    if (!reg || reg.text === '') {
      return this.cancel();
    }

    this.saveUndo();
    const text = this.text;
    const c = this.cursor;

    if (reg.linewise && this.options.multiline) {
      const body = reg.text.endsWith('\n') ? reg.text.slice(0, -1) : reg.text;
      const block = Array(count).fill(body).join('\n');

      if (before) {
        const at = lineStart(text, c);

        this.text = replaceRange(text, at, at, `${block}\n`);
        this.cursor = firstNonBlank(this.text, at);
      } else {
        const at = lineEnd(text, c);

        this.text = replaceRange(text, at, at, `\n${block}`);
        this.cursor = firstNonBlank(this.text, at + 1);
      }
    } else {
      let body = reg.text;

      if (!this.options.multiline) {
        body = body.replace(/\n+$/, '').replace(/\n/g, ' ');
      }

      body = body.repeat(count);
      const at = before || lineEnd(text, c) === c ? c : c + 1;

      this.text = replaceRange(text, at, at, body);
      this.cursor = clampNormal(this.text, at + Math.max(0, body.length - 1));
    }

    this.recordChange();

    return this.cancel();
  }

  private replaceChars(key: Key): boolean {
    const ch = key === '<CR>' ? '\n' : key;

    if (!isPrintable(ch) && ch !== '\n') {
      return this.cancel();
    }

    if (this.isVisual) {
      const r = this.visualRange();

      this.saveUndo();
      const slice = this.text.slice(r.start, r.end).replace(/[^\n]/g, ch);

      this.text = replaceRange(this.text, r.start, r.end, slice);
      this.exitVisual(r.start);

      return this.cancel();
    }

    const count = this.count();
    const c = this.cursor;
    const end = c + count;

    if (end > lineEnd(this.text, c)) {
      return this.cancel();
    }

    this.saveUndo();
    const replacement = ch === '\n' ? '\n' : ch.repeat(count);

    this.text = replaceRange(this.text, c, end, replacement);
    this.cursor = ch === '\n' ? c + 1 : end - 1;
    this.recordChange();

    return this.cancel();
  }

  private join(spaces: boolean): boolean {
    if (!this.options.multiline) {
      return this.cancel();
    }

    const r = joinLines(this.text, this.cursor, Math.max(2, this.count()), spaces);

    if (!r) {
      return this.cancel();
    }

    this.saveUndo();
    this.text = r.text;
    this.cursor = clampNormal(r.text, r.cursor);
    this.recordChange();

    return this.cancel();
  }

  private undoRedo(redo: boolean, count: number): boolean {
    for (let i = 0; i < count; i++) {
      const snap = redo ? this.undo.redo(this.snapshot()) : this.undo.undo(this.snapshot());

      if (!snap) {
        this.effects.message = redo ? 'Already at newest change' : 'Already at oldest change';
        break;
      }

      this.text = snap.text;
      this.cursor = clampNormal(snap.text, snap.cursor);
    }

    this.desiredCol = column(this.text, this.cursor);

    return this.cancel();
  }

  private repeatLastChange(): boolean {
    const lc = this.lastChange;
    const override = this.hasCount() ? this.count() : null;

    this.p = emptyPending();

    if (!lc) {
      return true;
    }

    const count = override ?? lc.count;
    const keys = [...(count ? String(count).split('') : []), ...lc.keys];

    this.replaying = true;

    try {
      for (const k of keys) {
        this.feed(k);
      }

      if (this.mode === 'insert') {
        if (lc.insertText) {
          this.insertText(lc.insertText);
        }

        this.feed('<Esc>');
      }
    } finally {
      this.replaying = false;
    }

    return true;
  }

  private scroll(dir: 1 | -1): boolean {
    const lines = this.hasCount() ? this.count() : Math.max(1, this.options.scrollLines());
    const cur = lineIndex(this.text, this.cursor);
    const target = Math.max(0, Math.min(lineCount(this.text) - 1, cur + dir * lines));

    this.cursor = posAtColumn(this.text, target, this.desiredCol);

    if (this.mode === 'normal') {
      this.cursor = clampNormal(this.text, this.cursor);
    }

    this.effects.scroll = dir * lines;

    return this.cancel();
  }

  // ------------------------------------------------------------ visual mode

  private exitVisual(cursor?: number): void {
    this.mode = 'normal';

    if (cursor !== undefined) {
      this.cursor = cursor;
    }

    this.cursor = clampNormal(this.text, this.cursor);
    this.desiredCol = column(this.text, this.cursor);
  }

  private visualCommand(key: Key): boolean {
    switch (key) {
      case 'v':
      case 'V': {
        const target = key === 'v' ? 'visual' : 'visualLine';

        if (this.mode === target) {
          this.exitVisual();
        } else {
          this.mode = target;
        }

        return this.cancel();
      }

      case 'o':
      case 'O': {
        const a = this.anchor;

        this.anchor = this.cursor;
        this.cursor = a;

        return this.cancel();
      }

      case 'x':
      case '<Del>':
        return this.applyVisual('d');

      case 's':
        return this.applyVisual('c');

      case 'X':
      case 'D':
        this.mode = 'visualLine';

        return this.applyVisual('d');

      case 'C':
      case 'S':
      case 'R':
        this.mode = 'visualLine';

        return this.applyVisual('c');

      case 'Y':
        this.mode = 'visualLine';

        return this.applyVisual('y');

      case '~':
        return this.applyVisual('g~');

      case 'u':
        return this.applyVisual('gu');

      case 'U':
        return this.applyVisual('gU');

      case 'J':
        return this.visualJoin(true);

      case 'r':
        return this.setPrefix('r');

      case 'p':
      case 'P':
        return this.visualPut(key === 'P');

      case '<C-d>':
      case '<C-u>':
        return this.scroll(key === '<C-d>' ? 1 : -1);

      default:
        this.cancel();

        return isPrintable(key);
    }
  }

  private applyVisual(op: string): boolean {
    const range = this.visualRange();
    const start = range.start;

    this.mode = 'normal';

    if (op === 'y') {
      this.cursor = start;

      return this.applyOperator(op, range);
    }

    // Visual changes are not dot-repeatable here; keep "." on the previous change.
    const saved = this.lastChange;
    const replaying = this.replaying;

    this.replaying = true;
    const r = op === '>' || op === '<' ? this.shiftVisual(op, range) : this.applyOperator(op, range);

    this.replaying = replaying;

    if (this.insert) {
      this.insert.repeatKeys = null;
    }

    this.lastChange = saved;

    return r;
  }

  private shiftVisual(op: string, range: OpRange): boolean {
    const lines = linewiseRange(this.text, range.start, Math.max(range.start, range.end - (range.linewise ? 0 : 1)));

    this.saveUndo();
    let t = this.text;
    const firstLine = lineIndex(t, lines.start);
    const lastLine = lineIndex(t, lines.end);

    for (let i = 0; i < this.count(); i++) {
      const s = lineStartOf(t, firstLine);
      const e = lineEnd(t, lineStartOf(t, lastLine));

      t = shiftLines(t, { start: s, end: e, linewise: true }, op === '>' ? 1 : -1, this.options.tabWidth);
    }

    this.text = t;
    this.cursor = firstNonBlank(t, lineStartOf(t, firstLine));

    return this.cancel();
  }

  private visualJoin(spaces: boolean): boolean {
    const range = this.visualRange();
    const lines = lineIndex(this.text, range.end) - lineIndex(this.text, range.start) + 1;

    this.mode = 'normal';
    this.cursor = range.start;

    if (!this.options.multiline) {
      return this.cancel();
    }

    const r = joinLines(this.text, range.start, Math.max(2, lines), spaces);

    if (!r) {
      return this.cancel();
    }

    this.saveUndo();
    this.text = r.text;
    this.cursor = clampNormal(r.text, r.cursor);

    return this.cancel();
  }

  private visualPut(keepRegister: boolean): boolean {
    const reg = this.registers.get(this.p.register);
    const range = this.visualRange();

    this.mode = 'normal';

    if (!reg) {
      return this.cancel();
    }

    this.saveUndo();
    const replaced = range.linewise ? linewiseText(this.text, range) : this.text.slice(range.start, range.end);
    let body = reg.text;

    if (reg.linewise && !range.linewise) {
      body = `\n${body}`;
    } else if (!reg.linewise && range.linewise) {
      body = body.replace(/\n$/, '');
    } else if (reg.linewise && range.linewise) {
      body = body.replace(/\n$/, '');
    }

    if (!this.options.multiline) {
      body = body.replace(/\n/g, ' ').trim();
    }

    this.text = replaceRange(this.text, range.start, range.end, body);
    this.cursor = clampNormal(this.text, range.start + (reg.linewise ? (range.linewise ? 0 : 1) : Math.max(0, body.length - 1)));

    if (!keepRegister) {
      this.registers.store(undefined, { text: replaced, linewise: range.linewise }, 'delete');
    }

    return this.cancel();
  }

  // ------------------------------------------------------------ insert mode

  private beginInsert(
    at: number,
    opts: {
      before?: Snapshot;
      count?: number;
      repeatPrefix?: string;
      repeatKeys: Key[] | null;
      repeatCount?: number | null;
    },
  ): void {
    this.mode = 'insert';
    const before = opts.before ?? this.snapshot();

    this.cursor = Math.max(0, Math.min(at, this.text.length));
    this.insert = {
      before,
      baseline: this.text,
      count: opts.count ?? 1,
      repeatPrefix: opts.repeatPrefix ?? '',
      repeatKeys: opts.repeatKeys ? [...opts.repeatKeys] : null,
      repeatCount: opts.repeatCount ?? null,
    };
  }

  /** Leave Insert mode. `moveLeft` mirrors Vim's cursor step back on <Esc>. */
  private endInsert(moveLeft: boolean): void {
    const s = this.insert;

    this.insert = null;
    this.mode = 'normal';

    if (!s) {
      return;
    }

    const d = diffText(s.baseline, this.text);
    const inserted = d ? d.inserted : '';

    if (s.count > 1 && inserted) {
      this.insertText((s.repeatPrefix + inserted).repeat(s.count - 1));
    }

    if (this.text !== s.before.text) {
      this.undo.push(s.before);
    }

    if (s.repeatKeys && !this.replaying && (inserted || this.text !== s.before.text)) {
      this.lastChange = { keys: s.repeatKeys, count: s.repeatCount, insertText: inserted };
    }

    if (moveLeft && this.cursor > lineStart(this.text, this.cursor)) {
      this.cursor--;
    }

    this.cursor = clampNormal(this.text, this.cursor);
    this.desiredCol = column(this.text, this.cursor);
  }

  private betweenPair(): boolean {
    const prev = this.text[this.cursor - 1];
    const next = this.text[this.cursor];

    if (prev === undefined || next === undefined) {
      return false;
    }

    return OPEN_PAIRS[prev] === next || (QUOTES.has(prev) && prev === next);
  }

  private deleteBefore(n: number): void {
    const start = Math.max(0, this.cursor - n);

    this.text = replaceRange(this.text, start, this.cursor, '');
    this.cursor = start;
  }

  private handleInsert(key: Key): boolean {
    const text = this.text;
    const c = this.cursor;

    switch (key) {
      case '<Esc>':
      case '<C-[>':
      case '<C-c>':
        this.endInsert(true);

        return true;

      case '<BS>':
      case '<C-h>':
        if (this.options.autoCloseBrackets && this.betweenPair()) {
          this.text = replaceRange(text, c - 1, c + 1, '');
          this.cursor = c - 1;
        } else if (c > 0) {
          this.deleteBefore(1);
        }

        return true;

      case '<Del>':
        this.text = replaceRange(text, c, c + 1, '');

        return true;

      case '<C-w>': {
        const ls = lineStart(text, c);
        let p = c;

        if (p === ls) {
          p = Math.max(0, p - 1); // at line start: join with the previous line
        } else {
          while (p > ls && isBlank(text[p - 1])) {
            p--;
          }

          const cls = charClass(text[p - 1]);

          while (p > ls && cls !== 0 && charClass(text[p - 1]) === cls) {
            p--;
          }
        }

        this.deleteBefore(c - p);

        return true;
      }

      case '<C-u>': {
        const ls = lineStart(text, c);
        const fnb = firstNonBlank(text, c);

        this.deleteBefore(c - (c > fnb ? fnb : ls));

        return true;
      }

      case '<CR>':
        if (!this.options.multiline) {
          return false;
        }

        this.insertText(`\n${indentOf(text, c).slice(0, c - lineStart(text, c))}`);

        return true;

      case '<Tab>':
        this.insertText(' '.repeat(this.options.tabWidth));

        return true;

      case '<Left>':
        this.cursor = Math.max(0, c - 1);

        return true;

      case '<Right>':
        this.cursor = Math.min(text.length, c + 1);

        return true;

      case '<Home>':
        this.cursor = lineStart(text, c);

        return true;

      case '<End>':
        this.cursor = lineEnd(text, c);

        return true;

      case '<Up>':
      case '<Down>': {
        const target = lineIndex(text, c) + (key === '<Up>' ? -1 : 1);

        if (target < 0 || target >= lineCount(text)) {
          return true;
        }

        const start = lineStartOf(text, target);

        this.cursor = Math.min(start + column(text, c), lineEnd(text, start));

        return true;
      }

      default:
        if (!isPrintable(key)) {
          return false;
        }

        this.typeChar(key);

        return true;
    }
  }

  /** Insert a typed character, handling bracket and quote auto-closing. */
  private typeChar(ch: string): void {
    if (this.options.autoCloseBrackets) {
      const next = this.text[this.cursor];
      const prev = this.text[this.cursor - 1];
      const freeAfter = next === undefined || isSpace(next) || CLOSERS.has(next) || next === ',' || next === ';';

      if ((CLOSERS.has(ch) || QUOTES.has(ch)) && next === ch) {
        this.cursor++;

        return;
      }

      if (ch in OPEN_PAIRS && freeAfter) {
        this.insertText(ch + OPEN_PAIRS[ch]);
        this.cursor--;

        return;
      }

      if (QUOTES.has(ch) && freeAfter && !isWordChar(prev) && !QUOTES.has(prev ?? '')) {
        this.insertText(ch + ch);
        this.cursor--;

        return;
      }
    }

    this.insertText(ch);
  }
}
