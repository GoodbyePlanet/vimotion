export interface Register {
  text: string;
  linewise: boolean;
}

/** Bridge to the OS clipboard. read() returns the last known clipboard text. */
export interface ClipboardBridge {
  read(): string | null;
  write(text: string): void;
}

/**
 * Vim registers: unnamed ("), yank (0), named (a-z, A-Z appends),
 * clipboard (+ and *) and black hole (_).
 * With clipboard sync on, the unnamed register mirrors the OS clipboard.
 */
export class Registers {
  private regs = new Map<string, Register>();
  private lastWritten: string | null = null;

  constructor(
    private clipboard: ClipboardBridge | null = null,
    public clipboardSync = false,
  ) {}

  setClipboard(bridge: ClipboardBridge | null): void {
    this.clipboard = bridge;
  }

  /** Store text from a yank (kind "yank") or a delete/change (kind "delete"). */
  store(name: string | undefined, reg: Register, kind: 'yank' | 'delete'): void {
    if (name === '_') {
      return;
    }

    if (name && /^[A-Z]$/.test(name)) {
      const lower = name.toLowerCase();
      const prev = this.regs.get(lower);
      const merged: Register = prev
        ? {
            text: prev.linewise || reg.linewise ? ensureNewline(prev.text) + reg.text : prev.text + reg.text,
            linewise: prev.linewise || reg.linewise,
          }
        : reg;

      this.regs.set(lower, merged);
      this.regs.set('"', merged);

      return;
    }

    if (name && /^[a-z]$/.test(name)) {
      this.regs.set(name, reg);
    }

    if (kind === 'yank' && (!name || name === '"')) {
      this.regs.set('0', reg);
    }

    this.regs.set('"', reg);
    const toClipboard = name === '+' || name === '*' || (!name && this.clipboardSync);

    if (toClipboard) {
      this.writeClipboard(reg);
    }
  }

  get(name: string | undefined): Register | undefined {
    if (name === '_') {
      return undefined;
    }

    if (name === '+' || name === '*' || ((!name || name === '"') && this.clipboardSync)) {
      const fromClip = this.readClipboard();

      if (fromClip) {
        return fromClip;
      }
    }

    if (name === '+' || name === '*') {
      return this.regs.get('+');
    }

    return this.regs.get(name ? name.toLowerCase() : '"');
  }

  private writeClipboard(reg: Register): void {
    this.lastWritten = reg.text;
    this.regs.set('+', reg);
    this.clipboard?.write(reg.text);
  }

  private readClipboard(): Register | undefined {
    const text = this.clipboard?.read();

    if (text === null || text === undefined || text === '') {
      return undefined;
    }

    if (text === this.lastWritten) {
      return this.regs.get('+') ?? { text, linewise: false };
    }

    // Something else put this on the clipboard: treat a trailing newline as linewise.
    return { text, linewise: text.endsWith('\n') };
  }
}

function ensureNewline(s: string): string {
  return s.endsWith('\n') ? s : `${s}\n`;
}
