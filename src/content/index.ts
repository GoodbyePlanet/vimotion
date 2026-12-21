import { keyFromEvent } from '../engine/keynotation';
import { parseMappings } from '../engine/mappings';
import { Registers } from '../engine/registers';
import { loadClipboardGranted, onClipboardGrantedChanged } from '../settings/clipboardPermission';
import { DEFAULTS, isExcluded, type Settings } from '../settings/schema';
import { loadSettings, onSettingsChanged } from '../settings/storage';
import { type FieldAdapter, TextFieldAdapter } from './adapter';
import { clipboardBridge, refreshClipboard, setClipboardAllowed } from './clipboard';
import { type Config, Controller } from './controller';
import { deepActiveElement, eventTarget, isEditableField } from './field';
import { Overlay } from './overlay';
import { ContentEditableAdapter, editingHost } from './richtext';

const config: Config = { settings: DEFAULTS, mappings: [], version: 0 };
const registers = new Registers(clipboardBridge, false);
/** The optional clipboard permissions are granted in this browser. */
let clipboardGranted = false;
const controllers = new WeakMap<HTMLElement, Controller>();
let overlay: Overlay | null = null;
let current: Controller | null = null;
let active = false;
/** Rich text editors (contenteditable) get Vim keys on this page. */
let richText = false;
/** Keys whose keydown we swallowed; swallow their keyup too. */
const swallowedKeyUps = new Set<string>();

/** Settings sync across browsers, but the clipboard grant is per browser. */
function applyClipboard(): void {
  setClipboardAllowed(clipboardGranted);
  registers.clipboardSync = config.settings.clipboardSync && clipboardGranted;
}

function applySettings(s: Settings): void {
  config.settings = s;
  config.mappings = parseMappings(s.mappings).mappings;
  config.version++;
  applyClipboard();
  const wasActive = active;

  active = s.enabled && !isExcluded(location, s.excludedSites);
  richText = s.richText && !isExcluded(location, s.richTextExcludedSites);

  if (wasActive && !active) {
    detach();
  }

  if (current && current.field instanceof ContentEditableAdapter && !richText) {
    detach();
  }

  if (active && !current) {
    attachTo(deepActiveElement());
  }
}

/** The element Vimotion should drive for this focus target, if any. */
function fieldFor(target: unknown): HTMLElement | null {
  if (isEditableField(target)) {
    return target;
  }

  if (richText && target instanceof Element) {
    return editingHost(target);
  }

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
      if (mode === 'normal') {
        syncClipboard();
      }
    });
    controllers.set(el, c);
  }

  return c;
}

function attachTo(target: unknown): void {
  if (!active) {
    return;
  }

  const el = fieldFor(target);

  if (!el) {
    return;
  }

  if (current?.el === el) {
    return;
  }

  detach();
  current = controllerFor(el);
  current.activate();
  syncClipboard();
}

function detach(): void {
  current?.deactivate();
  current = null;
}

/** Read the clipboard again for p and "+p while a field is attached. */
function syncClipboard(): void {
  if (current) {
    void refreshClipboard();
  }
}

/** The controller of the field this event happened in, if Vimotion drives it. */
function targetController(e: Event): Controller | null {
  if (current?.field.contains(eventTarget(e))) {
    return current;
  }

  return null;
}

/**
 * Wrap a listener so it ignores events that page scripts dispatch themselves
 * (isTrusted is false). Otherwise a page could send its own field a fake <Esc>
 * then p, and read the user's clipboard out of the field.
 */
function trusted<E extends Event>(handler: (e: E) => void): (e: E) => void {
  return (e) => {
    if (e.isTrusted) {
      handler(e);
    }
  };
}

function onFocusIn(e: FocusEvent): void {
  attachTo(eventTarget(e));
}

function onFocusOut(e: FocusEvent): void {
  if (current && eventTarget(e) === current.el) {
    // Focus may move inside a shadow root and back; check once it settles.
    queueMicrotask(() => {
      if (current && deepActiveElement() !== current.el) {
        detach();
      }
    });
  }
}

function onKeyDown(e: KeyboardEvent): void {
  const controller = targetController(e);

  if (!controller || e.isComposing || e.keyCode === 229) {
    return;
  }

  const key = keyFromEvent(e);

  if (!key) {
    return;
  }

  if (controller.handleKey(key) === 'consumed') {
    e.preventDefault();
    e.stopImmediatePropagation();
    swallowedKeyUps.add(e.code);
  }
}

function onKeyUp(e: KeyboardEvent): void {
  if (swallowedKeyUps.delete(e.code)) {
    e.stopImmediatePropagation();
  }
}

function onPointerUp(e: Event): void {
  if (targetController(e)) {
    // Let the browser finish updating the selection first.
    setTimeout(() => current?.onPointer(), 0);
  }
}

function onPaste(e: ClipboardEvent): void {
  const controller = targetController(e);

  if (controller?.paste(e.clipboardData?.getData('text/plain') ?? '')) {
    e.preventDefault();
    e.stopImmediatePropagation();
  }
}

/** The user copied or cut: read the clipboard again for p. */
function onCopyOrCut(): void {
  if (active) {
    // The browser writes the clipboard after this event; read it once that is done.
    setTimeout(() => void refreshClipboard(), 0);
  }
}

function init(): void {
  window.addEventListener('focusin', trusted(onFocusIn), true);
  window.addEventListener('focusout', trusted(onFocusOut), true);
  window.addEventListener('keydown', trusted(onKeyDown), true);
  window.addEventListener('keyup', trusted(onKeyUp), true);
  window.addEventListener('mouseup', trusted(onPointerUp), true);
  window.addEventListener('focus', trusted(syncClipboard));
  window.addEventListener('paste', trusted(onPaste), true);
  document.addEventListener('copy', trusted(onCopyOrCut), true);
  document.addEventListener('cut', trusted(onCopyOrCut), true);

  onSettingsChanged(applySettings);
  onClipboardGrantedChanged((granted) => {
    clipboardGranted = granted;
    applyClipboard();
  });
  void loadClipboardGranted().then((granted) => {
    clipboardGranted = granted;
    applyClipboard();
  });
  void loadSettings().then(applySettings);
}

init();
