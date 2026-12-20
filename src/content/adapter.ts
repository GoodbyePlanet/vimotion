import { scrollIntoView } from './caret';
import { type Field, lineHeightOf, readSelection, writeValue } from './field';

export interface FieldSelection {
  start: number;
  end: number;
  backward: boolean;
}

export type SelectionDirection = 'forward' | 'backward' | 'none';

/** How the Normal-mode cursor is drawn: a block, the yank flash, or the native caret. */
export type CursorStyle = 'block' | 'flash' | null;

/**
 * What the controller needs from an editable element. The engine works on a
 * plain string with UTF-16 offsets; an adapter turns the element into that
 * string and applies the engine's edits and selections back to it.
 */
export interface FieldAdapter {
  readonly el: HTMLElement;
  readonly multiline: boolean;
  /**
   * True when the page may apply edits after we make them (rich text editors
   * update their DOM from their own model, often a microtask later).
   */
  readonly deferred: boolean;
  /** Focus arrived: prepare the element for editing. */
  activate(): void;
  /** Focus left: undo anything activate() changed. */
  deactivate(): void;
  text(): string;
  selection(): FieldSelection;
  /** Change the text to `next`, touching only the part that differs. */
  write(next: string): void;
  select(start: number, end: number, dir: SelectionDirection): void;
  setCursorStyle(style: CursorStyle): void;
  lineHeight(): number;
  /** Scroll so the line holding `pos` is visible. */
  scrollToPos(pos: number): void;
  /** Did a DOM event happen on this element (or inside it)? */
  contains(target: EventTarget | null): boolean;
}

/** `<input>` and `<textarea>`: the browser gives us the text and offsets directly. */
export class TextFieldAdapter implements FieldAdapter {
  readonly multiline: boolean;
  readonly deferred = false;
  private restoreType: string | null = null;

  constructor(readonly el: Field) {
    this.multiline = el.tagName === 'TEXTAREA';
  }

  activate(): void {
    // Email inputs have no selection API; edit them as text while focused.
    if (this.el instanceof HTMLInputElement && this.el.type === 'email') {
      this.restoreType = 'email';
      this.el.type = 'text';
    }
  }

  deactivate(): void {
    this.setCursorStyle(null);

    if (this.restoreType) {
      (this.el as HTMLInputElement).type = this.restoreType;
      this.restoreType = null;
    }
  }

  text(): string {
    return this.el.value;
  }

  selection(): FieldSelection {
    return readSelection(this.el);
  }

  write(next: string): void {
    if (this.el.value !== next) {
      writeValue(this.el, next);
    }
  }

  select(start: number, end: number, dir: SelectionDirection): void {
    const el = this.el;

    if (el.selectionStart !== start || el.selectionEnd !== end) {
      el.setSelectionRange(start, end, dir);
    }
  }

  setCursorStyle(style: CursorStyle): void {
    if (style) {
      this.el.dataset.vimotionCursor = style;
    } else {
      delete this.el.dataset.vimotionCursor;
    }
  }

  lineHeight(): number {
    return lineHeightOf(this.el);
  }

  scrollToPos(pos: number): void {
    scrollIntoView(this.el, pos, this.lineHeight());
  }

  contains(target: EventTarget | null): boolean {
    return target === this.el;
  }
}
