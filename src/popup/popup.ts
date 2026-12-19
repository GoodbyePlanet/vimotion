import { ext, loadSettings, saveSettings } from '../settings/storage';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

async function main(): Promise<void> {
  const s = await loadSettings();
  const enabled = $<HTMLInputElement>('enabled');
  enabled.checked = s.enabled;
  enabled.addEventListener('change', () => void saveSettings({ enabled: enabled.checked }));

  $('options').addEventListener('click', () => void ext.runtime.openOptionsPage());

  const [tab] = await ext.tabs.query({ active: true, currentWindow: true });
  let host = '';
  try {
    const url = new URL(tab?.url ?? '');
    if (url.protocol === 'http:' || url.protocol === 'https:') host = url.hostname;
  } catch {
    // No URL for this tab (chrome:// pages, new tab).
  }
  if (!host) return;

  $('site-row').hidden = false;
  $('host').textContent = host;
  const site = $<HTMLInputElement>('site');
  const lines = () => s.excludedSites.split('\n').map((l) => l.trim());
  site.checked = lines().includes(host);
  site.addEventListener('change', () => {
    const rest = lines().filter((l) => l !== '' && l !== host);
    s.excludedSites = (site.checked ? [...rest, host] : rest).join('\n');
    void saveSettings({ excludedSites: s.excludedSites });
    $('reload-hint').hidden = false;
  });
}

void main();
