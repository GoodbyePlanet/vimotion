# Vimotion

Vim editing in `<input>` and `<textarea>` fields and in rich text editors (`contenteditable`), for Chrome and Firefox. Built for personal use: no store listing is needed.

## Install

```sh
npm install
npm run build        # writes dist/chrome and dist/firefox
```

**Chrome** (and Edge, Brave, Arc): open `chrome://extensions`, turn on **Developer mode**, click **Load unpacked** and choose `dist/chrome`. It stays installed after restarts. After a rebuild, click the reload icon on the extension's card. The manifest has a fixed `key`, so the extension ID stays `kmbdkokanikomjfiehioioglflhmemmm` and synced settings keep working.

**Firefox**: for development, run `npm run dev:firefox`, or use `about:debugging` → **This Firefox** → **Load Temporary Add-on** and pick `dist/firefox/manifest.json`. Temporary add-ons are removed when Firefox restarts. To keep it installed permanently:

1. Create free API credentials at https://addons.mozilla.org/developers/addon/api/key/
2. Run `WEB_EXT_API_KEY=... WEB_EXT_API_SECRET=... npm run package:firefox`
3. Open the signed `.xpi` from `artifacts/` in Firefox.

`--channel=unlisted` means Mozilla signs the add-on automatically and it never appears on addons.mozilla.org.

If Firefox doesn't activate the extension on pages, open `about:addons` → Vimotion → **Permissions** and allow access to all websites.

## Key mappings

Open the extension's settings (toolbar icon → **Settings and mappings…**) and write mappings as you would in a vimrc:

```vim
" jj is the default; like Vim, a map line can't end in a comment
inoremap jj <Esc>
inoremap jk <Esc>
nnoremap H ^
nnoremap L $
noremap  <Space>y "+y
nmap     Y y$
```

Supported commands: `map noremap nmap nnoremap imap inoremap vmap vnoremap xmap xnoremap omap onoremap`, plus short forms such as `ino` and `nn`. Supported notation: `<Esc> <CR> <BS> <Tab> <Space> <C-x> <lt> <Bar> <Nop>`.

In Insert mode, the first `j` of `jj` appears straight away, so typing never lags. If the second `j` arrives within the mapping timeout (300 ms by default), the first `j` is removed and the mapping runs. `u` won't bring the stray `j` back.

## What works

| | |
|---|---|
| Modes | Normal, Insert, Visual, Visual Line, plus a `/` `?` search line |
| Motions | `h j k l` `w b e ge W B E gE` `0 ^ $` `f F t T ; ,` `gg G` `{ }` `%` `+ - _` `Ctrl-d Ctrl-u` |
| Operators | `d c y > < gu gU g~`, doubled forms (`dd cc yy >> guu`...), `x X s S D C Y p P r J gJ ~ .` |
| Text objects | `iw aw iW aW` `i( a( ib` `i{ a{ iB` `i[ a[` `i< a<` `i" a"` `i' a'` ``i` a` `` `ip ap` |
| Search | `/` `?` `n N * #`, smartcase, wraps around, works after operators (`d/foo<CR>`) |
| Counts | `3w`, `5j`, `2dd`, `d3w`, `3ix<Esc>`, `3.` |
| Registers | unnamed, `"a`–`"z` (`"A` appends), `"0`, `"+`/`"*` clipboard, `"_` black hole |
| Undo | `u`, `Ctrl-r`, one undo history per field; an Insert-mode session is one step |
| Insert mode | `Ctrl-w`, `Ctrl-u`, `Ctrl-h`, optional bracket/quote auto-close |
| Fields | `textarea`, `input` of type text, search, url, tel, email, password; inside shadow DOM and iframes |
| Rich text | `contenteditable` editors. Tested with plain `contenteditable`, Lexical and ProseMirror (so Tiptap). Not yet tested: Slate, Quill, Draft.js, Gmail, Slack, Notion |

Behaviour that passes through to the page on purpose:
- **Esc in Normal mode** with nothing pending goes to the page, so it can close a dialog.
- **Enter in Normal mode** goes to the page, so it can submit a search or a chat message.
- **Tab** always moves focus.
- **Cmd shortcuts** (copy, paste, select all) keep working. A paste in Normal mode goes after the cursor.

In rich text editors, each block (paragraph, list item, heading) is one line, and `<br>` starts a new one. Edits go through the editor itself, as typing would: Vimotion fires the same `beforeinput` events and editing commands, so the editor's own state and undo history stay correct. A new line, from `o` or a linewise `p`, is a new paragraph. Formatting is not kept when an operator changes formatted text (`dw` over bold text), and images, mentions and other non-editable parts count as one character.

Not supported: Google Docs, which draws its own text and is excluded from rich text by default. Also missing: macros, marks, `:` commands, and regex search (search is literal).

## Settings

Enabled (toggle with **Alt+Shift+V**), start mode, mode badge, bracket auto-close, tab width, clipboard sync (off by default; turning it on asks for clipboard access), yank highlight, Ctrl-d/u jump size, mapping timeout, key mappings, excluded sites, and rich text editors (on or off, plus sites where they are left alone). Exclusion patterns look like `docs.google.com`, `*.example.com` or `github.com/*/edit/*`. Settings are stored in `storage.sync`, so they follow you across Chrome (or Firefox) profiles you're signed into. The toolbar popup can turn Vimotion off for the current site, or only its rich text support.

## Development

```sh
npm test             # engine unit tests (Vitest)
npm run typecheck
npm run e2e          # builds, then drives Chromium with the extension loaded
npm run watch        # rebuild TypeScript on change
npm run lint:firefox # Mozilla's add-on linter
```

`npm run e2e` uses Playwright's Chromium from `~/Library/Caches/ms-playwright`. Set `CHROMIUM_PATH` to use another build. Branded Google Chrome no longer accepts `--load-extension`. `test/fixtures/playground.html` has every supported field type to try by hand, including a plain `contenteditable`. The e2e run also bundles `test/fixtures/editors.ts` into `editors.html`, with real Lexical and ProseMirror editors, and checks each editor's own model after Vim edits.

Layout:
- `src/engine/` is the Vim engine. It has no DOM code: text, motions, text objects, operators, registers, undo, search, mappings, and the key pipeline.
- `src/content/` connects the engine to page fields. `adapter.ts` is the field interface; `richtext.ts` maps a `contenteditable` element to the engine's text and back.
- `src/settings/`, `src/options/`, `src/popup/` and `src/background.ts` handle settings and the browser UI.
