import type { Key } from '../engine/keynotation';
import type { Mapping } from '../engine/mappings';
import { type KeyDecision, KeyPipeline } from '../engine/pipeline';
import type { Registers } from '../engine/registers';
import { isVisualMode, type Mode, Vim } from '../engine/vim';
import type { Settings } from '../settings/schema';
import type { FieldAdapter, SelectionDirection } from './adapter';
import type { Overlay } from './overlay';
import { visibleRect } from './viewport';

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
  private settleTimer = 0;
  /** Field text at the last settle round, to stop when an editor makes no progress. */
  private settleSeen: string | null = null;
  private active = false;
  /** What we last wrote to the field; anything else came from outside. */
  private lastRender: { text: string; start: number; end: number } | null = null;
  /** Engine state right after the last sync, to tell whether keys changed anything. */
  private synced: { text: string; cursor: number; mode: Mode } = { text: '', cursor: -1, mode: 'normal' };

  constructor(
    readonly field: FieldAdapter,
    private config: Config,
    private overlay: Overlay,
    registers: Registers,
    private onModeChange: (mode: Mode) => void,
  ) {
    this.vim = new Vim(
      {
        multiline: field.multiline,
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

  get el(): HTMLElement {
    return this.field.el;
  }

  private refreshConfig(): void {
    if (this.seenVersion === this.config.version) {
      return;
    }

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
    this.active = true;
    this.field.activate();
    this.overlay.attach(this.el);
    this.pipeline.reset();
    this.lastRender = null;
    this.vim.sync(this.field.text(), this.field.selection().start);
    this.vim.setMode(this.config.settings.startMode);
    // Keep whatever selection focusing made (select-all on Tab) in Insert mode.
    this.render({ selection: this.vim.mode !== 'insert' });
  }

  /** The field lost focus. Closes the insert session so it becomes one undo step. */
  deactivate(): void {
    this.active = false;
    clearTimeout(this.timer);
    clearTimeout(this.flashTimer);
    clearTimeout(this.settleTimer);
    this.pipeline.reset();

    if (this.vim.mode !== 'normal') {
      this.vim.sync(this.field.text(), this.field.selection().start);
      this.vim.setMode('normal');
    }

    this.field.deactivate();
    this.overlay.detach();
  }

  handleKey(key: Key): KeyDecision {
    this.refreshConfig();

    if (this.settleTimer) {
      this.settle(true);
    }

    // Plain typing in Insert mode: the browser inserts the key, and the engine
    // reads the field at the next key it handles. Skip reading and rendering
    // the whole field on every keystroke.
    if (this.pipeline.passesThrough(key)) {
      this.overlay.update(this.vim.mode, this.pipeline.pendingDisplay(), this.config.settings.showBadge);

      return 'native';
    }

    const before = this.vim.mode;
    const decision = this.pipeline.handleKey(key);

    this.render();

    if (this.vim.mode !== before) {
      this.onModeChange(this.vim.mode);
    }

    return decision;
  }

  /** Bring the engine up to date with the field before running keys. */
  private sync(): void {
    const text = this.field.text();
    const sel = this.field.selection();
    const r = this.lastRender;
    const vim = this.vim;

    if (r?.text === text && r.start === sel.start && r.end === sel.end) {
      this.synced = { text: vim.text, cursor: vim.cursor, mode: vim.mode };

      return;
    }

    if (vim.mode === 'insert') {
      vim.sync(text, sel.backward ? sel.start : sel.end);
      this.synced = { text: vim.text, cursor: vim.cursor, mode: vim.mode };

      return;
    }

    // Text or selection changed outside the engine: a click, a mouse selection, the page.
    vim.sync(text, sel.start);

    if (sel.end - sel.start > 1) {
      if (sel.backward) {
        vim.setVisual(sel.end - 1, sel.start);
      } else {
        vim.setVisual(sel.start, sel.end - 1);
      }
    } else if (isVisualMode(vim.mode)) {
      vim.setMode('normal');
    }

    this.synced = { text: vim.text, cursor: vim.cursor, mode: vim.mode };
  }

  /** Cmd/Ctrl+V outside Insert mode. Returns true if it was handled. */
  paste(text: string): boolean {
    if (this.vim.mode === 'insert') {
      return false;
    }

    this.pipeline.reset();
    this.sync();
    this.vim.pasteText(text);
    this.render();

    return true;
  }

  /** Mouse interaction while not in Insert mode: re-read the selection now. */
  onPointer(): void {
    if (this.vim.mode === 'insert') {
      return;
    }

    this.lastRender = null;
    this.sync();
    this.render();
  }

  private scrollLines(): number {
    const jump = this.config.settings.scrollJumpLines;

    if (jump > 0) {
      return jump;
    }

    // Half of what is on screen: the element may be taller than its scroll container.
    const { top, bottom } = visibleRect(this.el);
    const height = Math.min(this.el.clientHeight, bottom - top);
    const rows = Math.floor(height / this.field.lineHeight());

    return Math.max(1, Math.floor(rows / 2));
  }

  /** Write the engine's state to the field and the badge. */
  render(opts: { selection?: boolean } = {}): void {
    const field = this.field;
    const vim = this.vim;
    const wrote = field.text() !== vim.text;

    if (wrote) {
      field.write(vim.text);
    }

    if (wrote && field.deferred && field.text() !== vim.text) {
      // The editor applies the edit from its own model a little later. Place
      // the selection once it has; until then, offsets would point at old text.
      this.scheduleSettle();
      this.overlay.update(vim.mode, this.pipeline.pendingDisplay(), this.config.settings.showBadge);

      return;
    }

    const effects = vim.takeEffects();
    const len = vim.text.length;
    let start = vim.cursor;
    let end = vim.cursor;
    let dir: SelectionDirection = 'none';
    let block = false;

    let touchSelection = opts.selection !== false;

    switch (vim.mode) {
      case 'insert':
        // Leave the browser's own selection alone unless the engine moved the
        // cursor or just entered Insert mode (the block cursor must collapse).
        if (!wrote && this.synced.mode === 'insert' && vim.text === this.synced.text && vim.cursor === this.synced.cursor) {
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
          block = true;
        }
      }
    }

    if (touchSelection) {
      field.select(start, end, dir);
    }

    field.setCursorStyle(block ? 'block' : null);

    if (effects.scroll) {
      this.el.scrollTop += effects.scroll * field.lineHeight();
    }

    if (vim.mode !== 'insert') {
      field.scrollToPos(vim.cursor);
    }

    if (effects.yank && this.config.settings.yankHighlight && vim.mode === 'normal' && effects.yank.end > effects.yank.start) {
      this.flash(effects.yank.start, effects.yank.end);
    } else {
      this.remember();
    }

    if (effects.message) {
      this.overlay.message(effects.message);
    }

    this.overlay.update(vim.mode, this.pipeline.pendingDisplay(), this.config.settings.showBadge);

    // A rich text editor may normalise our edit or move the selection while
    // re-rendering. Look again once it is done.
    if (wrote && field.deferred) {
      this.scheduleSettle();
    }
  }

  private scheduleSettle(): void {
    clearTimeout(this.settleTimer);
    this.settleTimer = window.setTimeout(() => this.settle(), 0);
  }

  /**
   * A deferred editor has had time to apply our last edit. Continue the edit
   * while it makes progress; if it refuses the rest, its text wins. Then put
   * our selection back. `final` (a key is waiting) settles without waiting.
   */
  private settle(final = false): void {
    clearTimeout(this.settleTimer);
    this.settleTimer = 0;

    if (!this.active) {
      return;
    }

    const field = this.field;
    let text = field.text();

    if (text !== this.vim.text && text !== this.settleSeen) {
      this.settleSeen = text;
      field.write(this.vim.text);
      text = field.text();

      if (text !== this.vim.text && !final) {
        this.scheduleSettle();

        return;
      }
    }

    this.settleSeen = null;

    if (text !== this.vim.text) {
      this.vim.sync(text, this.vim.cursor);
    }

    this.render();
  }

  private remember(): void {
    const sel = this.field.selection();

    this.lastRender = { text: this.field.text(), start: sel.start, end: sel.end };
  }

  /** Briefly select the yanked text, then put the block cursor back. */
  private flash(start: number, end: number): void {
    clearTimeout(this.flashTimer);
    this.field.select(start, end, 'forward');
    this.field.setCursorStyle('flash');
    this.remember();
    const flashed = this.lastRender;

    this.flashTimer = window.setTimeout(() => {
      // Only restore if nothing happened in the meantime.
      if (this.lastRender === flashed && this.active) {
        this.render();
      }
    }, FLASH_MS);
  }
}
