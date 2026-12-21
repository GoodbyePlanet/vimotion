import type { ClipboardBridge } from '../engine/registers';

// Reading the clipboard is async but Vim's "p" is not, so we keep a copy and
// refresh it whenever the clipboard may have changed (focus, copy, Esc).
let cached: string | null = null;
// Without the optional clipboard permissions, touching navigator.clipboard
// would make the page ask the user for clipboard access in the site's name.
// Until they are granted, "+ and "* stay in-page.
let allowed = false;

export function setClipboardAllowed(value: boolean): void {
  allowed = value;
}

export const clipboardBridge: ClipboardBridge = {
  read: () => cached,
  write(text: string) {
    cached = text;

    if (!allowed) {
      return;
    }

    navigator.clipboard?.writeText(text).catch(() => {
      // Not a secure context or no permission: registers still work in-page.
    });
  },
};

export async function refreshClipboard(): Promise<void> {
  if (!allowed) {
    return;
  }

  try {
    if (navigator.clipboard?.readText) {
      cached = await navigator.clipboard.readText();
    }
  } catch {
    // Permission missing or the document is not focused.
  }
}
