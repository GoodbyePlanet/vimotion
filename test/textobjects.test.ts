import { run } from './helpers';

const cases: [string, string, string][] = [
  ['f(a, |b)', 'di(', 'f(|)'],
  ['f(a, |b)', 'da(', '|f'],
  ['f(a, (|b))', 'di(', 'f(a, (|))'],
  ['f(a, (|b))', '2di(', 'f(|)'],
  ['f|(a)', 'di(', 'f(|)'],
  ['f(a|)', 'dib', 'f(|)'],
  ['x {a; |b}', 'di{', 'x {|}'],
  ['x {a; |b}', 'diB', 'x {|}'],
  ['x [1, |2]', 'di[', 'x [|]'],
  ['x <a |b>', 'di<', 'x <|>'],
  ['say "he|llo" now', 'di"', 'say "|" now'],
  ['say "he|llo" now', 'da"', 'say |now'],
  ["say 'he|llo'", "di'", "say '|'"],
  ['|say "hello"', 'di"', 'say "|"'],
  ['a "x" b "y|y"', 'di"', 'a "x" b "|"'],
  ['say "he|llo" now', 'ci"X<Esc>', 'say "|X" now'],
  ['fn {\n  a|b\n}', 'di{', 'fn {\n|}'],
  ['fn(|a)', 'ci(xy<Esc>', 'fn(x|y)'],
  ['one tw|o three four', 'd3aw', 'on|e'],
  ['|a\nb\n\nc', 'dap', '|c'],
  ['|a\nb\n\nc', 'dip', '|\nc'],
];

describe('text objects', () => {
  test.each(cases)('%j + %s', (initial, keys, expected) => {
    expect(run(initial, keys).out).toBe(expected);
  });

  test('no enclosing pair leaves text unchanged', () => {
    expect(run('a|bc', 'di(').out).toBe('a|bc');
  });
});
