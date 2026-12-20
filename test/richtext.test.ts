// @vitest-environment jsdom
import { TextModel } from '../src/content/richtext';

function model(html: string): TextModel {
  const root = document.createElement('div');

  root.setAttribute('contenteditable', 'true');
  root.innerHTML = html;
  document.body.replaceChildren(root);

  return new TextModel(root);
}

/** Every offset survives a round trip through the DOM. */
function roundTrips(m: TextModel): void {
  for (let pos = 0; pos <= m.text.length; pos++) {
    for (const bias of ['forward', 'backward'] as const) {
      const p = m.toDom(pos, bias);

      expect(m.fromDom(p.node, p.offset), `pos ${pos} ${bias} in ${JSON.stringify(m.text)}`).toBe(pos);
    }
  }
}

describe('TextModel text', () => {
  test.each([
    ['plain text', 'hello world', 'hello world'],
    ['paragraphs', '<p>one</p><p>two</p>', 'one\ntwo'],
    ['empty paragraph keeps its line', '<p>a</p><p><br></p><p>b</p>', 'a\n\nb'],
    ['leading empty paragraph', '<p><br></p><p>b</p>', '\nb'],
    ['trailing empty paragraph', '<p>a</p><p><br></p>', 'a\n'],
    ['only an empty paragraph', '<p><br></p>', ''],
    ['empty root', '', ''],
    ['br inside a paragraph', '<p>a<br>b</p>', 'a\nb'],
    ['trailing br is not a line', '<p>a<br></p><p>b</p>', 'a\nb'],
    ['two trailing brs make one empty line', '<p>a<br><br></p>', 'a\n'],
    ['inline formatting', '<p>he<b>ll</b><i>o</i> there</p>', 'hello there'],
    ['nested blocks do not double breaks', '<div><p>a</p></div><div><p>b</p></div>', 'a\nb'],
    ['list items', '<ul><li>one</li><li>two</li></ul><p>after</p>', 'one\ntwo\nafter'],
    ['Chrome default divs', 'first<div>second</div><div><br></div><div>fourth</div>', 'first\nsecond\n\nfourth'],
    ['nbsp becomes a space', 'a&nbsp;&nbsp;b', 'a  b'],
    ['source indentation is ignored', '\n  <p>a</p>\n  <p>b</p>\n', 'a\nb'],
    ['pre keeps newlines', '<pre>x\ny</pre>', 'x\ny'],
    ['non-editable island is one character', '<p>hi <span contenteditable="false">@bob</span> there</p>', 'hi \uFFFC there'],
    ['Slate-style empty line', '<div><span>a</span></div><div><span>\uFEFF<br></span></div>', 'a\n'],
    [
      'Lexical-style markup',
      '<p dir="ltr"><span data-lexical-text="true">Hello </span><strong data-lexical-text="true">bold</strong></p><p><br></p><p dir="ltr"><span data-lexical-text="true">end</span></p>',
      'Hello bold\n\nend',
    ],
  ])('%s', (_name, html, text) => {
    const m = model(html);

    expect(m.text).toBe(text);
    roundTrips(m);
  });
});

describe('TextModel positions', () => {
  test('characters map into their text node', () => {
    const m = model('<p>ab</p><p>cd</p>');
    const p = m.toDom(3);

    expect(p.node.textContent).toBe('cd');
    expect(p.offset).toBe(0);
  });

  test('end of a line maps to the end of its text, not the next line', () => {
    const m = model('<p>ab</p><p>cd</p>');
    const p = m.toDom(2, 'forward');

    expect(p.node.textContent).toBe('ab');
    expect(p.offset).toBe(2);
  });

  test('bias picks the side between two text nodes', () => {
    const m = model('<p>a<b>b</b></p>');

    expect(m.toDom(1, 'forward').node.textContent).toBe('b');
    expect(m.toDom(1, 'backward').node.textContent).toBe('a');
  });

  test('empty paragraph maps before its <br>', () => {
    const m = model('<p>a</p><p><br></p>');
    const p = m.toDom(2);

    expect((p.node as Element).tagName).toBe('P');
    expect(p.offset).toBe(0);
  });

  test('element positions between blocks read as the end of the line before', () => {
    const m = model('<p>ab</p><p>cd</p>');
    const root = document.body.firstElementChild as Element;

    expect(m.fromDom(root, 1)).toBe(2);
    expect(m.fromDom(root.firstChild as Node, 1)).toBe(2);
    expect(m.fromDom(root, 2)).toBe(5);
  });
});
