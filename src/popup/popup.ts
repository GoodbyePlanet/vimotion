import type { Settings } from '../settings/schema';
import { ext, loadSettings, saveSettings } from '../settings/storage';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

async function main(): Promise<void> {
  // Ask for the tab now; it does not depend on the settings.
  const tabs = ext.tabs.query({ active: true, currentWindow: true });
  const s = await loadSettings();
  const enabled = $<HTMLInputElement>('enabled');

  enabled.checked = s.enabled;
  enabled.addEventListener('change', () => void saveSettings({ enabled: enabled.checked }));

  $('options').addEventListener('click', () => void ext.runtime.openOptionsPage());

  const [tab] = await tabs;
  let host = '';

  try {
    const url = new URL(tab?.url ?? '');

    if (url.protocol === 'http:' || url.protocol === 'https:') {
      host = url.hostname;
    }
  } catch {
    // No URL for this tab (chrome:// pages, new tab).
  }

  if (!host) {
    return;
  }

  $('site-row').hidden = false;
  $('host').textContent = host;
  siteToggle($<HTMLInputElement>('site'), s, 'excludedSites', host);

  if (s.richText) {
    $('rich-row').hidden = false;
    siteToggle($<HTMLInputElement>('rich-site'), s, 'richTextExcludedSites', host);
  }
}

/** A checkbox that adds `host` to, or removes it from, a list of site patterns. */
function siteToggle(box: HTMLInputElement, s: Settings, key: 'excludedSites' | 'richTextExcludedSites', host: string): void {
  const lines = () => s[key].split('\n').map((l) => l.trim());

  box.checked = lines().includes(host);
  box.addEventListener('change', () => {
    const rest = lines().filter((l) => l !== '' && l !== host);

    s[key] = (box.checked ? [...rest, host] : rest).join('\n');
    void saveSettings({ [key]: s[key] });
    $('reload-hint').hidden = false;
  });
}

void main();
