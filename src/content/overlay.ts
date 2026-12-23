import type { Mode } from '../engine/vim';
import { visibleRect } from './viewport';

/** The badge's mode label. The command line shows only the typed command. */
const LABELS: Record<Mode, string> = {
  normal: 'NORMAL',
  insert: 'INSERT',
  visual: 'VISUAL',
  visualLine: 'V-LINE',
  cmdline: '',
};

const STYLE = `
:host { all: initial; }
.badge {
  position: fixed;
  z-index: 2147483647;
  pointer-events: none;
  display: none;
  align-items: center;
  gap: 6px;
  max-width: 60vw;
  padding: 2px 7px;
  border-radius: 4px;
  font: 600 11px/16px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  letter-spacing: 0.02em;
  color: #fff;
  background: #2f6f3e;
  box-shadow: 0 1px 3px rgba(0, 0, 0, 0.3);
  white-space: nowrap;
  opacity: 0.92;
}
.badge.show { display: inline-flex; }
.badge[data-mode="insert"] { background: #3b5bab; }
.badge[data-mode="visual"], .badge[data-mode="visualLine"] { background: #8a4a9c; }
.badge[data-mode="cmdline"] { background: #444; }
.pending { font-weight: 400; color: #ffe9a8; }
.pending:empty, .msg:empty { display: none; }
.msg { font-weight: 400; color: #ffd0d0; overflow: hidden; text-overflow: ellipsis; }
`;

const BADGE_HEIGHT = 20;
const GAP = 3;

/** The mode badge: a small pill next to the focused field, in its own shadow root. */
export class Overlay {
  private host: HTMLElement;
  private badge: HTMLElement;
  private modeEl: HTMLElement;
  private pendingEl: HTMLElement;
  private msgEl: HTMLElement;
  private target: HTMLElement | null = null;
  private messageTimer = 0;
  private frame = 0;
  /** Typing and pasting can resize the field without a scroll or a key we handle. */
  private resizes = new ResizeObserver(() => this.schedulePosition());

  constructor(private doc: Document = document) {
    this.host = doc.createElement('vimotion-ui');
    const root = this.host.attachShadow({ mode: 'closed' });
    const style = doc.createElement('style');

    style.textContent = STYLE;
    this.badge = doc.createElement('div');
    this.badge.className = 'badge';
    this.modeEl = doc.createElement('span');
    this.pendingEl = doc.createElement('span');
    this.pendingEl.className = 'pending';
    this.msgEl = doc.createElement('span');
    this.msgEl.className = 'msg';
    this.badge.append(this.modeEl, this.pendingEl, this.msgEl);
    root.append(style, this.badge);

    const reposition = () => this.schedulePosition();

    doc.defaultView?.addEventListener('scroll', reposition, true);
    doc.defaultView?.addEventListener('resize', reposition);
  }

  attach(el: HTMLElement): void {
    this.target = el;
    this.resizes.disconnect();
    this.resizes.observe(el);
    // A modal <dialog> sits in the top layer; put the badge inside it to stay visible.
    const parent = el.closest('dialog[open]') ?? this.doc.documentElement;

    if (this.host.parentNode !== parent) {
      parent.appendChild(this.host);
    }
  }

  detach(): void {
    this.target = null;
    this.resizes.disconnect();
    this.badge.classList.remove('show');
  }

  update(mode: Mode, pending: string, visible: boolean): void {
    if (!this.target || !visible) {
      this.badge.classList.remove('show');

      return;
    }

    // This runs on every key: touch the DOM only for what changed.
    if (this.badge.dataset.mode !== mode) {
      this.badge.dataset.mode = mode;
      this.modeEl.textContent = LABELS[mode];
    }

    if (this.pendingEl.textContent !== pending) {
      this.pendingEl.textContent = pending;
    }

    this.badge.classList.add('show');
    this.position();
  }

  message(text: string): void {
    this.msgEl.textContent = text;
    clearTimeout(this.messageTimer);
    this.messageTimer = window.setTimeout(() => {
      this.msgEl.textContent = '';
    }, 2500);
  }

  private schedulePosition(): void {
    if (!this.target || this.frame) {
      return;
    }

    this.frame = requestAnimationFrame(() => {
      this.frame = 0;
      this.position();
    });
  }

  private position(): void {
    const el = this.target;

    if (!el) {
      return;
    }

    const r = visibleRect(el);
    const vh = this.doc.defaultView?.innerHeight ?? 0;
    const vw = this.doc.defaultView?.innerWidth ?? 0;
    const width = this.badge.offsetWidth || 60;

    if (el.isContentEditable) {
      // Rich text editors usually sit in a composer with toolbar/submit buttons
      // just below them, so pin the badge inside the field's top-right corner.
      const top = Math.min(Math.max(0, r.top + GAP), Math.max(0, vh - BADGE_HEIGHT));
      const left = Math.max(0, Math.min(r.right - width - GAP, vw - width));

      this.badge.style.top = `${Math.round(top)}px`;
      this.badge.style.left = `${Math.round(left)}px`;

      return;
    }

    let top = r.bottom + GAP;

    if (top + BADGE_HEIGHT > vh) {
      top = r.top - BADGE_HEIGHT - GAP;
    }

    if (top < 0) {
      top = Math.max(0, r.bottom - BADGE_HEIGHT - GAP);
    }

    const left = Math.max(0, Math.min(r.right - width, vw - width));

    this.badge.style.top = `${Math.round(top)}px`;
    this.badge.style.left = `${Math.round(left)}px`;
  }
}
