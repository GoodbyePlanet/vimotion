// Real editor libraries for the e2e run. Each exposes its own model's text on
// window.__editors, so tests check what the editor believes, not just its DOM.
import { registerHistory, createEmptyHistoryState } from '@lexical/history';
import { HeadingNode, QuoteNode, registerRichText } from '@lexical/rich-text';
import { mergeRegister } from '@lexical/utils';
import { $createParagraphNode, $createTextNode, $getRoot, createEditor, type ParagraphNode } from 'lexical';
import { baseKeymap, splitBlock } from 'prosemirror-commands';
import { history } from 'prosemirror-history';
import { keymap } from 'prosemirror-keymap';
import { DOMParser as PMParser } from 'prosemirror-model';
import { schema } from 'prosemirror-schema-basic';
import { EditorState } from 'prosemirror-state';
import { EditorView } from 'prosemirror-view';

const lexical = createEditor({
  namespace: 'vimotion-e2e',
  nodes: [HeadingNode, QuoteNode],
  onError: (e: Error) => {
    throw e;
  },
});

lexical.setRootElement(document.getElementById('lexical'));
mergeRegister(registerRichText(lexical), registerHistory(lexical, createEmptyHistoryState(), 300));

function lexicalSet(lines: string[]): void {
  lexical.update(
    () => {
      const root = $getRoot();

      root.clear();

      for (const line of lines) {
        const p = $createParagraphNode();

        if (line) {
          p.append($createTextNode(line));
        }

        root.append(p);
      }

      // Without a selection, Lexical blurs its root on the next commit.
      (root.getFirstChildOrThrow() as ParagraphNode).selectEnd();
    },
    { discrete: true },
  );
}

const pmHost = document.getElementById('prosemirror') as HTMLElement;
let pm: EditorView;

/** Make ProseMirror behave like a chat box: Enter sends, Shift+Enter starts a new line. */
const chat = { on: false, sent: 0, dropPastes: false };

function pmSet(lines: string[]): void {
  const src = document.createElement('div');

  for (const line of lines) {
    const p = document.createElement('p');

    p.textContent = line;
    src.append(p);
  }

  const state = EditorState.create({
    doc: PMParser.fromSchema(schema).parse(src),
    plugins: [history(), keymap(baseKeymap)],
  });

  if (pm) {
    pm.updateState(state);
  } else {
    pm = new EditorView(pmHost, {
      state,
      handleKeyDown: (view, e) => {
        if (!chat.on || e.key !== 'Enter') {
          return false;
        }

        if (e.shiftKey) {
          return splitBlock(view.state, view.dispatch);
        }

        chat.sent++;

        return true;
      },
      handlePaste: () => chat.dropPastes,
      handleDOMEvents: {
        // Many ProseMirror versions (1.39 for one) turn this into an Enter key; the installed one may not.
        beforeinput: (_view, e) => {
          if (chat.on && e.inputType === 'insertParagraph') {
            chat.sent++;
          }

          return false;
        },
      },
    });
  }
}

pmSet(['']);

declare global {
  interface Window {
    __chat: typeof chat;
    __editors: Record<string, { set(lines: string[]): void; text(): string; root(): HTMLElement }>;
  }
}

window.__chat = chat;
window.__editors = {
  lexical: {
    set: lexicalSet,
    // Lexical joins paragraphs with "\n\n"; we want one line per paragraph.
    text: () => lexical.read(() => $getRoot().getChildren().map((c) => c.getTextContent()).join('\n')),
    root: () => document.getElementById('lexical') as HTMLElement,
  },
  prosemirror: {
    set: pmSet,
    text: () => {
      const lines: string[] = [];

      pm.state.doc.forEach((block) => lines.push(block.textContent));

      return lines.join('\n');
    },
    root: () => pm.dom as HTMLElement,
  },
};
