import type { Key } from '../engine/keynotation';
import type { Mapping } from '../engine/mappings';
import { type KeyDecision, KeyPipeline } from '../engine/pipeline';
import type { Registers } from '../engine/registers';
import { Vim } from '../engine/vim';
import type { Settings } from '../settings/schema';
import { scrollIntoView } from './caret';
import { type Field, lineHeightOf, readSelection, writeValue } from './field';
import type { Overlay } from './overlay';

const FLASH_MS = 180;

/** Shared, live configuration for all controllers in this frame. */
export interface Config {
  settings: Settings;
  mappings: Mapping[];
  /** Bumped on every settings change so controllers can refresh lazily. */
  version: number;
}

/**
 * Vim for one field. Each field keeps its own mode, undo history and
 * pending keys; registers are shared across the page.
 */
export class Controller {
  readonly vim: Vim;
  private pipeline: KeyPipeline;
  private seenVersion = -1;
  private timer = 0;
  private flashTimer = 0;
  /** What we last wrote to the field; anything else came from outside. */
  private lastRender: { text: string; start: number; end: number } | null = null;
  private restoreType: string | null = null;
  /** Engine state right after the last sync, to tell whether keys changed anything. */
  private synced = { text: '', cursor: -1 };

  constructor(
    readonly el: Field,
    private config: Config,
    private overlay: Overlay,
    registers: Registers,
    private onModeChange: (mode: string) => void,
  ) {
    this.vim = new Vim(
      {
        multiline: el.tagName === 'TEXTAREA',
        tabWidth: config.settings.tabWidth,
        autoCloseBrackets: config.settings.autoCloseBrackets,
        scrollLines: () => this.scrollLines(),
      },
      registers,
    );
    this.pipeline = new KeyPipeline(this.vim, {
      sync: () => this.sync(),
      setTimer: (ms, fn) => {
        clearTimeout(this.timer);
        this.timer = window.setTimeout(() => {
          fn();
          this.render();
        }, ms);
      },
      clearTimer: () => clearTimeout(this.timer),
    });
  }

  private refreshConfig(): void {
    if (this.seenVersion === this.config.version) return;
    this.seenVersion = this.config.version;
    const s = this.config.settings;
    this.vim.options.tabWidth = s.tabWidth;
    this.vim.options.autoCloseBrackets = s.autoCloseBrackets;
    this.pipeline.timeoutMs = s.timeoutlen;
    this.pipeline.setMappings(this.config.mappings);
  }

  /** The field got focus. */
  activate(): void {
    this.refreshConfig();
    // Email inputs have no selection API; edit them as text while focused.
    if (this.el instanceof HTMLInputElement && this.el.type === 'email') {
      this.restoreType = 'email';
      this.el.type = 'text';
    }
    this.overlay.attach(this.el);
    this.pipeline.reset();
    this.lastRender = null;
    const sel = readSelection(this.el);
    this.vim.sync(this.el.value, sel.start);
    this.vim.setMode(this.config.settings.startMode);
    // Keep whatever selection focusing made (select-all on Tab) in Insert mode.
    this.render({ selection: this.vim.mode !== 'insert' });
  }

  /** The field lost focus. Closes the insert session so it becomes one undo step. */
  deactivate(): void {
    clearTimeout(this.timer);
    clearTimeout(this.flashTimer);
    this.pipeline.reset();
    if (this.vim.mode !== 'normal') {
      this.vim.sync(this.el.value, readSelection(this.el).start);
      this.vim.setMode('normal');
    }
    delete this.el.dataset.vimotionCursor;
    if (this.restoreType) {
      (this.el as HTMLInputElement).type = this.restoreType;
      this.restoreType = null;
    }
    this.overlay.detach();
  }

  handleKey(key: Key): KeyDecision {
    this.refreshConfig();
    const before = this.vim.mode;
    const decision = this.pipeline.handleKey(key);
    this.render();
    if (this.vim.mode !== before) this.onModeChange(this.vim.mode);
    return decision;
  }

  /** Bring the engine up to date with the field before running keys. */
  private sync(): void {
    const el = this.el;
    const text = el.value;
    const sel = readSelection(el);
    const r = this.lastRender;
    const vim = this.vim;
    if (r && r.text === text && r.start === sel.start && r.end === sel.end) {
      this.synced = { text: vim.text, cursor: vim.cursor };
      return;
    }

    if (vim.mode === 'insert') {
      vim.sync(text, sel.backward ? sel.start : sel.end);
      this.synced = { text: vim.text, cursor: vim.cursor };
      return;
    }
    // Text or selection changed outside the engine: a click, a mouse selection, the page.
    vim.sync(text, sel.start);
    if (sel.end - sel.start > 1) {
      if (sel.backward) vim.setVisual(sel.end - 1, sel.start);
      else vim.setVisual(sel.start, sel.end - 1);
    } else if (vim.mode === 'visual' || vim.mode === 'visualLine') {
      vim.setMode('normal');
    }
  }

  /** Cmd/Ctrl+V outside Insert mode. Returns true if it was handled. */
  paste(text: string): boolean {
    if (this.vim.mode === 'insert') return false;
    this.pipeline.reset();
    this.sync();
    this.vim.pasteText(text);
    this.render();
    return true;
  }

  /** Mouse interaction while not in Insert mode: re-read the selection now. */
  onPointer(): void {
    if (this.vim.mode === 'insert') return;
    this.lastRender = null;
    this.sync();
    this.render();
  }

  private scrollLines(): number {
    const jump = this.config.settings.scrollJumpLines;
    if (jump > 0) return jump;
    const rows = Math.floor(this.el.clientHeight / lineHeightOf(this.el));
    return Math.max(1, Math.floor(rows / 2));
  }

  /** Write the engine's state to the field and the badge. */
  render(opts: { selection?: boolean } = {}): void {
    const el = this.el;
    const vim = this.vim;
    if (el.value !== vim.text) writeValue(el, vim.text);

    const effects = vim.takeEffects();
    const len = vim.text.length;
    let start = vim.cursor;
    let end = vim.cursor;
    let dir: 'forward' | 'backward' | 'none' = 'none';
    let cursor: string | undefined;

    let touchSelection = opts.selection !== false;
    switch (vim.mode) {
      case 'insert':
        // Leave the browser's own selection alone unless the engine moved the cursor.
        if (vim.text === this.synced.text && vim.cursor === this.synced.cursor && el.value === vim.text) {
          touchSelection = false;
        }
        break;
      case 'visual':
      case 'visualLine': {
        const r = vim.visualRange();
        start = r.start;
        end = r.linewise ? Math.min(r.end + 1, len) : r.end;
        dir = vim.cursor < vim.anchor ? 'backward' : 'forward';
        break;
      }
      default: {
        const c = vim.cursor;
        if (c < len && vim.text[c] !== '\n') {
          end = c + 1;
          cursor = 'block';
        }
      }
    }

    if (touchSelection && (el.selectionStart !== start || el.selectionEnd !== end)) {
      el.setSelectionRange(start, end, dir);
    }
    if (cursor) el.dataset.vimotionCursor = cursor;
    else delete el.dataset.vimotionCursor;

    const lh = lineHeightOf(el);
    if (effects.scroll) el.scrollTop += effects.scroll * lh;
    if (vim.mode !== 'insert') scrollIntoView(el, vim.cursor, lh);

    if (effects.yank && this.config.settings.yankHighlight && vim.mode === 'normal' && effects.yank.end > effects.yank.start) {
      this.flash(effects.yank.start, effects.yank.end);
    } else {
      this.remember();
    }

    if (effects.message) this.overlay.message(effects.message);
    this.overlay.update(vim.mode, this.pipeline.pendingDisplay(), this.config.settings.showBadge);
  }

  private remember(): void {
    const sel = readSelection(this.el);
    this.lastRender = { text: this.el.value, start: sel.start, end: sel.end };
  }

  /** Briefly select the yanked text, then put the block cursor back. */
  private flash(start: number, end: number): void {
    const el = this.el;
    clearTimeout(this.flashTimer);
    el.setSelectionRange(start, end);
    el.dataset.vimotionCursor = 'flash';
    this.remember();
    const flashed = this.lastRender;
    this.flashTimer = window.setTimeout(() => {
      // Only restore if nothing happened in the meantime.
      if (this.lastRender === flashed && this.el.ownerDocument.activeElement !== null) this.render();
    }, FLASH_MS);
  }
}
