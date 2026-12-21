import { run, setup, show, type } from './helpers';

describe('insert mode', () => {
  test('i inserts before cursor, Esc steps back', () => {
    const r = run('a|bc', 'iXY<Esc>');

    expect(r.out).toBe('aX|Ybc');
    expect(r.mode).toBe('normal');
  });
  test('a appends after cursor', () => expect(run('a|bc', 'aX<Esc>').out).toBe('ab|Xc'));
  test('A appends at line end', () => expect(run('a|bc\nd', 'AX<Esc>').out).toBe('abc|X\nd'));
  test('I inserts at first non-blank', () => expect(run('  a|bc', 'IX<Esc>').out).toBe('  |Xabc'));
  test('o opens a line below with indent', () => expect(run('  a|b\nc', 'ox<Esc>').out).toBe('  ab\n  |x\nc'));
  test('O opens a line above', () => expect(run('a\n|b', 'Ox<Esc>').out).toBe('a\n|x\nb'));
  test('3ix repeats insert', () => expect(run('|b', '3ix<Esc>').out).toBe('xx|xb'));
  test('<CR> keeps indent', () => expect(run('  a|b', 'i<CR><Esc>').out).toBe('  a\n | b'));
  test('<C-w> deletes a word', () => expect(run('foo bar|', 'a<C-w><Esc>').out).toBe('foo| '));
});

describe('auto-close brackets', () => {
  const opts = { autoCloseBrackets: true };

  test('( inserts a pair', () => {
    const vim = type(setup('|', opts), 'i(');

    expect(show(vim)).toBe('(|)');
  });
  test('typing the closer skips over it', () => {
    const vim = type(setup('|', opts), 'i(a)');

    expect(show(vim)).toBe('(a)|');
  });
  test('backspace between a pair deletes both', () => {
    const vim = type(setup('|', opts), 'i(<BS>');

    expect(show(vim)).toBe('|');
  });
  test('quotes do not pair inside words', () => {
    const vim = type(setup('don|', opts), "a'");

    expect(show(vim)).toBe("don'|");
  });
  test('quotes pair after a space', () => {
    const vim = type(setup('x |', opts), 'a"');

    expect(show(vim)).toBe('x "|"');
  });
});

describe('visual mode', () => {
  test('v + motion + d', () => expect(run('|abcdef', 'vlld').out).toBe('|def'));
  test('v selects backwards', () => expect(run('abc|def', 'vhhd').out).toBe('a|ef'));
  test('V + d deletes lines', () => expect(run('a\n|b\nc', 'Vjd').out).toBe('|a'));
  test('V + y + P', () => expect(run('|a\nb', 'VyjP').out).toBe('a\n|a\nb'));
  test('viw + c', () => expect(run('foo b|ar baz', 'viwcX<Esc>').out).toBe('foo |X baz'));
  test('o swaps ends', () => expect(run('ab|cdef', 'vlohd').out).toBe('a|ef'));
  test('U uppercases', () => expect(run('|abc', 'vlU').out).toBe('|ABc'));
  test('> indents lines', () => expect(run('|a\nb', 'Vj>').out).toBe('  |a\n  b'));
  test('r replaces each char', () => expect(run('|abc', 'vlrx').out).toBe('|xxc'));
  test('p replaces the selection', () => expect(run('|foo bar', 'yiwwviwp').out).toBe('foo fo|o'));
  test('Esc leaves visual', () => {
    const r = run('|abc', 'vl<Esc>');

    expect(r.mode).toBe('normal');
    expect(r.out).toBe('a|bc');
  });
  test('selection range', () => {
    const vim = run('a|bcd', 'vl').vim;

    expect(vim.visualRange()).toEqual({ start: 1, end: 3, linewise: false });
  });
});

describe('search', () => {
  test('/ finds forward', () => expect(run('|foo bar foo', '/foo<CR>').out).toBe('foo bar |foo'));
  test('n wraps around', () => expect(run('|foo bar foo', '/foo<CR>n').out).toBe('|foo bar foo'));
  test('N goes back', () => expect(run('|a x a x a', '/x<CR>nN').out).toBe('a |x a x a'));
  test('? searches backward', () => expect(run('foo bar fo|o', '?bar<CR>').out).toBe('foo |bar foo'));
  test('smartcase: lowercase matches any case', () => expect(run('|a Foo', '/foo<CR>').out).toBe('a |Foo'));
  test('smartcase: uppercase is exact', () => expect(run('|a foo Foo', '/Foo<CR>').out).toBe('a foo |Foo'));
  test('* searches whole word under cursor', () => {
    expect(run('|foo foobar foo', '*').out).toBe('foo foobar |foo');
  });
  test('# searches backward', () => expect(run('foo bar |foo', '#').out).toBe('|foo bar foo'));
  test('d/ deletes up to the match', () => expect(run('|abc def', 'd/de<CR>').out).toBe('|def'));
  test('not found reports a message', () => {
    const { vim, out } = run('|abc', '/zz<CR>');

    expect(out).toBe('|abc');
    expect(vim.takeEffects().message).toBe('Pattern not found: zz');
  });
  test('Esc cancels the search line', () => {
    const r = run('|abc', '/b<Esc>');

    expect(r.mode).toBe('normal');
    expect(r.out).toBe('|abc');
  });
  test('pending display shows the search line', () => {
    const vim = type(setup('|abc'), '/ab');

    expect(vim.pendingDisplay()).toBe('/ab');
  });
});

describe('undo and redo', () => {
  test('u undoes a delete', () => expect(run('|foo bar', 'dwu').out).toBe('|foo bar'));
  test('<C-r> redoes', () => expect(run('|foo bar', 'dwu<C-r>').out).toBe('|bar'));
  test('an insert session is one undo step', () => {
    expect(run('|x', 'iabc<Esc>u').out).toBe('|x');
  });
  test('cw + insert is one undo step', () => expect(run('|foo bar', 'cwxyz<Esc>u').out).toBe('|foo bar'));
  test('2u undoes twice', () => expect(run('|abc', 'xx2u').out).toBe('|abc'));
});

describe('dot repeat', () => {
  test('repeats x', () => expect(run('|abcd', 'x.').out).toBe('|cd'));
  test('repeats dw with count', () => expect(run('|a b c d e', '2dw.').out).toBe('|e'));
  test('count overrides', () => expect(run('|a b c d e', 'dw3.').out).toBe('|e'));
  test('repeats ciw with inserted text', () => {
    expect(run('|foo bar', 'ciwX<Esc>w.').out).toBe('X |X');
  });
  test('repeats A', () => expect(run('|a\nb', 'A;<Esc>j.').out).toBe('a;\nb|;'));
  test('repeats dd', () => expect(run('|a\nb\nc', 'dd.').out).toBe('|c'));
});

describe('browser paste', () => {
  test('normal mode puts after the cursor', () => {
    const vim = setup('a|bc');

    vim.pasteText('XY');
    expect(show(vim)).toBe('abX|Yc');
  });
  test('visual mode replaces the selection', () => {
    const vim = type(setup('|abcd'), 'vl');

    vim.pasteText('X');
    expect(show(vim)).toBe('|Xcd');
    expect(vim.mode).toBe('normal');
  });
  test('single-line fields flatten newlines', () => {
    const vim = setup('|a', { multiline: false });

    vim.pasteText('x\ny');
    expect(vim.text).toBe('ax y');
  });
  test('paste is one undo step', () => {
    const vim = setup('|a');

    vim.pasteText('bc');
    vim.feed('u');
    expect(show(vim)).toBe('|a');
  });
});

describe('escape passthrough', () => {
  test('Esc with nothing pending is not handled', () => {
    const vim = setup('|abc');

    expect(vim.feed('<Esc>')).toBe(false);
  });
  test('Esc cancels a pending operator', () => {
    const vim = setup('|abc');

    vim.feed('d');
    expect(vim.feed('<Esc>')).toBe(true);
    expect(vim.pendingDisplay()).toBe('');
  });
  test('Enter passes through in normal mode', () => {
    expect(setup('|abc').feed('<CR>')).toBe(false);
  });
  test('stray letters are swallowed', () => {
    expect(setup('|abc').feed('Q')).toBe(true);
  });
});

describe('leaving a / search without <CR>', () => {
  test('a paste goes into the search pattern', () => {
    const vim = type(setup('|one two three'), '/tw');

    vim.pasteText('o t');

    expect(vim.mode).toBe('cmdline');
    expect(vim.text).toBe('one two three');
    expect(vim.pendingDisplay()).toBe('/two t');
  });

  test('a mouse selection cancels the search', () => {
    const vim = type(setup('|one two three'), '/tw');

    vim.setVisual(0, 2);

    expect(vim.mode).toBe('visual');
    expect(vim.pendingDisplay()).toBe('');
  });
});
