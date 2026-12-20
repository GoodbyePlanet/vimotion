import { diffText } from '../engine/text';
import type { FieldSelection } from './adapter';

export type Field = HTMLInputElement | HTMLTextAreaElement;

const INPUT_TYPES = new Set(['text', 'search', 'url', 'tel', 'email', 'password']);

/** Text inputs and textareas the user can edit. */
export function isEditableField(el: unknown): el is Field {
  if (!el || typeof el !== 'object' || !('tagName' in el)) {
    return false;
  }

  const node = el as Field;

  if (node.disabled || node.readOnly) {
    return false;
  }

  if (node.tagName === 'TEXTAREA') {
    return true;
  }

  return node.tagName === 'INPUT' && INPUT_TYPES.has(node.type);
}

/** The element a DOM event really happened on, looking inside shadow roots. */
export function eventTarget(e: Event): EventTarget | null {
  return (e.composedPath?.()[0] as EventTarget | undefined) ?? e.target;
}

/** The focused element, looking inside shadow roots. */
export function deepActiveElement(doc: Document = document): Element | null {
  let el: Element | null = doc.activeElement;

  while (el?.shadowRoot?.activeElement) {
    el = el.shadowRoot.activeElement;
  }

  return el;
}

export function readSelection(el: Field): FieldSelection {
  const len = el.value.length;
  const start = el.selectionStart ?? len;
  const end = el.selectionEnd ?? start;

  return { start, end, backward: el.selectionDirection === 'backward' };
}

/**
 * Change the field's value to `next`, touching only the part that differs.
 * execCommand keeps the browser's own undo and fires the input events that
 * React, Vue and friends listen to; setRangeText is the fallback.
 */
export function writeValue(el: Field, next: string): void {
  const d = diffText(el.value, next);

  if (!d) {
    return;
  }

  const end = d.start + d.removed.length;
  let ok = false;

  try {
    el.setSelectionRange(d.start, end);
    const doc = el.ownerDocument;

    ok = d.inserted ? doc.execCommand('insertText', false, d.inserted) : doc.execCommand('delete', false);
  } catch {
    ok = false;
  }

  if (ok && el.value === next) {
    return;
  }

  if (!ok) {
    el.setRangeText(d.inserted, d.start, end, 'end');
  } else {
    // A page handler changed the edit; force the value through the native setter.
    const proto = Object.getPrototypeOf(el) as object;

    Object.getOwnPropertyDescriptor(proto, 'value')?.set?.call(el, next);
  }

  el.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: d.inserted }));
}

/**
 * Set a data-* attribute, or remove it for null. Skips the write when nothing
 * changes: this runs on every key, and pages may watch these elements.
 */
export function setData(el: HTMLElement, key: string, value: string | null): void {
  if ((el.dataset[key] ?? null) === value) {
    return;
  }

  if (value === null) {
    delete el.dataset[key];
  } else {
    el.dataset[key] = value;
  }
}

export function lineHeightOf(el: Element): number {
  const cs = getComputedStyle(el);
  const lh = parseFloat(cs.lineHeight);

  if (Number.isFinite(lh)) {
    return lh;
  }

  return (parseFloat(cs.fontSize) || 16) * 1.2;
}
