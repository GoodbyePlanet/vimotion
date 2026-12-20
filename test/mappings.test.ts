import { keyFromEvent, parseKeys } from '../src/engine/keynotation';
import { formatMapping, Mapper, parseMappings } from '../src/engine/mappings';
import { type KeyDecision, KeyPipeline } from '../src/engine/pipeline';
import { Vim } from '../src/engine/vim';

describe('key notation', () => {
  test.each([
    ['jj', ['j', 'j']],
    ['<Esc>', ['<Esc>']],
    ['<esc>', ['<Esc>']],
    ['<C-D>', ['<C-d>']],
    ['<c-[>', ['<C-[>']],
    ['<Space>w', [' ', 'w']],
    ['<lt>', ['<']],
    ['a<b', ['a', '<', 'b']],
    ['<CR>', ['<CR>']],
    ['<Enter>', ['<CR>']],
    ['<S-a>', ['A']],
    ['<C-->', ['<C-->']],
  ])('%s', (notation, keys) => {
    expect(parseKeys(notation)).toEqual(keys);
  });

  const ev = (key: string, mods: Partial<{ ctrlKey: boolean; altKey: boolean; metaKey: boolean; shiftKey: boolean }> = {}) => ({
    key,
    ctrlKey: false,
    altKey: false,
    metaKey: false,
    shiftKey: false,
    ...mods,
  });

  test('events', () => {
    expect(keyFromEvent(ev('j'))).toBe('j');
    expect(keyFromEvent(ev('J', { shiftKey: true }))).toBe('J');
    expect(keyFromEvent(ev('Escape'))).toBe('<Esc>');
    expect(keyFromEvent(ev('d', { ctrlKey: true }))).toBe('<C-d>');
    expect(keyFromEvent(ev('[', { ctrlKey: true }))).toBe('<C-[>');
    expect(keyFromEvent(ev('c', { metaKey: true }))).toBeNull();
    expect(keyFromEvent(ev('Shift', { shiftKey: true }))).toBeNull();
    expect(keyFromEvent(ev('Tab', { shiftKey: true }))).toBe('<S-Tab>');
    expect(keyFromEvent(ev(' '))).toBe(' ');
  });
});

describe('parseMappings', () => {
  test('parses common forms', () => {
    const { mappings, errors } = parseMappings(
      ['" comment', 'inoremap jj <Esc>', 'nnoremap H ^', 'nmap <silent> Y y$', 'noremap L $', 'ino jk <Esc>', ''].join('\n'),
    );

    expect(errors).toEqual([]);
    expect(mappings.map(formatMapping)).toEqual([
      'inoremap jj <Esc>',
      'nnoremap H ^',
      'nmap Y y$',
      'noremap L $',
      'inoremap jk <Esc>',
    ]);
  });
  test('reports errors with line numbers', () => {
    const { errors } = parseMappings('inoremap jj\nfoo a b\n');

    expect(errors.map((e) => e.line)).toEqual([1, 2]);
  });
});

describe('Mapper', () => {
  const m = new Mapper(parseMappings('inoremap jj <Esc>\nnmap gh 0\nnmap g 0').mappings);

  test('holds a prefix', () => {
    expect(m.feed('j', 'i')).toEqual([{ type: 'pending', keys: ['j'] }]);
    const out = m.feed('j', 'i');

    expect(out).toHaveLength(1);
    expect(out[0].type).toBe('mapped');
  });
  test('breaks into literal keys', () => {
    m.feed('j', 'i');
    expect(m.feed('x', 'i')).toEqual([
      { type: 'literal', key: 'j' },
      { type: 'literal', key: 'x' },
    ]);
  });
  test('timeout resolves the shorter mapping', () => {
    m.feed('g', 'n');
    const out = m.timeout();

    expect(out[0].type).toBe('mapped');
  });
  test('unmapped modes pass straight through', () => {
    expect(m.feed('j', 'n')).toEqual([{ type: 'literal', key: 'j' }]);
  });
});

/** A fake browser field: native keys type into it; the engine syncs from it. */
function harness(source: string, initial = '|', mode: 'normal' | 'insert' = 'insert') {
  const cursor = initial.indexOf('|');
  const field = { text: initial.replace('|', ''), cursor };
  const vim = new Vim({ multiline: true, tabWidth: 2, autoCloseBrackets: false, scrollLines: () => 3 });

  vim.sync(field.text, field.cursor);
  vim.setMode(mode);
  let timer: (() => void) | null = null;
  const pipe = new KeyPipeline(
    vim,
    {
      sync: () => vim.sync(field.text, field.cursor),
      setTimer: (_ms, fn) => {
        timer = fn;
      },
      clearTimer: () => {
        timer = null;
      },
    },
    parseMappings(source).mappings,
  );

  const render = () => {
    field.text = vim.text;
    field.cursor = vim.cursor;
  };

  const press = (keys: string): KeyDecision[] =>
    parseKeys(keys).map((k) => {
      const d = pipe.handleKey(k);

      render();

      if (d === 'native' && [...k].length === 1) {
        field.text = field.text.slice(0, field.cursor) + k + field.text.slice(field.cursor);
        field.cursor += 1;
      }

      return d;
    });

  const fireTimeout = () => {
    const t = timer;

    timer = null;
    t?.();
    render();
  };

  const show = () => `${field.text.slice(0, field.cursor)}|${field.text.slice(field.cursor)}`;

  return { vim, pipe, press, fireTimeout, show, hasTimer: () => timer !== null };
}

describe('KeyPipeline: inoremap jj <Esc>', () => {
  test('jj leaves insert mode without leaving a j behind', () => {
    const h = harness('inoremap jj <Esc>');

    h.press('abjj');
    expect(h.vim.mode).toBe('normal');
    expect(h.show()).toBe('a|b');
  });

  test('the first j appears immediately', () => {
    const h = harness('inoremap jj <Esc>');

    expect(h.press('j')).toEqual(['native']);
    expect(h.show()).toBe('j|');
    expect(h.hasTimer()).toBe(true);
  });

  test('a single j stays after the timeout', () => {
    const h = harness('inoremap jj <Esc>');

    h.press('aj');
    h.fireTimeout();
    expect(h.vim.mode).toBe('insert');
    expect(h.show()).toBe('aj|');
    h.press('j');
    expect(h.show()).toBe('ajj|');
  });

  test('j followed by another key types both', () => {
    const h = harness('inoremap jj <Esc>');

    h.press('jk');
    expect(h.vim.mode).toBe('insert');
    expect(h.show()).toBe('jk|');
  });

  test('undo after jj does not bring back a j', () => {
    const h = harness('inoremap jj <Esc>', '|', 'insert');

    h.press('hijj');
    h.press('u');
    expect(h.show()).toBe('|');
  });

  test('jj in normal mode is just two j motions', () => {
    const h = harness('inoremap jj <Esc>', '|a\nb\nc', 'normal');

    h.press('jj');
    expect(h.show()).toBe('a\nb\n|c');
  });

  test('normal-mode mapping with recursion', () => {
    const h = harness('nnoremap H ^\nnmap Q H', '  ab|c', 'normal');

    h.press('Q');
    expect(h.show()).toBe('  |abc');
  });

  test('noremap rhs is not remapped', () => {
    const h = harness('nnoremap j k\nnnoremap k j', 'a\n|b\nc', 'normal');

    h.press('j');
    expect(h.show()).toBe('|a\nb\nc');
  });

  test('operator-pending mapping', () => {
    const h = harness('onoremap L $', '|abc def', 'normal');

    h.press('dL');
    expect(h.show()).toBe('|');
  });

  test('map applies in normal, visual and operator-pending', () => {
    const h = harness('noremap L $', '|abc def', 'normal');

    h.press('vLd');
    expect(h.show()).toBe('|');
  });

  test('pending display shows held normal-mode keys', () => {
    const h = harness('nnoremap gh 0', '|abc', 'normal');

    h.press('g');
    expect(h.pipe.pendingDisplay()).toBe('g');
  });

  test('keys after f are never mapped', () => {
    const h = harness('nnoremap x dd', '|abxc', 'normal');

    h.press('fx');
    expect(h.show()).toBe('ab|xc');
  });

  test('recursive mapping loops stop', () => {
    const h = harness('nmap a b\nnmap b a', '|abc', 'normal');

    expect(() => h.press('a')).not.toThrow();
  });
});
