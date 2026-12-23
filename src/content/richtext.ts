import { diffText } from '../engine/text';
import type { CursorStyle, FieldAdapter, FieldSelection, SelectionDirection } from './adapter';
import { lineHeightOf, setData } from './field';
import { revealLine } from './viewport';

// The text model of a contenteditable element.
//
// Editors keep HTML (<p>, <br>, inline spans), the engine wants a string. We
// walk the editable root and build that string: a '\n' between blocks and for
// each <br> that ends a line, every character of a text node 1:1. Alongside it
// we keep entries that map text offsets to DOM positions and back.

const BLOCK_TAGS = new Set([
  'ADDRESS', 'ARTICLE', 'ASIDE', 'BLOCKQUOTE', 'DD', 'DETAILS', 'DIV', 'DL', 'DT', 'FIELDSET',
  'FIGCAPTION', 'FIGURE', 'FOOTER', 'FORM', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'HEADER', 'HR',
  'LI', 'MAIN', 'NAV', 'OL', 'P', 'PRE', 'SECTION', 'SUMMARY', 'TABLE', 'TBODY', 'TD', 'TFOOT',
  'TH', 'THEAD', 'TR', 'UL',
]);

const SKIPPED_TAGS = new Set(['SCRIPT', 'STYLE', 'TEMPLATE', 'NOSCRIPT']);

/** Elements that stand for one character: images, mentions and other non-editable islands. */
const OBJECT_CHAR = '\uFFFC';

/** Editing commands one write() may issue before giving up. */
const MAX_ROUNDS = 1000;

const ZERO_WIDTH_ONLY = /^[\u200B\uFEFF]+$/;
const BLANK_WITH_NEWLINE = /^[ \t\r\n]*\n[ \t\r\n]*$/;

export interface DomPoint {
  node: Node;
  offset: number;
}

type Entry =
  /** A text node; text offsets map 1:1 onto its characters. */
  | { kind: 'text'; node: Text; start: number; end: number }
  /** An element that counts as one character. */
  | { kind: 'atom'; node: Element; start: number; end: number }
  /** A caret position with no character after it on its line (empty lines, after a <br>). */
  | { kind: 'point'; node: Node; offset: number; start: number; end: number };

export type Bias = 'forward' | 'backward';

function isBlock(el: Element): boolean {
  return BLOCK_TAGS.has(el.tagName);
}

function indexIn(node: Node): number {
  let i = 0;

  for (let n = node.previousSibling; n; n = n.previousSibling) {
    i++;
  }

  return i;
}

/** Does CSS keep newlines in this text node? */
function preservesNewlines(t: Text): boolean {
  const parent = t.parentElement;

  if (!parent) {
    return false;
  }

  if (parent.closest('pre')) {
    return true;
  }

  const ws = parent.ownerDocument.defaultView?.getComputedStyle(parent).whiteSpace ?? '';

  return ws.startsWith('pre') || ws === 'break-spaces';
}

function isNonEditable(el: Element): boolean {
  const ce = el.getAttribute('contenteditable');

  return ce === 'false' || el.tagName === 'IMG';
}

export class TextModel {
  text = '';
  private entries: Entry[] = [];

  constructor(readonly root: Element) {
    this.build();
  }

  private build(): void {
    let out = '';
    const entries: Entry[] = [];
    /** Something has been placed on a line already. */
    let started = false;
    /** A block boundary was crossed; the next content starts a new line. */
    let pendingBreak = false;
    /** <br>s seen since the last content. One right before a block boundary only ends its line. */
    let brs: HTMLBRElement[] = [];
    /** A zero-width text node in the current block: editors keep the caret there on empty lines. */
    let zeroWidth: Text | null = null;

    const flush = () => {
      if (pendingBreak) {
        out += '\n';
        pendingBreak = false;
      }

      for (const br of brs) {
        const parent = br.parentNode as Node;

        if (entries.at(-1)?.end !== out.length) {
          // The line this <br> ends is empty: the caret goes before the <br>.
          entries.push({ kind: 'point', node: parent, offset: indexIn(br), start: out.length, end: out.length });
        }

        out += '\n';
        entries.push({ kind: 'point', node: parent, offset: indexIn(br) + 1, start: out.length, end: out.length });
      }

      brs = [];
      started = true;
    };

    const boundary = () => {
      if (brs.length > 1) {
        brs.pop();
        flush();
      } else {
        brs = [];
      }

      if (started) {
        pendingBreak = true;
      }
    };

    const visitText = (t: Text) => {
      const data = t.data;

      if (!data) {
        return;
      }

      if (ZERO_WIDTH_ONLY.test(data)) {
        zeroWidth ??= t;

        return;
      }

      const keepNewlines = data.includes('\n') && preservesNewlines(t);

      // Indentation between tags in the page's HTML source.
      if (BLANK_WITH_NEWLINE.test(data) && !keepNewlines) {
        return;
      }

      flush();
      let s = data.replace(/\u00A0/g, ' ');

      if (!keepNewlines) {
        s = s.replace(/[\r\n]/g, ' ');
      }

      entries.push({ kind: 'text', node: t, start: out.length, end: out.length + s.length });
      out += s;
    };

    const visit = (node: Node) => {
      if (node.nodeType === Node.TEXT_NODE) {
        return visitText(node as Text);
      }

      if (node.nodeType !== Node.ELEMENT_NODE) {
        return;
      }

      const el = node as Element;

      if (SKIPPED_TAGS.has(el.tagName)) {
        return;
      }

      if (el.tagName === 'BR') {
        brs.push(el as HTMLBRElement);

        return;
      }

      if (isNonEditable(el)) {
        if (isBlock(el)) {
          boundary();
        }

        flush();
        entries.push({ kind: 'atom', node: el, start: out.length, end: out.length + 1 });
        out += OBJECT_CHAR;

        if (isBlock(el)) {
          boundary();
        }

        return;
      }

      if (!isBlock(el)) {
        for (let c = el.firstChild; c; c = c.nextSibling) {
          visit(c);
        }

        return;
      }

      boundary();
      const before = entries.length;
      const outerZeroWidth = zeroWidth;

      zeroWidth = null;

      for (let c = el.firstChild; c; c = c.nextSibling) {
        visit(c);
      }

      const lastBr = brs.at(-1);

      boundary();

      if (entries.length === before) {
        // An empty block (often <p><br></p>) is still a line.
        flush();
        const at: DomPoint = zeroWidth
          ? { node: zeroWidth, offset: 0 }
          : lastBr
            ? { node: lastBr.parentNode as Node, offset: indexIn(lastBr) }
            : { node: el, offset: 0 };

        entries.push({ kind: 'point', node: at.node, offset: at.offset, start: out.length, end: out.length });
        pendingBreak = true;
      }

      zeroWidth = outerZeroWidth;
    };

    for (let c = this.root.firstChild; c; c = c.nextSibling) {
      visit(c);
    }

    if (brs.length > 1) {
      brs.pop();
      flush();
    }

    if (entries.length === 0) {
      const at: DomPoint = zeroWidth ? { node: zeroWidth, offset: 0 } : { node: this.root, offset: 0 };

      entries.push({ kind: 'point', node: at.node, offset: at.offset, start: 0, end: 0 });
    }

    this.text = out;
    this.entries = entries;
  }

  private startOf(e: Entry): DomPoint {
    if (e.kind === 'text') {
      return { node: e.node, offset: 0 };
    }

    if (e.kind === 'atom') {
      return { node: e.node.parentNode as Node, offset: indexIn(e.node) };
    }

    return { node: e.node, offset: e.offset };
  }

  private pointIn(e: Entry, pos: number): DomPoint {
    if (e.kind === 'text') {
      return { node: e.node, offset: pos - e.start };
    }

    if (e.kind === 'atom') {
      return { node: e.node.parentNode as Node, offset: indexIn(e.node) + (pos > e.start ? 1 : 0) };
    }

    return { node: e.node, offset: e.offset };
  }

  /**
   * The DOM position for text offset `pos`. Where two positions are possible
   * (the end of one text node and the start of the next), `forward` picks the
   * one before the next character and `backward` the one after the previous.
   */
  toDom(pos: number, bias: Bias = 'forward'): DomPoint {
    pos = Math.max(0, Math.min(pos, this.text.length));
    const es = this.entries;
    const hasChar = (e: Entry) => e.kind !== 'point';
    const tests: ((e: Entry) => boolean)[] =
      bias === 'forward'
        ? [(e) => hasChar(e) && e.start <= pos && pos < e.end, (e) => e.kind === 'point' && e.start === pos, (e) => hasChar(e) && e.end === pos]
        : [(e) => hasChar(e) && e.start < pos && pos <= e.end, (e) => e.kind === 'point' && e.start === pos, (e) => hasChar(e) && e.start === pos];

    for (const test of tests) {
      const e = es.find(test);

      if (e) {
        return this.pointIn(e, pos);
      }
    }

    // No entry on this offset (a block break): the end of the last entry before it.
    let last: Entry | undefined;

    for (const e of es) {
      if (e.end <= pos) {
        last = e;
      }
    }

    return last ? this.pointIn(last, last.end) : this.startOf(es[0]);
  }

  /** The text offset for a DOM position inside the root. */
  fromDom(node: Node, offset: number): number {
    const es = this.entries;

    if (node.nodeType === Node.TEXT_NODE) {
      const e = es.find((x) => x.kind === 'text' && x.node === node);

      if (e) {
        return e.start + Math.min(offset, e.end - e.start);
      }
    }

    const doc = this.root.ownerDocument;
    const range = doc.createRange();

    try {
      range.setStart(node, Math.min(offset, node.nodeType === Node.TEXT_NODE ? (node as Text).length : node.childNodes.length));
    } catch {
      return this.text.length;
    }

    let prev: Entry | undefined;

    for (const e of es) {
      const at = this.startOf(e);
      const cmp = range.comparePoint(at.node, at.offset);

      if (cmp === 0) {
        return e.start;
      }

      if (cmp > 0) {
        // Between two lines: stay at the end of the first one.
        if (prev && this.text.slice(prev.end, e.start).includes('\n')) {
          return prev.end;
        }

        return e.start;
      }

      // An atom that contains the position.
      if (e.kind === 'atom' && e.node.contains(node)) {
        return e.start;
      }

      prev = e;
    }

    return prev ? prev.end : 0;
  }
}

/** The topmost element of the editable region that `el` is in. */
export function editingHost(el: Element): HTMLElement | null {
  if (!(el as HTMLElement).isContentEditable) {
    return null;
  }

  let host = el as HTMLElement;

  while (host.parentElement?.isContentEditable) {
    host = host.parentElement;
  }

  return host;
}

/**
 * A contenteditable element, usually run by an editor library (Lexical,
 * ProseMirror, Slate, Quill...). We never change its HTML directly: edits go
 * through the browser's editing commands, which fire the beforeinput events
 * those libraries handle.
 */
export class ContentEditableAdapter implements FieldAdapter {
  readonly multiline = true;
  readonly deferred = true;
  private model: TextModel | null = null;
  private observer: MutationObserver;

  constructor(readonly el: HTMLElement) {
    this.observer = new MutationObserver(() => {
      this.model = null;
    });
  }

  activate(): void {
    this.model = null;
    this.observer.observe(this.el, { childList: true, characterData: true, subtree: true });
  }

  deactivate(): void {
    this.observer.disconnect();
    this.model = null;
    this.setCursorStyle(null);
  }

  /** The model, rebuilt if the DOM changed since it was built. */
  private current(): TextModel {
    if (this.observer.takeRecords().length > 0) {
      this.model = null;
    }

    this.model ??= new TextModel(this.el);

    return this.model;
  }

  private sel(): Selection | null {
    const root = this.el.getRootNode() as Document | (ShadowRoot & { getSelection?: () => Selection | null });

    return root.getSelection?.() ?? this.el.ownerDocument.getSelection();
  }

  text(): string {
    return this.current().text;
  }

  selection(): FieldSelection {
    const m = this.current();
    const s = this.sel();

    if (!s || s.rangeCount === 0 || !s.anchorNode || !s.focusNode || !this.el.contains(s.anchorNode)) {
      return { start: m.text.length, end: m.text.length, backward: false };
    }

    const anchor = m.fromDom(s.anchorNode, s.anchorOffset);
    const focus = s.isCollapsed || !this.el.contains(s.focusNode) ? anchor : m.fromDom(s.focusNode, s.focusOffset);

    return { start: Math.min(anchor, focus), end: Math.max(anchor, focus), backward: focus < anchor };
  }

  select(start: number, end: number, dir: SelectionDirection): void {
    const s = this.sel();

    if (!s) {
      return;
    }

    const m = this.current();
    const a = m.toDom(start, 'forward');
    const b = start === end ? a : m.toDom(end, 'backward');
    const [anchor, focus] = dir === 'backward' ? [b, a] : [a, b];

    if (
      s.anchorNode === anchor.node &&
      s.anchorOffset === anchor.offset &&
      s.focusNode === focus.node &&
      s.focusOffset === focus.offset
    ) {
      return;
    }

    s.setBaseAndExtent(anchor.node, anchor.offset, focus.node, focus.offset);
  }

  /**
   * Edit toward `next`, one editing command at a time: select the changed
   * range, then insert text, delete, or split the paragraph ('\n' becomes a
   * new paragraph, as Enter would make). The text is read again after each
   * command instead of assuming the result. Editors that apply edits from
   * their own model (Lexical, Slate) may update the DOM only after this
   * returns; the caller then calls write() again to continue.
   */
  write(next: string): void {
    for (let round = 0; round < MAX_ROUNDS; round++) {
      const before = this.text();
      const d = diffText(before, next);

      if (!d) {
        return;
      }

      this.select(d.start, d.start + d.removed.length, 'forward');
      const nl = d.inserted.indexOf('\n');

      if (!d.inserted) {
        this.command('deleteContentBackward');
      } else if (nl === 0) {
        this.newLine();
      } else {
        this.command('insertText', nl < 0 ? d.inserted : d.inserted.slice(0, nl));
      }

      if (this.text() === before) {
        return;
      }
    }
  }

  /** Split the line at the selection. */
  private newLine(): void {
    if (!this.el.classList.contains('ProseMirror')) {
      this.command('insertParagraph');

      return;
    }

    // ProseMirror takes a paragraph that appears in its DOM for a press of
    // Enter and runs the page's Enter key, which sends the message in chat
    // boxes. So never use insertParagraph here: paste the line break instead.
    const before = this.text();

    // It applies pastes and keys at its own selection, which it updates from
    // the DOM on selectionchange. The browser fires that too late for us.
    this.el.ownerDocument.dispatchEvent(new Event('selectionchange'));

    // Firefox may hide the data of a content script's paste from the page.
    if (!('wrappedJSObject' in window)) {
      const data = new DataTransfer();

      data.setData('text/plain', '\n');
      this.el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true, composed: true }));
    }

    if (this.text() === before) {
      // The page has its own idea of pasting. Shift+Enter is a new line in chat boxes.
      this.el.dispatchEvent(
        new KeyboardEvent('keydown', {
          key: 'Enter',
          code: 'Enter',
          keyCode: 13,
          shiftKey: true,
          bubbles: true,
          cancelable: true,
          composed: true,
        }),
      );
    }
  }

  /**
   * One editing command. Chrome's execCommand does not fire beforeinput, and
   * editors that keep their own model only accept changes that come through
   * it, so we fire it first. If the page handles it (cancels it), we are
   * done; if not, execCommand makes the change and fires the input events
   * that DOM-reading editors (ProseMirror, Quill) and plain pages expect.
   */
  private command(inputType: 'insertText' | 'insertParagraph' | 'deleteContentBackward', data: string | null = null): void {
    const s = this.sel();
    const ranges = s && s.rangeCount > 0 ? [new StaticRange(s.getRangeAt(0))] : [];
    const event = new InputEvent('beforeinput', {
      inputType,
      data,
      targetRanges: ranges,
      bubbles: true,
      cancelable: true,
      composed: true,
    });

    this.el.dispatchEvent(event);

    if (event.defaultPrevented) {
      return;
    }

    const doc = this.el.ownerDocument;

    if (inputType === 'insertText') {
      doc.execCommand('insertText', false, data ?? '');
    } else if (inputType === 'insertParagraph') {
      doc.execCommand('insertParagraph', false);
    } else {
      doc.execCommand('delete', false);
    }
  }

  setCursorStyle(style: CursorStyle): void {
    // Styled on <html>, not on the editor: editor libraries watch their own
    // root for attribute changes. A document has one selection, so this
    // only ever styles the editor that has focus.
    setData(this.el.ownerDocument.documentElement, 'vimotionRichCursor', style);
  }

  lineHeight(): number {
    return lineHeightOf(this.el);
  }

  scrollToPos(pos: number): void {
    const p = this.current().toDom(pos);
    const range = this.el.ownerDocument.createRange();

    range.setStart(p.node, p.offset);
    let rect = range.getBoundingClientRect();

    if (rect.height === 0) {
      // An empty line: measure its <br>, or else the block around it.
      const at = p.node.childNodes[p.offset];

      if (at instanceof Element) {
        rect = at.getBoundingClientRect();
      }

      const holder = p.node.nodeType === Node.ELEMENT_NODE ? (p.node as Element) : p.node.parentElement;

      if (rect.height === 0 && holder) {
        rect = holder.getBoundingClientRect();
      }
    }

    if (rect.height === 0) {
      return;
    }

    revealLine(this.el, rect, this.lineHeight());
  }

  contains(target: EventTarget | null): boolean {
    return target === this.el || (target instanceof Node && this.el.contains(target));
  }
}
