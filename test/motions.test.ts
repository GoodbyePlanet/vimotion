import { run } from './helpers';

// [initial, keys, expected]
const cases: [string, string, string][] = [
  ['|hello world', 'l', 'h|ello world'],
  ['|hello world', '3l', 'hel|lo world'],
  ['hello worl|d', 'l', 'hello worl|d'],
  ['hel|lo', 'h', 'he|llo'],
  ['hel|lo', '9h', '|hello'],
  ['|foo bar baz', 'w', 'foo |bar baz'],
  ['|foo bar baz', '2w', 'foo bar |baz'],
  ['|foo.bar baz', 'w', 'foo|.bar baz'],
  ['|foo.bar baz', 'W', 'foo.bar |baz'],
  ['foo |bar\nbaz', 'w', 'foo bar\n|baz'],
  ['|foo\n\nbar', 'w', 'foo\n|\nbar'],
  ['foo bar |baz', 'b', 'foo |bar baz'],
  ['foo.bar |baz', 'B', '|foo.bar baz'],
  ['foo.bar |baz', 'b', 'foo.|bar baz'],
  ['|foo bar', 'e', 'fo|o bar'],
  ['fo|o bar', 'e', 'foo ba|r'],
  ['|a.b c', 'E', 'a.|b c'],
  ['foo ba|r', 'ge', 'fo|o bar'],
  ['  foo b|ar', '0', '|  foo bar'],
  ['  foo b|ar', '^', '  |foo bar'],
  ['  |foo bar', '$', '  foo ba|r'],
  ['a|bc\ndef', '2$', 'abc\nde|f'],
  ['a|bcdef', 'fe', 'abcd|ef'],
  ['a|bcdef', 'te', 'abc|def'],
  ['abcd|ef', 'Fb', 'a|bcdef'],
  ['abcd|ef', 'Tb', 'ab|cdef'],
  ['|a-b-c-d', 'f-;', 'a-b|-c-d'],
  ['|a-b-c-d', 'f-;,', 'a|-b-c-d'],
  ['|a-b-c-d', '2f-', 'a-b|-c-d'],
  ['|a-b-c', 't-;', 'a-|b-c'],
  ['|abc', 'fz', '|abc'],
  ['a|bc\ndef\nghi', 'j', 'abc\nd|ef\nghi'],
  ['a|bc\ndef\nghi', '2j', 'abc\ndef\ng|hi'],
  ['abc\nd|ef', 'k', 'a|bc\ndef'],
  ['abcd|ef\nx\nabcdef', 'jj', 'abcdef\nx\nabcd|ef'],
  ['abc\ndef\ng|hi', 'gg', '|abc\ndef\nghi'],
  ['a|bc\n  def\nghi', 'G', 'abc\n  def\n|ghi'],
  ['a|bc\n  def\nghi', '2G', 'abc\n  |def\nghi'],
  ['a|bc\n  def\nghi', '2gg', 'abc\n  |def\nghi'],
  ['|a\nb\n\nc', '}', 'a\nb\n|\nc'],
  ['a\nb\n\n|c', '{', 'a\nb\n|\nc'],
  ['|if (a(b)) x', '%', 'if (a(b)|) x'],
  ['if (a(b)|) x', '%', 'if |(a(b)) x'],
  ['a|bc\n  def', '+', 'abc\n  |def'],
];

describe('motions', () => {
  test.each(cases)('%j + %s', (initial, keys, expected) => {
    expect(run(initial, keys).out).toBe(expected);
  });

  test('j/k keep the desired column across short lines', () => {
    expect(run('abcd|ef\nx\nabcdef', 'j').out).toBe('abcdef\n|x\nabcdef');
  });

  test('$ then j sticks to the end of line', () => {
    expect(run('|ab\nabcdef', '$j').out).toBe('ab\nabcde|f');
  });

  test('<C-d> moves by scroll lines', () => {
    expect(run('|1\n2\n3\n4\n5', '<C-d>').out).toBe('1\n2\n3\n|4\n5');
    expect(run('1\n2\n3\n4\n|5', '<C-u>').out).toBe('1\n|2\n3\n4\n5');
  });
});
