import type { ClipboardBridge } from '../engine/registers';

// Reading the clipboard is async but Vim's "p" is not, so we keep a copy and
// refresh it whenever the clipboard may have changed (focus, copy, Esc).
let cached: string | null = null;

export const clipboardBridge: ClipboardBridge = {
  read: () => cached,
  write(text: string) {
    cached = text;
    navigator.clipboard?.writeText(text).catch(() => {
      // Not a secure context or no permission: registers still work in-page.
    });
  },
};

export async function refreshClipboard(): Promise<void> {
  try {
    if (navigator.clipboard?.readText) {
      cached = await navigator.clipboard.readText();
    }
  } catch {
    // Permission missing or the document is not focused.
  }
}
