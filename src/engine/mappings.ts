import { type Key, keysToString, parseKeys } from './keynotation';

/** Modes a mapping can apply to. "o" is operator-pending (after d, c, y...). */
export type MapMode = 'n' | 'i' | 'v' | 'o';

export interface Mapping {
  readonly modes: readonly MapMode[];
  readonly lhs: readonly Key[];
  readonly rhs: readonly Key[];
  readonly noremap: boolean;
}

export interface ParseError {
  line: number;
  message: string;
}

const COMMANDS: Record<string, { modes: readonly MapMode[]; noremap: boolean }> = {
  map: { modes: ['n', 'v', 'o'], noremap: false },
  noremap: { modes: ['n', 'v', 'o'], noremap: true },
  nmap: { modes: ['n'], noremap: false },
  nnoremap: { modes: ['n'], noremap: true },
  imap: { modes: ['i'], noremap: false },
  inoremap: { modes: ['i'], noremap: true },
  vmap: { modes: ['v'], noremap: false },
  vnoremap: { modes: ['v'], noremap: true },
  xmap: { modes: ['v'], noremap: false },
  xnoremap: { modes: ['v'], noremap: true },
  omap: { modes: ['o'], noremap: false },
  onoremap: { modes: ['o'], noremap: true },
};

// Short forms Vim users often write: nn, ino, nno, vn...
const ABBREVIATIONS: Record<string, string> = {
  nm: 'nmap',
  nn: 'nnoremap',
  nno: 'nnoremap',
  im: 'imap',
  ino: 'inoremap',
  vm: 'vmap',
  vn: 'vnoremap',
  xm: 'xmap',
  xn: 'xnoremap',
  om: 'omap',
  ono: 'onoremap',
  no: 'noremap',
};

/**
 * Parse vimrc-style mapping lines ("inoremap jj <Esc>").
 * Blank lines and lines starting with `"` are ignored.
 */
export function parseMappings(source: string): { mappings: Mapping[]; errors: ParseError[] } {
  const mappings: Mapping[] = [];
  const errors: ParseError[] = [];

  source.split('\n').forEach((raw, i) => {
    const line = raw.trim();

    if (line === '' || line.startsWith('"')) {
      return;
    }

    const m = /^:?(\S+)\s+(.*)$/.exec(line);

    if (!m) {
      errors.push({ line: i + 1, message: `Expected "<command> <lhs> <rhs>"` });

      return;
    }

    const name = ABBREVIATIONS[m[1]] ?? m[1];
    const cmd = COMMANDS[name];

    if (!cmd) {
      errors.push({ line: i + 1, message: `Unknown command "${m[1]}"` });

      return;
    }

    let rest = m[2].trim();

    // Ignore Vim map arguments such as <silent> that mean nothing here.
    while (/^<(silent|buffer|nowait|expr|unique|special|script)>\s*/i.test(rest)) {
      rest = rest.replace(/^<[^>]+>\s*/, '');
    }

    const sp = rest.search(/\s/);

    if (sp < 0) {
      errors.push({ line: i + 1, message: 'Missing right-hand side' });

      return;
    }

    const lhs = parseKeys(rest.slice(0, sp));
    const rhs = parseKeys(rest.slice(sp).trim());

    if (lhs.length === 0 || rhs.length === 0) {
      errors.push({ line: i + 1, message: 'Empty left- or right-hand side' });

      return;
    }

    mappings.push({ modes: cmd.modes, lhs, rhs: rhs.filter((k) => k !== '<Nop>'), noremap: cmd.noremap });
  });

  return { mappings, errors };
}

/** Render a mapping back to a vimrc line. */
export function formatMapping(m: Mapping): string {
  // One mode: nmap, imap... Several (n, v and o): plain map.
  const prefix = m.modes.length === 1 ? m.modes[0] : '';
  const cmd = `${prefix}${m.noremap ? 'noremap' : 'map'}`;
  const rhs = m.rhs.length === 0 ? '<Nop>' : keysToString(m.rhs);

  return `${cmd} ${keysToString(m.lhs)} ${rhs}`;
}

// ---------- resolution ----------

interface TrieNode {
  children: Map<Key, TrieNode>;
  mapping?: Mapping;
}

function newNode(): TrieNode {
  return { children: new Map() };
}

/** What the caller should do with keys after the mapper has seen them. */
export type MapAction =
  /** Execute this key without applying mappings to it. */
  | { type: 'literal'; key: Key }
  /** The keys `lhs` matched a mapping: execute its rhs. */
  | { type: 'mapped'; mapping: Mapping; lhs: readonly Key[] }
  /** Keys are held waiting for more input (start the timeout). */
  | { type: 'pending'; keys: Key[] };

/**
 * Resolves typed keys against mappings with Vim semantics: a key that is
 * the prefix of a longer mapping is held until the mapping completes, the
 * next key breaks it, or the timeout fires.
 */
export class Mapper {
  private tries = new Map<MapMode, TrieNode>();
  /** Keys held as a possible mapping prefix, and the mode they were typed in. */
  private held: { keys: Key[]; mode: MapMode } | null = null;

  constructor(mappings: Mapping[] = []) {
    this.setMappings(mappings);
  }

  /** A mapper sharing these mappings but with its own held keys (for expanding rhs). */
  fork(): Mapper {
    const m = new Mapper();

    m.tries = this.tries;

    return m;
  }

  setMappings(mappings: Mapping[]): void {
    this.tries.clear();
    this.reset();

    for (const m of mappings) {
      for (const mode of m.modes) {
        let node: TrieNode | undefined = this.tries.get(mode);

        if (!node) {
          node = newNode();
          this.tries.set(mode, node);
        }

        for (const k of m.lhs) {
          let next: TrieNode | undefined = node.children.get(k);

          if (!next) {
            next = newNode();
            node.children.set(k, next);
          }

          node = next;
        }

        node.mapping = m; // later lines win, like Vim
      }
    }
  }

  /** Does some mapping in `mode` start with `key`? */
  startsMapping(mode: MapMode, key: Key): boolean {
    return this.tries.get(mode)?.children.has(key) ?? false;
  }

  /** Keys currently held as a possible mapping prefix. */
  get pending(): readonly Key[] {
    return this.held?.keys ?? [];
  }

  reset(): void {
    this.held = null;
  }

  private walk(mode: MapMode, keys: readonly Key[]): TrieNode | undefined {
    let node = this.tries.get(mode);

    for (const k of keys) {
      if (!node) {
        return undefined;
      }

      node = node.children.get(k);
    }

    return node;
  }

  /**
   * Feed one key typed in `mode` (null: mappings never apply, e.g. after f).
   * Returns actions covering every held key plus this one, in order.
   */
  feed(key: Key, mode: MapMode | null): MapAction[] {
    if (mode === null) {
      return [...this.flush(), { type: 'literal', key }];
    }

    if (this.held && this.held.mode !== mode) {
      return [...this.flush(), ...this.feed(key, mode)];
    }

    return this.resolve([...this.pending, key], mode, false);
  }

  /** The timeout fired: resolve whatever is held without waiting further. */
  timeout(): MapAction[] {
    return this.flush();
  }

  private flush(): MapAction[] {
    const held = this.held;

    this.reset();

    return held ? this.resolve(held.keys, held.mode, true) : [];
  }

  /**
   * Resolve a key sequence. With `final`, nothing may be held: a sequence that
   * is only a prefix gets resolved as far as possible.
   */
  private resolve(seq: Key[], mode: MapMode, final: boolean): MapAction[] {
    if (seq.length === 0) {
      return [];
    }

    const node = this.walk(mode, seq);

    if (node && node.children.size > 0 && !final) {
      this.held = { keys: seq, mode };

      return [{ type: 'pending', keys: [...seq] }];
    }

    this.reset();

    if (node?.mapping) {
      return [{ type: 'mapped', mapping: node.mapping, lhs: seq }];
    }

    // Longest proper prefix that is a complete mapping.
    for (let len = seq.length - 1; len >= 1; len--) {
      const m = this.walk(mode, seq.slice(0, len))?.mapping;

      if (m) {
        const head: MapAction = { type: 'mapped', mapping: m, lhs: seq.slice(0, len) };

        return [head, ...this.resolve(seq.slice(len), mode, final)];
      }
    }

    // No mapping: the first key is literal, the rest is looked at again.
    return [{ type: 'literal', key: seq[0] }, ...this.resolve(seq.slice(1), mode, final)];
  }
}
