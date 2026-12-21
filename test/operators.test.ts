import { run } from './helpers';

const cases: [string, string, string][] = [
  ['|foo bar baz', 'dw', '|bar baz'],
  ['|foo bar baz', '2dw', '|baz'],
  ['|foo bar baz', 'd2w', '|baz'],
  ['foo |bar\nbaz', 'dw', 'foo| \nbaz'],
  ['|foo bar', 'cwX<Esc>', '|X bar'],
  ['f|oo bar', 'cwX<Esc>', 'f|X bar'],
  ['|foo bar', 'ceX<Esc>', '|X bar'],
  ['foo b|ar baz', 'diw', 'foo | baz'],
  ['foo b|ar baz', 'daw', 'foo |baz'],
  ['foo b|ar baz', 'ciwX<Esc>', 'foo |X baz'],
  ['a\n|b\nc', 'dd', 'a\n|c'],
  ['a\nb\n|c', 'dd', 'a\n|b'],
  ['|a\nb\nc', '2dd', '|c'],
  ['|a\nb\nc', 'dj', '|c'],
  ['a\nb\n|c', 'dk', '|a'],
  ['  a|bc\nd', 'ccX<Esc>', '  |X\nd'],
  ['ab|cdef', 'd$', 'a|b'],
  ['ab|cdef', 'D', 'a|b'],
  ['ab|cdef', 'CX<Esc>', 'ab|X'],
  ['ab|cdef', 'd0', '|cdef'],
  ['a|bcdef', 'dfd', 'a|ef'],
  ['a|bcdef', 'dtd', 'a|def'],
  ['ab|cdef', 'x', 'ab|def'],
  ['ab|cdef', '3x', 'ab|f'],
  ['ab|cdef', 'X', 'a|cdef'],
  ['ab|c', 'sX<Esc>', 'ab|X'],
  ['|abc', '~', 'A|bc'],
  ['|abc', '3~', 'AB|C'],
  ['|abc def', 'gUiw', '|ABC def'],
  ['|ABC def', 'guw', '|abc def'],
  ['|abc', 'gUU', '|ABC'],
  ['|abc', 'g~~', '|ABC'],
  ['|abc', 'rx', '|xbc'],
  ['|abc', '2rx', 'x|xc'],
  ['|abc', '5rx', '|abc'],
  ['|a\n  b', 'J', 'a| b'],
  ['|a\nb\nc', '3J', 'a b| c'],
  ['|a\nb', '>>', '  |a\nb'],
  ['  |a\nb', '<<', '|a\nb'],
  ['|a\nb', '>j', '  |a\n  b'],
  ['|a\n\nb\n\nc', 'd}', '|\nb\n\nc'],
];

describe('operators', () => {
  test.each(cases)('%j + %s', (initial, keys, expected) => {
    expect(run(initial, keys).out).toBe(expected);
  });
});

describe('yank and put', () => {
  test('yw then P', () => expect(run('|foo bar', 'ywP').out).toBe('foo| foo bar'));
  test('yy then p puts the line below', () => expect(run('|a\nb', 'yyp').out).toBe('a\n|a\nb'));
  test('yy then P puts the line above', () => expect(run('a\n|b', 'yyP').out).toBe('a\n|b\nb'));
  test('2yy then p', () => expect(run('|a\nb\nc', '2yyGp').out).toBe('a\nb\nc\n|a\nb'));
  test('dd then p moves a line down', () => expect(run('|a\nb\nc', 'ddp').out).toBe('b\n|a\nc'));
  test('x then p swaps characters', () => expect(run('|ab', 'xp').out).toBe('b|a'));
  test('3p repeats', () => expect(run('|ab', 'yl3p').out).toBe('aaa|ab'));
  test('named registers', () => {
    expect(run('|foo bar', '"ayiww"byiw"aP').out).toBe('foo fo|obar');
  });
  test('black hole register leaves unnamed alone', () => {
    expect(run('|foo bar', 'yiww"_dwP').out).toBe('foofo|o ');
  });
  test('yank reports a highlight range', () => {
    const { vim } = run('foo |bar baz', 'yiw');

    expect(vim.takeEffects().yank).toEqual({ start: 4, end: 7 });
  });
  test('yank moves cursor to start of range', () => {
    expect(run('foo b|ar', 'yiw').out).toBe('foo |bar');
  });
  test('linewise put in a single-line input becomes charwise', () => {
    expect(run('|abc', 'yyp', { multiline: false }).out).toBe('aab|cbc');
  });
});

describe('dot repeat keeps the count of a counted change', () => {
  const repeats: [string, string, string][] = [
    ['|a b c d e f', '2cwX<Esc>w.', 'X X e f'],
    ['|a b c d e f', 'c2wX<Esc>w.', 'X X e f'],
    ['|1\n2\n3\n4\n5\n6', '2ccX<Esc>j.', 'X\nX\n5\n6'],
    ['|1\n2\n3\n4\n5\n6', '3SX<Esc>j.', 'X\nX'],
    ['|abcdef', '2sX<Esc>l.', 'XXef'],
  ];

  test.each(repeats)('%j + %s', (initial, keys, expected) => {
    expect(run(initial, keys).vim.text).toBe(expected);
  });
});
