export type StartMode = 'insert' | 'normal';

export interface Settings {
  enabled: boolean;
  /** Mode a field starts in when it gets focus. */
  startMode: StartMode;
  autoCloseBrackets: boolean;
  /** Spaces per indent level for >, < and <Tab> in mappings. */
  tabWidth: number;
  /** Mirror the unnamed register to the OS clipboard. Needs the optional clipboard permissions. */
  clipboardSync: boolean;
  yankHighlight: boolean;
  /** Lines moved by Ctrl-d / Ctrl-u. 0 = half the visible rows. */
  scrollJumpLines: number;
  /** Milliseconds to wait for the rest of a mapping (Vim's 'timeoutlen'). */
  timeoutlen: number;
  showBadge: boolean;
  /** vimrc-style mapping lines. */
  mappings: string;
  /** One pattern per line: "example.com", "*.example.com", "github.com/*\/edit*". */
  excludedSites: string;
  /** Vim keys in rich text editors (contenteditable), not just inputs and textareas. */
  richText: boolean;
  /** Sites, in the excludedSites format, where rich text editors are left alone. */
  richTextExcludedSites: string;
}

export const DEFAULT_MAPPINGS = `" Vimotion mappings, in vimrc syntax.
" Commands: map noremap nmap nnoremap imap inoremap vmap vnoremap omap onoremap
inoremap jj <Esc>
`;

export const DEFAULTS: Settings = {
  enabled: true,
  startMode: 'insert',
  autoCloseBrackets: false,
  tabWidth: 2,
  clipboardSync: false,
  yankHighlight: true,
  scrollJumpLines: 0,
  timeoutlen: 300,
  showBadge: true,
  mappings: DEFAULT_MAPPINGS,
  excludedSites: '',
  richText: true,
  // Docs draws its own text; its contenteditable is a hidden keyboard target.
  richTextExcludedSites: 'docs.google.com',
};

function num(v: unknown, fallback: number, min: number, max: number): number {
  const n = typeof v === 'number' ? v : typeof v === 'string' ? Number(v) : NaN;

  if (!Number.isFinite(n)) {
    return fallback;
  }

  return Math.min(max, Math.max(min, Math.round(n)));
}

function bool(v: unknown, fallback: boolean): boolean {
  return typeof v === 'boolean' ? v : fallback;
}

function str(v: unknown, fallback: string): string {
  return typeof v === 'string' ? v : fallback;
}

/** Fill in defaults and clamp anything out of range. */
export function normalize(raw: unknown): Settings {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;

  return {
    enabled: bool(r.enabled, DEFAULTS.enabled),
    startMode: r.startMode === 'normal' || r.startMode === 'insert' ? r.startMode : DEFAULTS.startMode,
    autoCloseBrackets: bool(r.autoCloseBrackets, DEFAULTS.autoCloseBrackets),
    tabWidth: num(r.tabWidth, DEFAULTS.tabWidth, 1, 16),
    clipboardSync: bool(r.clipboardSync, DEFAULTS.clipboardSync),
    yankHighlight: bool(r.yankHighlight, DEFAULTS.yankHighlight),
    scrollJumpLines: num(r.scrollJumpLines, DEFAULTS.scrollJumpLines, 0, 500),
    timeoutlen: num(r.timeoutlen, DEFAULTS.timeoutlen, 50, 5000),
    showBadge: bool(r.showBadge, DEFAULTS.showBadge),
    mappings: str(r.mappings, DEFAULTS.mappings),
    excludedSites: str(r.excludedSites, DEFAULTS.excludedSites),
    richText: bool(r.richText, DEFAULTS.richText),
    richTextExcludedSites: str(r.richTextExcludedSites, DEFAULTS.richTextExcludedSites),
  };
}

function globToRegExp(glob: string): RegExp {
  const body = glob
    .split('*')
    .map((part) => part.replace(/[.+?^${}()|[\]\\]/g, '\\$&'))
    .join('.*');

  return new RegExp(`^${body}$`, 'i');
}

/**
 * Is this page excluded? Patterns without "/" match the host name
 * ("*.example.com" also matches "example.com"); patterns with "/" match
 * host + path.
 */
export function isExcluded(location: { hostname: string; pathname: string }, patterns: string): boolean {
  const host = location.hostname;
  const hostPath = host + location.pathname;

  return patterns
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l !== '' && !l.startsWith('#'))
    .some((raw) => {
      const p = raw.replace(/^[a-z]+:\/\//i, '');

      if (p.includes('/')) {
        return globToRegExp(p).test(hostPath);
      }

      if (globToRegExp(p).test(host)) {
        return true;
      }

      return p.startsWith('*.') && globToRegExp(p.slice(2)).test(host);
    });
}
