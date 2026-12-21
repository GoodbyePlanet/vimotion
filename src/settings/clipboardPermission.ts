import { ext } from './storage';

// clipboardRead and clipboardWrite are optional: asked for only when the user
// turns on clipboard sync. Content scripts cannot use the permissions API, so
// the background page records whether they are granted in storage.local.

const CLIPBOARD: chrome.permissions.Permissions = { permissions: ['clipboardRead', 'clipboardWrite'] };
const GRANTED_KEY = 'clipboardGranted';

export function hasClipboardPermission(): Promise<boolean> {
  return ext.permissions.contains(CLIPBOARD);
}

/** Must be called straight from a user gesture, before any await. */
export function requestClipboardPermission(): Promise<boolean> {
  return ext.permissions.request(CLIPBOARD);
}

export function removeClipboardPermission(): Promise<boolean> {
  return ext.permissions.remove(CLIPBOARD);
}

/** Background page: copy the current grant into storage.local. */
export async function recordClipboardPermission(): Promise<void> {
  await ext.storage.local.set({ [GRANTED_KEY]: await hasClipboardPermission() });
}

export async function loadClipboardGranted(): Promise<boolean> {
  const stored = await ext.storage.local.get(GRANTED_KEY);

  return stored[GRANTED_KEY] === true;
}

export function onClipboardGrantedChanged(cb: (granted: boolean) => void): void {
  ext.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && GRANTED_KEY in changes) {
      cb(changes[GRANTED_KEY].newValue === true);
    }
  });
}
