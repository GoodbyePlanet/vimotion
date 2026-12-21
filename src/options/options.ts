import { parseMappings } from '../engine/mappings';
import {
  hasClipboardPermission,
  removeClipboardPermission,
  requestClipboardPermission,
} from '../settings/clipboardPermission';
import { DEFAULTS, normalize, type Settings } from '../settings/schema';
import { loadSettings, resetSettings, saveSettings } from '../settings/storage';

type Control = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;
type Key = keyof Settings;

const controls = [...document.querySelectorAll<Control>('[data-key]')];
const status = document.getElementById('status')!;
const report = document.getElementById('mapping-report')!;
const mappingsBox = document.getElementById('mappings') as HTMLTextAreaElement;
const clipboardBox = document.querySelector<HTMLInputElement>('[data-key="clipboardSync"]')!;

let saveTimer = 0;
let statusTimer = 0;

function showStatus(text: string): void {
  status.textContent = text;
  clearTimeout(statusTimer);
  statusTimer = window.setTimeout(() => {
    status.textContent = '';
  }, 1500);
}

function isCheckbox(el: Control): el is HTMLInputElement {
  return el instanceof HTMLInputElement && el.type === 'checkbox';
}

function isNumberInput(el: Control): el is HTMLInputElement {
  return el instanceof HTMLInputElement && el.type === 'number';
}

function fill(s: Settings, clipboardGranted: boolean): void {
  for (const el of controls) {
    const value = s[el.dataset.key as Key];

    if (isCheckbox(el)) {
      el.checked = Boolean(value);
    } else {
      el.value = String(value);
    }
  }

  // The setting syncs across browsers; the permission is granted per browser.
  clipboardBox.checked = s.clipboardSync && clipboardGranted;
  validateMappings();
}

async function onClipboardToggle(): Promise<void> {
  if (clipboardBox.checked) {
    // Called before any await, so the click still counts as a user gesture.
    const granted = await requestClipboardPermission();

    if (!granted) {
      clipboardBox.checked = false;
      showStatus('Clipboard access not granted');

      return;
    }
  } else {
    await removeClipboardPermission();
  }

  await saveSettings({ clipboardSync: clipboardBox.checked });
  showStatus('Saved');
}

function read(el: Control): unknown {
  if (isCheckbox(el)) {
    return el.checked;
  }

  if (isNumberInput(el)) {
    return Number(el.value);
  }

  return el.value;
}

function validateMappings(): void {
  const { mappings, errors } = parseMappings(mappingsBox.value);

  report.replaceChildren();
  const summary = document.createElement('div');

  summary.textContent = `${mappings.length} mapping${mappings.length === 1 ? '' : 's'} active`;
  report.append(summary);

  for (const e of errors) {
    const line = document.createElement('div');

    line.className = 'error';
    line.textContent = `Line ${e.line}: ${e.message} (ignored)`;
    report.append(line);
  }
}

function scheduleSave(): void {
  clearTimeout(saveTimer);
  saveTimer = window.setTimeout(() => void save(), 350);
}

async function save(): Promise<void> {
  const raw: Record<string, unknown> = {};

  for (const el of controls) {
    raw[el.dataset.key as Key] = read(el);
  }

  const s = normalize(raw);
  // Saved by onClipboardToggle; an unchecked box may only mean this browser has no grant yet.
  const patch: Partial<Settings> = { ...s };

  delete patch.clipboardSync;
  await saveSettings(patch);

  // Show clamped numbers, except in the field being typed in.
  for (const el of controls) {
    if (isNumberInput(el) && el !== document.activeElement) {
      el.value = String(s[el.dataset.key as Key]);
    }
  }

  showStatus('Saved');
}

for (const el of controls) {
  if (el === clipboardBox) {
    el.addEventListener('change', () => void onClipboardToggle());

    continue;
  }

  el.addEventListener(isCheckbox(el) ? 'change' : 'input', () => {
    if (el === mappingsBox) {
      validateMappings();
    }

    scheduleSave();
  });
}

document.getElementById('add-btn')!.addEventListener('click', () => {
  const mode = (document.getElementById('add-mode') as HTMLSelectElement).value;
  const lhs = document.getElementById('add-lhs') as HTMLInputElement;
  const rhs = document.getElementById('add-rhs') as HTMLInputElement;
  const l = lhs.value.trim().replace(/\s+/g, '<Space>');
  const r = rhs.value.trim();

  if (!l || !r) {
    (l ? rhs : lhs).focus();

    return;
  }

  const text = mappingsBox.value.replace(/\n*$/, '\n');

  mappingsBox.value = `${text}${mode} ${l} ${r}\n`;
  lhs.value = '';
  rhs.value = '';
  validateMappings();
  scheduleSave();
});

document.getElementById('reset')!.addEventListener('click', async () => {
  if (!confirm('Reset all Vimotion settings, including your mappings?')) {
    return;
  }

  await Promise.all([resetSettings(), removeClipboardPermission()]);
  fill(DEFAULTS, false);
  showStatus('Reset');
});

void Promise.all([loadSettings(), hasClipboardPermission()]).then(([s, granted]) => fill(s, granted));
