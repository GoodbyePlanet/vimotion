import { normalize, type Settings } from './schema';

/** The extension API: Firefox's promise-based `browser`, or Chrome's `chrome`. */
export const ext: typeof chrome = (globalThis as { browser?: typeof chrome }).browser ?? chrome;

export async function loadSettings(): Promise<Settings> {
  return normalize(await ext.storage.sync.get(null));
}

export async function saveSettings(patch: Partial<Settings>): Promise<void> {
  await ext.storage.sync.set(patch);
}

export async function resetSettings(): Promise<void> {
  await ext.storage.sync.clear();
}

export function onSettingsChanged(cb: (s: Settings) => void): void {
  ext.storage.onChanged.addListener((_changes, area) => {
    if (area === 'sync') {
      void loadSettings().then(cb);
    }
  });
}
