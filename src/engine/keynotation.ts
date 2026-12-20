// Keys are strings: a single character ("j", "J", " ", "<") or a bracketed
// name ("<Esc>", "<CR>", "<C-d>", "<S-Tab>"). Sequences are arrays of keys, so
// a literal "<" never collides with a bracketed name.

export type Key = string;

const DOM_NAMED: Record<string, string> = {
  Escape: 'Esc',
  Enter: 'CR',
  Backspace: 'BS',
  Tab: 'Tab',
  Delete: 'Del',
  Insert: 'Insert',
  ArrowLeft: 'Left',
  ArrowRight: 'Right',
  ArrowUp: 'Up',
  ArrowDown: 'Down',
  Home: 'Home',
  End: 'End',
  PageUp: 'PageUp',
  PageDown: 'PageDown',
};

for (let i = 1; i <= 12; i++) {
  DOM_NAMED[`F${i}`] = `F${i}`;
}

export interface KeyEventLike {
  key: string;
  ctrlKey: boolean;
  altKey: boolean;
  metaKey: boolean;
  shiftKey: boolean;
}

/**
 * Translate a keydown into a Vim key, or null for keys we never handle
 * (bare modifiers, Cmd/Meta shortcuts, dead keys).
 */
export function keyFromEvent(e: KeyEventLike): Key | null {
  if (e.metaKey) {
    return null;
  }

  const k = e.key;

  if (!k || k === 'Dead' || k === 'Unidentified' || k === 'Process') {
    return null;
  }

  if ([...k].length === 1) {
    if (e.ctrlKey) {
      if (k === ' ') {
        return '<C-Space>';
      }

      const lower = k.toLowerCase();
      const isLetter = lower !== k.toUpperCase();

      return e.shiftKey && isLetter ? `<C-S-${lower}>` : `<C-${lower}>`;
    }

    // Alt/Option produces a different character on macOS; treat it as text.
    return k;
  }

  const name = DOM_NAMED[k];

  if (!name) {
    return null;
  }

  let mods = '';

  if (e.ctrlKey) {
    mods += 'C-';
  }

  if (e.altKey) {
    mods += 'A-';
  }

  if (e.shiftKey) {
    mods += 'S-';
  }

  return `<${mods}${name}>`;
}

/** A key that inserts itself as text in Insert mode. */
export function isPrintable(key: Key): boolean {
  return [...key].length === 1;
}

const NAME_ALIASES: Record<string, string> = {
  esc: 'Esc',
  escape: 'Esc',
  cr: 'CR',
  enter: 'CR',
  return: 'CR',
  bs: 'BS',
  backspace: 'BS',
  tab: 'Tab',
  del: 'Del',
  delete: 'Del',
  insert: 'Insert',
  left: 'Left',
  right: 'Right',
  up: 'Up',
  down: 'Down',
  home: 'Home',
  end: 'End',
  pageup: 'PageUp',
  pagedown: 'PageDown',
  nop: 'Nop',
};

for (let i = 1; i <= 12; i++) {
  NAME_ALIASES[`f${i}`] = `F${i}`;
}

const LITERAL_ALIASES: Record<string, string> = {
  space: ' ',
  lt: '<',
  bar: '|',
  bslash: '\\',
};

/** Parse one "<...>" body (without brackets) into a key, or null if invalid. */
function parseBracketed(body: string): Key | null {
  const parts = body.split('-');
  let base = parts.pop() ?? '';

  // "<C-->" means Ctrl + "-": splitting leaves an empty base.
  if (base === '' && parts.length > 0 && parts[parts.length - 1] === '') {
    parts.pop();
    base = '-';
  }

  const mods = new Set<string>();

  for (const m of parts) {
    const lower = m.toLowerCase();

    if (lower === 'c' || lower === 'ctrl') {
      mods.add('C');
    } else if (lower === 'a' || lower === 'm' || lower === 'alt' || lower === 'meta') {
      mods.add('A');
    } else if (lower === 's' || lower === 'shift') {
      mods.add('S');
    } else {
      return null;
    }
  }

  const lowerBase = base.toLowerCase();

  if (mods.size === 0) {
    if (lowerBase in LITERAL_ALIASES) {
      return LITERAL_ALIASES[lowerBase];
    }

    if (lowerBase in NAME_ALIASES) {
      return `<${NAME_ALIASES[lowerBase]}>`;
    }

    return null;
  }

  const single = [...base].length === 1;

  if (lowerBase === 'space') {
    base = 'Space';
  } else if (lowerBase in NAME_ALIASES) {
    base = NAME_ALIASES[lowerBase];
  } else if (lowerBase in LITERAL_ALIASES) {
    base = LITERAL_ALIASES[lowerBase];
  } else if (!single) {
    return null;
  }

  // Shift on a printable key is already part of the character: <S-a> is "A".
  if (!mods.has('C') && !mods.has('A') && [...base].length === 1) {
    return base.toUpperCase();
  }

  // Vim treats <C-D> and <C-d> the same.
  if (mods.has('C') && [...base].length === 1) {
    base = base.toLowerCase();
  }

  const prefix = ['C', 'A', 'S'].filter((m) => mods.has(m)).map((m) => `${m}-`).join('');

  return `<${prefix}${base}>`;
}

/** Parse Vim key notation ("jj", "<Esc>", "<C-d>", "<Space>w") into keys. */
export function parseKeys(notation: string): Key[] {
  const keys: Key[] = [];
  const chars = [...notation];

  for (let i = 0; i < chars.length; i++) {
    const ch = chars[i];

    if (ch === '<') {
      const close = chars.indexOf('>', i + 2);

      if (close > i) {
        const parsed = parseBracketed(chars.slice(i + 1, close).join(''));

        if (parsed !== null) {
          keys.push(parsed);
          i = close;
          continue;
        }
      }
    }

    keys.push(ch);
  }

  return keys;
}

/** Render keys back to notation, for export. */
export function keysToString(keys: readonly Key[]): string {
  return keys
    .map((k) => {
      if (k === ' ') {
        return '<Space>';
      }

      if (k === '<') {
        return '<lt>';
      }

      return k;
    })
    .join('');
}

/** Compact display used by the pending-command indicator. */
export function keysToDisplay(keys: readonly Key[]): string {
  return keys.map((k) => (k === ' ' ? '␣' : k)).join('');
}
