// End-to-end check in real Chromium with the built extension loaded.
// Usage: npm run build && node test/e2e/run.mjs
import { existsSync } from 'node:fs';
import { mkdtemp, readdir, readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { homedir, tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import * as esbuild from 'esbuild';
import { chromium } from 'playwright-core';

const extPath = resolve('dist/chrome');

async function findChromium() {
  if (process.env.CHROMIUM_PATH) {
    return process.env.CHROMIUM_PATH;
  }

  const cache = join(homedir(), 'Library/Caches/ms-playwright');
  const dirs = (await readdir(cache)).filter((d) => /^chromium-\d+$/.test(d)).sort().reverse();

  for (const d of dirs) {
    const app = join(cache, d, 'chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing');

    if (existsSync(app)) {
      return app;
    }
  }

  throw new Error('No Playwright Chromium found; set CHROMIUM_PATH');
}

// Real editor libraries (Lexical, ProseMirror), bundled for the editors page.
const editorsJs = (
  await esbuild.build({ entryPoints: ['test/fixtures/editors.ts'], bundle: true, write: false, format: 'iife', logLevel: 'error' })
).outputFiles[0].text;

const server = createServer(async (req, res) => {
  if (req.url === '/editors.js') {
    res.setHeader('content-type', 'text/javascript');

    return res.end(editorsJs);
  }

  res.setHeader('content-type', 'text/html');
  res.end(await readFile(req.url === '/editors.html' ? 'test/fixtures/editors.html' : 'test/fixtures/playground.html'));
}).listen(0);
const url = `http://localhost:${server.address().port}/`;

const userDataDir = await mkdtemp(join(tmpdir(), 'vimotion-e2e-'));
const context = await chromium.launchPersistentContext(userDataDir, {
  executablePath: await findChromium(),
  headless: true,
  args: [`--disable-extensions-except=${extPath}`, `--load-extension=${extPath}`],
  permissions: ['clipboard-read', 'clipboard-write'],
});

let failures = 0;

async function check(name, fn) {
  try {
    await fn();
    console.log(`  ok   ${name}`);
  } catch (e) {
    failures++;
    console.log(`  FAIL ${name}\n       ${e.message}`);
  }
}

function eq(actual, expected, what = 'value') {
  if (actual !== expected) {
    throw new Error(`${what}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
  }
}

const page = await context.newPage();

await page.goto(url);
await page.waitForTimeout(500); // let the content script load settings

// Clipboard sync is off until the user grants the optional clipboard permissions.
// A headless run cannot click that prompt, so record the grant directly; the page
// itself has clipboard access from the context's permissions above.
{
  const [worker] = context.serviceWorkers().length ? context.serviceWorkers() : [await context.waitForEvent('serviceworker')];

  await worker.evaluate(() =>
    Promise.all([chrome.storage.sync.set({ clipboardSync: true }), chrome.storage.local.set({ clipboardGranted: true })]),
  );
  await page.waitForTimeout(200);
}

const sel = (id) => page.evaluate((id) => {
  const el = document.getElementById(id);

  return { value: el.value, start: el.selectionStart, end: el.selectionEnd, cursor: el.dataset.vimotionCursor ?? null };
}, id);

const keys = async (seq, delay = 0) => {
  for (const k of seq) {
    await page.keyboard.press(k);

    if (delay) {
      await page.waitForTimeout(delay);
    }
  }
};

const typeText = (s) => page.keyboard.type(s);

/** Give #text a new value and focus it again, so Vimotion starts afresh on it. */
const resetText = async (value) => {
  await page.fill('#text', value);
  await page.focus('#area');
  await page.focus('#text');
};

await check('jj leaves insert mode without leaving j behind', async () => {
  await page.fill('#text', '');
  await page.focus('#text');
  await typeText('abc');
  await keys(['j', 'j']);
  const s = await sel('text');

  eq(s.value, 'abc');
  eq(s.cursor, 'block', 'block cursor');
  eq([s.start, s.end].join(','), '2,3', 'selection');
});

await check('a single j is kept after the timeout', async () => {
  await keys(['A']);
  await typeText('j');
  await page.waitForTimeout(450);
  await typeText('x');
  eq((await sel('text')).value, 'abcjx');
  await keys(['Escape']);
});

await check('normal-mode keys do not reach page shortcuts', async () => {
  const before = await page.textContent('#shortcuts');

  await keys(['0', 'j', 'k', 'l']);
  eq(await page.textContent('#shortcuts'), before, 'shortcut count');
});

await check('dw, u, Ctrl-r', async () => {
  await resetText('hello world foo');
  await keys(['Escape', '0', 'd', 'w']);
  eq((await sel('text')).value, 'world foo');
  await keys(['u']);
  eq((await sel('text')).value, 'hello world foo');
  await keys(['Control+r']);
  eq((await sel('text')).value, 'world foo');
});

await check('i in normal mode inserts before the cursor character', async () => {
  await resetText('hello');
  await keys(['Escape', '0', 'l', 'i']);
  await typeText('ZZ');
  eq((await sel('text')).value, 'hZZello');
  await keys(['Escape']);
});

await check('ciw then dot repeat', async () => {
  await resetText('one two three');
  await keys(['Escape', '0', 'c', 'i', 'w']);
  await typeText('X');
  await keys(['Escape', 'w', '.']);
  eq((await sel('text')).value, 'X X three');
});

await check('textarea: text objects, visual line, paste', async () => {
  await page.focus('#area');
  await keys(['Escape', 'g', 'g', 'j', 'f', 'l', 'd', 'i', '(']);
  eq((await sel('area')).value, 'first line\n  second () here\nthird "quoted" line');
  await keys(['j', 'd', 'i', '"']);
  eq((await sel('area')).value, 'first line\n  second () here\nthird "" line');
  await keys(['g', 'g', 'V', 'y', 'G', 'p']);
  eq((await sel('area')).value, 'first line\n  second () here\nthird "" line\nfirst line');
});

await check('search with / and n', async () => {
  await page.evaluate(() => {
    document.getElementById('area').value = 'aa bb aa bb aa';
  });
  await page.focus('#text');
  await page.focus('#area');
  await keys(['Escape', '0', '/', 'b', 'b', 'Enter']);
  eq((await sel('area')).start, 3, 'first match');
  await keys(['n']);
  eq((await sel('area')).start, 9, 'second match');
  await keys(['N']);
  eq((await sel('area')).start, 3, 'back');
});

await check('visual mode shows the selection', async () => {
  await keys(['0', 'v', 'e']);
  const s = await sel('area');

  eq([s.start, s.end].join(','), '0,2', 'selection');
  await keys(['Escape']);
});

await check('controlled field keeps its state in sync', async () => {
  await page.focus('#controlled');
  await keys(['End']);
  await typeText(' more');
  await keys(['j', 'j', '0', 'd', 'w']);
  const state = await page.evaluate(() => window.__state.value);

  eq(state, 'text more', 'state');
  eq((await sel('controlled')).value, 'text more');
});

await check('email input works', async () => {
  await page.focus('#email');
  await keys(['Escape', '0', 'd', 't', '@']);
  eq((await sel('email')).value, '@example.com');
  await page.focus('#text');
  eq(await page.evaluate(() => document.getElementById('email').type), 'email', 'type restored');
});

await check('password and search inputs work', async () => {
  await page.focus('#password');
  await keys(['Escape', '0', 'd', 'w']);
  eq((await sel('password')).value, 'value');
  await page.focus('#search');
  await keys(['Escape', '$', 'x']);
  eq((await sel('search')).value, 'search ter');
});

await check('yank goes to the system clipboard', async () => {
  await resetText('copy me');
  await keys(['Escape', '0', 'y', 'i', 'w']);
  await page.waitForTimeout(100);
  eq(await page.evaluate(() => navigator.clipboard.readText()), 'copy', 'clipboard');
});

await check('Cmd/Ctrl+V in normal mode pastes after the cursor', async () => {
  await resetText('ab');
  await page.evaluate(() => navigator.clipboard.writeText('XY'));
  await keys(['Escape', '0', 'ControlOrMeta+v']);
  eq((await sel('text')).value, 'aXYb');
});

await check('keys sent by page scripts are ignored, so a page cannot paste the clipboard', async () => {
  await page.evaluate(() => navigator.clipboard.writeText('clipboard text'));
  await resetText('ab');
  await page.waitForTimeout(100); // Vimotion reads the clipboard when a field gets focus
  await page.evaluate(() => {
    const el = document.getElementById('text');

    for (const key of ['Escape', 'p']) {
      el.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
    }
  });
  eq((await sel('text')).value, 'ab');
});

await check('shadow DOM input works', async () => {
  await page.locator('#shadow-host input').focus();
  await keys(['Escape', '0', 'd', 'w']);
  const v = await page.evaluate(() => document.getElementById('shadow-host').shadowRoot.querySelector('input').value);

  eq(v, 'text');
});

await check('iframe textarea works', async () => {
  const frame = page.frameLocator('#frame');

  await frame.locator('#inner').focus();
  await keys(['Escape', '0', 'd', 'w']);
  eq(await frame.locator('#inner').inputValue(), 'iframe');
});

await check('Enter in normal mode reaches the page', async () => {
  await page.evaluate(() => {
    window.__enter = 0;
    document.getElementById('text').addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        window.__enter++;
      }
    });
  });
  await page.focus('#text');
  await keys(['Escape', 'Enter']);
  eq(await page.evaluate(() => window.__enter), 1, 'enter events');
});

await check('settings changes apply live (custom mapping jk)', async () => {
  const [worker] = context.serviceWorkers().length ? context.serviceWorkers() : [await context.waitForEvent('serviceworker')];

  await worker.evaluate(() => chrome.storage.sync.set({ mappings: 'inoremap jk <Esc>\n' }));
  await page.waitForTimeout(200);
  await resetText('');
  await typeText('hijk');
  const s = await sel('text');

  eq(s.value, 'hi');
  eq(s.cursor, 'block', 'normal mode');
  await worker.evaluate(() => chrome.storage.sync.clear());
});

await check('site exclusion turns it off', async () => {
  const [worker] = context.serviceWorkers();

  await worker.evaluate(() => chrome.storage.sync.set({ excludedSites: 'localhost' }));
  await page.waitForTimeout(200);
  await page.fill('#text', '');
  await page.focus('#text');
  await typeText('jj');
  eq((await sel('text')).value, 'jj');
  await worker.evaluate(() => chrome.storage.sync.clear());
});

// ------------------------------------------------------- contenteditable

/** Lines of #rich, one per block. */
const richLines = () => page.evaluate(() => {
  const el = document.getElementById('rich');

  return [...el.children].map((c) => c.textContent.replace(/\u00a0/g, ' ')).join('\n');
});
const richState = () => page.evaluate(() => {
  const s = getSelection();

  return { selected: s.toString(), cursor: document.documentElement.dataset.vimotionRichCursor ?? null };
});

/** Reset #rich to paragraphs and focus it with the caret at the end of the first one. */
const richReset = async (lines, mode = 'normal') => {
  await page.focus('#text');
  await page.evaluate((lines) => {
    const el = document.getElementById('rich');

    el.replaceChildren(...lines.map((l) => {
      const p = document.createElement('p');

      if (l) {
        p.textContent = l;
      } else {
        p.append(document.createElement('br'));
      }

      return p;
    }));
  }, lines);
  await page.focus('#rich');
  await page.evaluate(() => {
    const t = document.getElementById('rich').firstChild.firstChild;

    getSelection().collapse(t, t.textContent.length);
  });

  if (mode === 'normal') {
    await keys(['Escape']);
  }
};

await check('rich: jj leaves insert mode without leaving j behind', async () => {
  await richReset(['hello'], 'insert');
  await typeText('abc');
  await keys(['j', 'j']);
  eq(await richLines(), 'helloabc');
  const s = await richState();

  eq(s.cursor, 'block', 'block cursor');
  eq(s.selected, 'c', 'cursor on last char');
});

await check('rich: motions and x, dw, D, u', async () => {
  await richReset(['hello world foo', 'second line']);
  await keys(['0', 'w', 'x']);
  eq(await richLines(), 'hello orld foo\nsecond line');
  await keys(['u', '0', 'd', 'w']);
  eq(await richLines(), 'world foo\nsecond line');
  await keys(['w', 'D']);
  eq(await richLines(), 'world \nsecond line');
  await keys(['u', 'u']);
  eq(await richLines(), 'hello world foo\nsecond line');
});

await check('rich: cw, ciw, C and dot repeat', async () => {
  await richReset(['one two three']);
  await keys(['0', 'c', 'w']);
  await typeText('X');
  await keys(['Escape', 'w', '.']);
  eq(await richLines(), 'X X three');
  await keys(['w', 'c', 'i', 'w']);
  await typeText('Y');
  await keys(['Escape', '0', 'C']);
  await typeText('done');
  await keys(['Escape']);
  eq(await richLines(), 'done');
});

await check('rich: dd, yy p, o, O, J', async () => {
  await richReset(['one', 'two', 'three']);
  await keys(['j', 'd', 'd']);
  eq(await richLines(), 'one\nthree');
  await keys(['g', 'g', 'y', 'y', 'p']);
  eq(await richLines(), 'one\none\nthree');
  await keys(['o']);
  await typeText('new');
  await keys(['Escape', 'g', 'g', 'O']);
  await typeText('top');
  await keys(['Escape']);
  eq(await richLines(), 'top\none\none\nnew\nthree');
  await keys(['J']);
  eq(await richLines(), 'top one\none\nnew\nthree');
  await keys(['u', 'u', 'u', 'u', 'u']);
  eq(await richLines(), 'one\ntwo\nthree');
});

await check('rich: empty lines', async () => {
  await richReset(['a', '', 'b']);
  await keys(['g', 'g', 'j', 'i']);
  await typeText('mid');
  await keys(['Escape']);
  eq(await richLines(), 'a\nmid\nb');
  await keys(['d', 'd', 'k', 'o', 'Escape']);
  eq(await richLines(), 'a\n\nb');
});

await check('rich: visual and visual line', async () => {
  await richReset(['hello world', 'next']);
  await keys(['0', 'v', 'e']);
  eq((await richState()).selected, 'hello', 'visual selection');
  await keys(['d']);
  eq(await richLines(), ' world\nnext');
  await keys(['V', 'j', 'y']);
  await keys(['G', 'p']);
  eq(await richLines(), ' world\nnext\n world\nnext');
});

await check('rich: search with / and n', async () => {
  await richReset(['aa bb aa bb']);
  await keys(['0', '/', 'b', 'b', 'Enter', 'n', 'x']);
  eq(await richLines(), 'aa bb aa b');
});

await check('rich: keys typed into formatted text stay formatted', async () => {
  await richReset(['x']);
  await page.evaluate(() => {
    document.getElementById('rich').firstChild.innerHTML = 'plain <b>bold</b> end';
  });
  await keys(['0', 'f', 'o', 'i']);
  await typeText('ZZ');
  await keys(['Escape']);
  eq(await page.evaluate(() => document.querySelector('#rich b').textContent), 'bZZold', 'bold text');
});

await check('rich text setting off leaves contenteditable alone', async () => {
  const [worker] = context.serviceWorkers();

  await worker.evaluate(() => chrome.storage.sync.set({ richText: false }));
  await page.waitForTimeout(200);
  await richReset(['x'], 'insert');
  await typeText('jj');
  eq(await richLines(), 'xjj');
  await worker.evaluate(() => chrome.storage.sync.clear());
  await page.waitForTimeout(200);
});

// ------------------------------------------------- editor libraries

const editorPage = await context.newPage();

await editorPage.goto(`${url}editors.html`);
await editorPage.waitForTimeout(500);

const editors = {};

for (const name of ['lexical', 'prosemirror']) {
  const ed = {
    /** Replace the content, focus the editor and put the caret at the end of the first line. */
    async reset(lines, mode = 'normal') {
      // Move focus away first, so the editor gets a fresh activation.
      await editorPage.focus('#away');
      await editorPage.waitForTimeout(20);
      await editorPage.evaluate(({ name, lines }) => window.__editors[name].set(lines), { name, lines });
      await editorPage.waitForTimeout(50);
      await editorPage.evaluate((name) => {
        const root = window.__editors[name].root();

        root.focus();
        const p = root.firstElementChild;
        const s = getSelection();

        s.selectAllChildren(p);
        s.collapseToEnd();
      }, name);
      await editorPage.waitForTimeout(50);

      if (mode === 'normal') {
        await ed.keys(['Escape']);
      }
    },
    async keys(seq) {
      for (const k of seq) {
        await editorPage.keyboard.press(k);
      }

      await editorPage.waitForTimeout(30);
    },
    async type(s) {
      await editorPage.keyboard.type(s);
      await editorPage.waitForTimeout(30);
    },
    /** The editor's own model, one line per paragraph. */
    text: () => editorPage.evaluate((name) => window.__editors[name].text(), name),
    selected: () => editorPage.evaluate(() => getSelection().toString()),
  };

  editors[name] = ed;

  await check(`${name}: jj, then typing goes to the right place`, async () => {
    await ed.reset(['hello'], 'insert');
    await ed.type('abc');
    await ed.keys(['j', 'j']);
    eq(await ed.text(), 'helloabc');
    eq(await ed.selected(), 'c', 'block cursor');
    await ed.keys(['0', 'l', 'i']);
    await ed.type('ZZ');
    await ed.keys(['Escape']);
    eq(await ed.text(), 'hZZelloabc');
  });

  await check(`${name}: x, dw, cw, ciw, D, C, u`, async () => {
    await ed.reset(['one two three four']);
    await ed.keys(['0', 'x']);
    eq(await ed.text(), 'ne two three four');
    await ed.keys(['d', 'w']);
    eq(await ed.text(), 'two three four');
    await ed.keys(['c', 'w']);
    await ed.type('2');
    await ed.keys(['Escape', 'w', 'c', 'i', 'w']);
    await ed.type('3');
    await ed.keys(['Escape', 'w', 'D']);
    eq(await ed.text(), '2 3 ');
    await ed.keys(['0', 'C']);
    await ed.type('fresh');
    await ed.keys(['Escape']);
    eq(await ed.text(), 'fresh');
    await ed.keys(['u']);
    eq(await ed.text(), '2 3 ');
  });

  await check(`${name}: dd, yy p, o, O, J`, async () => {
    await ed.reset(['one', 'two', 'three']);
    await ed.keys(['j', 'd', 'd']);
    eq(await ed.text(), 'one\nthree');
    await ed.keys(['g', 'g', 'y', 'y', 'p']);
    eq(await ed.text(), 'one\none\nthree');
    await ed.keys(['o']);
    await ed.type('new');
    await ed.keys(['Escape', 'g', 'g', 'O']);
    await ed.type('top');
    await ed.keys(['Escape']);
    eq(await ed.text(), 'top\none\none\nnew\nthree');
    await ed.keys(['J']);
    eq(await ed.text(), 'top one\none\nnew\nthree');
  });

  await check(`${name}: visual, visual line, search`, async () => {
    await ed.reset(['hello world', 'next', 'aa bb aa bb']);
    await ed.keys(['g', 'g', '0', 'v', 'e']);
    eq(await ed.selected(), 'hello', 'visual selection');
    await ed.keys(['d']);
    eq(await ed.text(), ' world\nnext\naa bb aa bb');
    await ed.keys(['V', 'd']);
    eq(await ed.text(), 'next\naa bb aa bb');
    await ed.keys(['/', 'b', 'b', 'Enter', 'n', 'x']);
    eq(await ed.text(), 'next\naa bb aa b');
  });

  await check(`${name}: j, k, gg, G and Ctrl-d scroll the container around the editor`, async () => {
    await ed.reset(Array.from({ length: 40 }, (_, i) => (i % 5 === 4 ? '' : `line ${i}`)));
    // Leave the page itself no reason to scroll: only the container may move.
    const wrapper = await editorPage.evaluateHandle((name) => {
      const box = window.__editors[name].root().parentElement;

      box.style.cssText = 'max-height: 120px; overflow-y: auto; scroll-behavior: smooth';

      return box;
    }, name);
    const cursorVisible = async (what) => {
      await editorPage.waitForTimeout(50);
      const r = await wrapper.evaluate((box) => {
        const s = getSelection();
        const range = s.getRangeAt(0);
        let rect = range.getBoundingClientRect();

        if (!rect.height) {
          rect = (range.startContainer.nodeType === 1 ? range.startContainer : range.startContainer.parentElement).getBoundingClientRect();
        }

        const b = box.getBoundingClientRect();

        return { top: rect.top, bottom: rect.bottom, boxTop: b.top, boxBottom: b.bottom, scroll: box.scrollTop };
      });

      if (r.top < r.boxTop - 1 || r.bottom > r.boxBottom + 1) {
        throw new Error(`${what}: cursor at ${r.top}-${r.bottom}, container at ${r.boxTop}-${r.boxBottom}`);
      }

      return r.scroll;
    };

    await ed.keys(['g', 'g']);
    eq(await cursorVisible('gg'), 0, 'scroll at the top');

    for (let i = 0; i < 25; i++) {
      await ed.keys(['j']);
      await cursorVisible(`j ${i + 1}`);
    }

    for (let i = 0; i < 20; i++) {
      await ed.keys(['k']);
      await cursorVisible(`k ${i + 1}`);
    }

    await ed.keys(['G']);
    await cursorVisible('G');
    await ed.keys(['g', 'g', 'Control+d']);
    await cursorVisible('Ctrl-d');
    const line = await editorPage.evaluate(() => getSelection().anchorNode.textContent);

    // Half of a 120px box is a few lines, not half of the 40-line text.
    if (!/^line [1-6]$/.test(line)) {
      throw new Error(`Ctrl-d went to ${JSON.stringify(line)}`);
    }

    await wrapper.evaluate((box) => box.removeAttribute('style'));
  });
}

for (const dropPastes of [false, true]) {
  await check(`ProseMirror chat box${dropPastes ? ' that drops pastes' : ''}: o, O, yyp make lines without sending`, async () => {
    const ed = editors.prosemirror;

    await ed.reset(['one', 'two']);
    await editorPage.evaluate((dropPastes) => Object.assign(window.__chat, { on: true, sent: 0, dropPastes }), dropPastes);

    try {
      await ed.keys(['g', 'g', 'o']);
      await ed.type('below');
      await ed.keys(['Escape', 'O']);
      await ed.type('above');
      await ed.keys(['Escape']);
      eq(await ed.text(), 'one\nabove\nbelow\ntwo');
      await ed.keys(['G', 'o']);
      await ed.type('last');
      await ed.keys(['Escape', 'y', 'y', 'p', 'g', 'g', 'O']);
      await ed.type('first');
      await ed.keys(['Escape']);
      eq(await ed.text(), 'first\none\nabove\nbelow\ntwo\nlast\nlast');
      eq(await editorPage.evaluate(() => window.__chat.sent), 0, 'messages sent');
      // The user's own Enter must still send.
      await ed.keys(['i', 'Enter']);
      eq(await editorPage.evaluate(() => window.__chat.sent), 1, 'messages sent by Enter');
    } finally {
      await editorPage.evaluate(() => Object.assign(window.__chat, { on: false, dropPastes: false }));
    }
  });
}

await check('Lexical: keys do not leak into the editor as typed text in normal mode', async () => {
  const text = await editorPage.evaluate(() => window.__editors.lexical.text());

  await editorPage.keyboard.press('h');
  await editorPage.keyboard.press('l');
  eq(await editorPage.evaluate(() => window.__editors.lexical.text()), text);
});

/** The badge's box. Its shadow root is closed, so go through the DevTools protocol. */
const badgeBox = async () => {
  const cdp = await context.newCDPSession(editorPage);
  const { root } = await cdp.send('DOM.getDocument', { depth: -1, pierce: true });
  const find = (node, test) => {
    if (test(node)) {
      return node;
    }

    for (const child of [...(node.children ?? []), ...(node.shadowRoots ?? [])]) {
      const hit = find(child, test);

      if (hit) {
        return hit;
      }
    }

    return null;
  };
  const badge = find(find(root, (n) => n.localName === 'vimotion-ui'), (n) => n.attributes?.includes('class') && n.localName === 'div');
  const { model } = await cdp.send('DOM.getBoxModel', { nodeId: badge.nodeId });

  await cdp.detach();

  return { top: model.border[1], bottom: model.border[5] };
};

await check('the badge stays inside a composer that scrolls its editor', async () => {
  const composer = () => editorPage.evaluate(() => {
    const el = document.getElementById('lexical-scroll');
    const r = el.getBoundingClientRect();

    return { top: r.top, bottom: r.bottom, scrolled: el.scrollTop };
  });
  const inside = async (what) => {
    await editorPage.waitForTimeout(100);
    const [box, badge] = [await composer(), await badgeBox()];

    if (box.scrolled <= 0) {
      throw new Error(`${what}: the composer did not scroll`);
    }

    if (badge.top < box.top || badge.bottom > box.bottom) {
      throw new Error(`${what}: badge at ${badge.top}-${badge.bottom}, composer at ${box.top}-${box.bottom}`);
    }
  };

  await editorPage.evaluate(() => {
    document.getElementById('lexical-scroll').style.cssText = 'max-height: 120px; overflow-y: auto';
  });
  await editorPage.focus('#away');
  await editorPage.focus('#lexical');
  await editorPage.keyboard.press('i');

  for (let i = 0; i < 12; i++) {
    await editorPage.keyboard.press('Enter');
    await editorPage.keyboard.type(`line ${i}`);
  }

  await inside('while typing');
  await editorPage.keyboard.press('Escape');
  await inside('in Normal mode');
});

await context.close();
server.close();
console.log(failures ? `\n${failures} e2e check(s) failed` : '\nall e2e checks passed');
process.exit(failures ? 1 : 0);
