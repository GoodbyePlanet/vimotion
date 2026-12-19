import { keyFromEvent } from '../engine/keynotation';
import { parseMappings } from '../engine/mappings';
import { Registers } from '../engine/registers';
import { DEFAULTS, isExcluded, type Settings } from '../settings/schema';
import { loadSettings, onSettingsChanged } from '../settings/storage';
import { type FieldAdapter, TextFieldAdapter } from './adapter';
import { clipboardBridge, refreshClipboard } from './clipboard';
import { type Config, Controller } from './controller';
import { deepActiveElement, eventTarget, isEditableField } from './field';
import { Overlay } from './overlay';
import { ContentEditableAdapter, editingHost } from './richtext';

const config: Config = { settings: DEFAULTS, mappings: [], version: 0 };
const registers = new Registers(clipboardBridge, DEFAULTS.clipboardSync);
const controllers = new WeakMap<HTMLElement, Controller>();
let overlay: Overlay | null = null;
let current: Controller | null = null;
let active = false;
/** Rich text editors (contenteditable) get Vim keys on this page. */
let richText = false;
/** Keys whose keydown we swallowed; swallow their keyup too. */
const swallowedKeyUps = new Set<string>();

function applySettings(s: Settings): void {
  config.settings = s;
  config.mappings = parseMappings(s.mappings).mappings;
  config.version++;
  registers.clipboardSync = s.clipboardSync;
  const wasActive = active;
  active = s.enabled && !isExcluded(location, s.excludedSites);
  richText = s.richText && !isExcluded(location, s.richTextExcludedSites);
  if (wasActive && !active) detach();
  if (current && current.field instanceof ContentEditableAdapter && !richText) detach();
  if (active && !current) attachTo(deepActiveElement());
}

/** The element Vimotion should drive for this focus target, if any. */
function fieldFor(target: unknown): HTMLElement | null {
  if (isEditableField(target)) return target;
  if (richText && target instanceof Element) return editingHost(target);
  return null;
}

function adapterFor(el: HTMLElement): FieldAdapter {
  return isEditableField(el) ? new TextFieldAdapter(el) : new ContentEditableAdapter(el);
}

function controllerFor(el: HTMLElement): Controller {
  let c = controllers.get(el);
  if (!c) {
    overlay ??= new Overlay(document);
    c = new Controller(adapterFor(el), config, overlay, registers, (mode) => {
      if (mode === 'normal' && config.settings.clipboardSync) void refreshClipboard();
    });
    controllers.set(el, c);
  }
  return c;
}

function attachTo(target: unknown): void {
  if (!active) return;
  const el = fieldFor(target);
  if (!el) return;
  if (current?.el === el) return;
  detach();
  current = controllerFor(el);
  current.activate();
  if (config.settings.clipboardSync) void refreshClipboard();
}

function detach(): void {
  current?.deactivate();
  current = null;
}

function onFocusIn(e: FocusEvent): void {
  attachTo(eventTarget(e));
}

function onFocusOut(e: FocusEvent): void {
  if (current && eventTarget(e) === current.el) {
    // Focus may move inside a shadow root and back; check once it settles.
    queueMicrotask(() => {
      if (current && deepActiveElement() !== current.el) detach();
    });
  }
}

function onKeyDown(e: KeyboardEvent): void {
  if (!active || !current || e.isComposing || e.keyCode === 229) return;
  if (!current.field.contains(eventTarget(e))) return;
  const key = keyFromEvent(e);
  if (!key) return;
  if (current.handleKey(key) === 'consumed') {
    e.preventDefault();
    e.stopImmediatePropagation();
    swallowedKeyUps.add(e.code);
  }
}

function onKeyUp(e: KeyboardEvent): void {
  if (swallowedKeyUps.delete(e.code)) e.stopImmediatePropagation();
}

function onPointerUp(e: Event): void {
  if (current?.field.contains(eventTarget(e))) {
    // Let the browser finish updating the selection first.
    setTimeout(() => current?.onPointer(), 0);
  }
}

function onPaste(e: ClipboardEvent): void {
  if (!active || !current || !current.field.contains(eventTarget(e))) return;
  if (current.paste(e.clipboardData?.getData('text/plain') ?? '')) {
    e.preventDefault();
    e.stopImmediatePropagation();
  }
}

function init(): void {
  window.addEventListener('focusin', onFocusIn, true);
  window.addEventListener('focusout', onFocusOut, true);
  window.addEventListener('keydown', onKeyDown, true);
  window.addEventListener('keyup', onKeyUp, true);
  window.addEventListener('mouseup', onPointerUp, true);
  window.addEventListener('focus', () => {
    if (active && config.settings.clipboardSync) void refreshClipboard();
  });
  window.addEventListener('paste', onPaste, true);
  document.addEventListener('copy', () => setTimeout(() => void refreshClipboard(), 0), true);
  document.addEventListener('cut', () => setTimeout(() => void refreshClipboard(), 0), true);

  onSettingsChanged(applySettings);
  void loadSettings().then(applySettings);
}

init();
