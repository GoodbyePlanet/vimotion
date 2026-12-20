import { parseKeys } from '../src/engine/keynotation';
import { type EngineOptions, type Mode, Vim } from '../src/engine/vim';

/** Build an engine from "text with | at the cursor". */
export function setup(state: string, opts: Partial<EngineOptions> = {}, mode: 'normal' | 'insert' = 'normal'): Vim {
  const cursor = state.indexOf('|');

  if (cursor < 0) {
    throw new Error(`no cursor in ${JSON.stringify(state)}`);
  }

  const vim = new Vim({
    multiline: true,
    tabWidth: 2,
    autoCloseBrackets: false,
    scrollLines: () => 3,
    ...opts,
  });

  vim.sync(state.slice(0, cursor) + state.slice(cursor + 1), cursor);
  vim.setMode(mode);

  return vim;
}

export function type(vim: Vim, notation: string): Vim {
  for (const k of parseKeys(notation)) {
    vim.feed(k);
  }

  return vim;
}

export function show(vim: Vim): string {
  return `${vim.text.slice(0, vim.cursor)}|${vim.text.slice(vim.cursor)}`;
}

/** Run keys from a state; returns "text|with cursor" and the mode. */
export function run(
  state: string,
  keys: string,
  opts: Partial<EngineOptions> = {},
): { out: string; mode: Mode; vim: Vim } {
  const vim = type(setup(state, opts), keys);

  return { out: show(vim), mode: vim.mode, vim };
}
