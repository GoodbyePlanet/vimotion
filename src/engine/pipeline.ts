import { type Key, isPrintable, keysToDisplay } from './keynotation';
import { type MapAction, Mapper, type Mapping } from './mappings';
import type { Vim } from './vim';

/** What the browser should do with the key that was just pressed. */
export type KeyDecision = 'native' | 'consumed';

export interface PipelineHost {
  /** Load the field's current text and cursor into the engine. */
  sync(): void;
  setTimer(ms: number, fn: () => void): void;
  clearTimer(): void;
}

const MAX_DEPTH = 100;

/**
 * Connects typed keys, mappings and the engine.
 *
 * In Insert mode a printable key that might start a mapping (the first "j"
 * of "jj") is typed into the field right away, so typing never lags. If the
 * mapping then completes, those characters are taken back before the mapping
 * runs; if it does not, they simply stay.
 */
export class KeyPipeline {
  private mapper: Mapper;
  /** Parallel to mapper.pending: was that key already typed natively? */
  private heldInserted: boolean[] = [];

  constructor(
    private vim: Vim,
    private host: PipelineHost,
    mappings: Mapping[] = [],
    public timeoutMs = 300,
  ) {
    this.mapper = new Mapper(mappings);
  }

  setMappings(mappings: Mapping[]): void {
    this.mapper.setMappings(mappings);
    this.reset();
  }

  reset(): void {
    this.mapper.reset();
    this.heldInserted = [];
    this.host.clearTimer();
  }

  /** Held mapping keys plus the engine's partial command, for display. */
  pendingDisplay(): string {
    const held = this.mapper.pending.filter((_, i) => !this.heldInserted[i]);

    return keysToDisplay(held) + this.vim.pendingDisplay();
  }

  /**
   * Plain typing in Insert mode: the browser inserts this key itself, and no
   * mapping is held or starts with it. handleKey() would only sync the engine
   * and answer 'native', so a caller may skip it.
   */
  passesThrough(key: Key): boolean {
    return this.mapper.pending.length === 0 && this.typesNatively(key) && !this.mapper.startsMapping('i', key);
  }

  handleKey(key: Key): KeyDecision {
    this.host.clearTimer();
    this.host.sync();
    const seq = [...this.mapper.pending, key];
    const flags = [...this.heldInserted, false];
    const actions = this.mapper.feed(key, this.vim.mappingMode());

    return this.run(actions, seq, flags, true);
  }

  /** The mapping timeout fired: resolve held keys as they are. */
  handleTimeout(): void {
    this.host.sync();
    const seq = [...this.mapper.pending];
    const flags = [...this.heldInserted];

    this.run(this.mapper.timeout(), seq, flags, false);
  }

  private run(actions: MapAction[], seq: Key[], flags: boolean[], hasCurrent: boolean): KeyDecision {
    const last = hasCurrent ? seq.length - 1 : -1;
    let decision: KeyDecision = 'consumed';
    let i = 0;

    this.heldInserted = [];

    for (const action of actions) {
      if (action.type === 'pending') {
        // Everything from i on is held. Type the new key now if it is plain text.
        const held = flags.slice(i);

        if (hasCurrent && i <= last) {
          const native = this.typesNatively(seq[last]);

          held[held.length - 1] = native;

          if (native) {
            decision = 'native';
          }
        }

        this.heldInserted = held;
        this.host.setTimer(this.timeoutMs, () => this.handleTimeout());

        return decision;
      }

      if (action.type === 'literal') {
        if (!flags[i]) {
          if (i === last) {
            decision = this.runCurrent(action.key);
          } else {
            this.vim.feed(action.key);
          }
        }

        i++;
        continue;
      }

      // Mapped: take back any of its keys that were already typed, then run it.
      const n = action.lhs.length;
      const typed = seq.slice(i, i + n).filter((_, j) => flags[i + j]);

      if (typed.length > 0) {
        this.vim.removeBeforeCursor(typed.join(''));
      }

      this.runRhs(action.mapping, 0);
      i += n;
    }

    return decision;
  }

  /** Insert-mode keys the browser can type itself. */
  private typesNatively(key: Key): boolean {
    return this.vim.mode === 'insert' && isPrintable(key) && !this.vim.wantsInsertKey(key);
  }

  /** The key just pressed, unmapped: let the browser have it or feed the engine. */
  private runCurrent(key: Key): KeyDecision {
    if (this.vim.mode === 'insert' && !this.vim.wantsInsertKey(key)) {
      return 'native';
    }

    return this.vim.feed(key) ? 'consumed' : 'native';
  }

  private runRhs(mapping: Mapping, depth: number): void {
    if (mapping.noremap) {
      for (const k of mapping.rhs) {
        this.vim.feed(k);
      }

      return;
    }

    if (depth >= MAX_DEPTH) {
      return;
    }

    const sub = this.mapper.fork();

    const apply = (actions: MapAction[]) => {
      for (const a of actions) {
        if (a.type === 'literal') {
          this.vim.feed(a.key);
        } else if (a.type === 'mapped') {
          this.runRhs(a.mapping, depth + 1);
        }
      }
    };

    for (const k of mapping.rhs) {
      apply(sub.feed(k, this.vim.mappingMode()));
    }

    apply(sub.timeout());
  }
}
