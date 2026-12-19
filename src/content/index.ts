import { keyFromEvent } from '../engine/keynotation';
import { parseMappings } from '../engine/mappings';
import { Registers } from '../engine/registers';
import { DEFAULTS, isExcluded, type Settings } from '../settings/schema';
import { loadSettings, onSettingsChanged } from '../settings/storage';
import { clipboardBridge, refreshClipboard } from './clipboard';
import { type Config, Controller } from './controller';
import { deepActiveElement, eventTarget, type Field, isEditableField } from './field';
import { Overlay } from './overlay';

const config: Config = { settings: DEFAULTS, mappings: [], version: 0 };
const registers = new Registers(clipboardBridge, DEFAULTS.clipboardSync);
const controllers = new WeakMap<Field, Controller>();
let overlay: Overlay | null = null;
let current: Controller | null = null;
let active = false;
/** Keys whose keydown we swallowed; swallow their keyup too. */
const swallowedKeyUps = new Set<string>();

function applySettings(s: Settings): void {
  config.settings = s;
  config.mappings = parseMappings(s.mappings).mappings;
  config.version++;
  registers.clipboardSync = s.clipboardSync;
  const wasActive = active;
  active = s.enabled && !isExcluded(location, s.excludedSites);
  if (wasActive && !active) detach();
  if (!wasActive && active) attachTo(deepActiveElement());
}

function controllerFor(el: Field): Controller {
  let c = controllers.get(el);
  if (!c) {
    overlay ??= new Overlay(document);
    c = new Controller(el, config, overlay, registers, (mode) => {
      if (mode === 'normal' && config.settings.clipboardSync) void refreshClipboard();
    });
    controllers.set(el, c);
  }
  return c;
}

function attachTo(target: unknown): void {
  if (!active || !isEditableField(target)) return;
  if (current?.el === target) return;
  detach();
  current = controllerFor(target);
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
  if (eventTarget(e) !== current.el) return;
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
  if (current && eventTarget(e) === current.el) {
    // Let the browser finish updating the selection first.
    setTimeout(() => current?.onPointer(), 0);
  }
}

function onPaste(e: ClipboardEvent): void {
  if (!active || !current || eventTarget(e) !== current.el) return;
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
