# Chrome Web Store listing: drafts

Text to paste into the Chrome Web Store developer dashboard. Field names follow the dashboard's tabs.

## Store listing

**Name:** Vimotion

**Summary** (from the manifest `description`, max 132 characters):

> Vim editing in text inputs, textareas and rich text editors.

**Category:** Developer Tools

**Language:** English

**Description:**

> Vimotion brings Vim-style editing to the text fields you type in every day: comment boxes, chat inputs, search fields, forms and rich text editors.
>
> Press Esc in any text field to switch to Normal mode, then edit with the keys you already know.
>
> WHAT WORKS
> • Normal, Insert, Visual and Visual Line modes, plus / and ? search
> • Motions: h j k l, w b e, 0 ^ $, f t ; ,, gg G, { }, %, Ctrl-d / Ctrl-u
> • Operators: d c y > < gu gU g~, with counts and the dot command
> • Text objects: iw aw, i( a(, i{ a{, i" a", ip ap and more
> • Registers: a–z, the yank register, and optional system clipboard sync
> • Undo and redo per field
> • Works in textareas, text inputs, shadow DOM, iframes and contenteditable editors (tested with Lexical and ProseMirror/Tiptap)
>
> YOUR OWN MAPPINGS
> Write mappings as in a vimrc: inoremap jj <Esc>, nnoremap H ^, and so on.
>
> STAYS OUT OF THE WAY
> • Esc and Enter in Normal mode still reach the page, so dialogs close and messages send
> • Cmd/Ctrl shortcuts keep working
> • Turn it off for a site from the toolbar popup, or everywhere with Alt+Shift+V
> • Exclude sites with patterns such as *.example.com
>
> PRIVACY
> Vimotion sends nothing over the network. Settings are saved in your browser's sync storage. Clipboard access is off until you turn on clipboard sync.
>
> Open source: https://github.com/GoodbyePlanet/vimotion

**Screenshots** (1280×800 or 640×400, up to 5). Suggested shots:
1. A textarea in Normal mode with the mode badge showing, mid-edit.
2. Visual mode with a selection highlighted.
3. The options page with a few mappings.
4. The toolbar popup with the per-site toggle.

**Small promo tile:** 440×280, icon plus "Vim keys in every text field".

## Privacy practices

**Single purpose:**

> Vimotion adds Vim-style editing (modes, motions, operators and key mappings) to text inputs, textareas and rich text editors on web pages.

**Permission justifications:**

- **storage**
  > Saves the user's settings and key mappings with chrome.storage.sync, and records whether the optional clipboard permission is granted with chrome.storage.local.
- **activeTab**
  > The toolbar popup reads the current tab's URL so the user can turn Vimotion off for that site.
- **clipboardRead** (optional)
  > Requested only when the user turns on "Clipboard sync" in the options page. Lets p paste text the user copied in other apps, as Vim does with the system clipboard. Clipboard contents are used only locally and are never sent anywhere.
- **clipboardWrite** (optional)
  > Requested only when the user turns on "Clipboard sync". Copies text the user yanks or deletes with Vim commands to the system clipboard.
- **Host permission (content script on <all_urls>)**
  > The content script must run on every site so it can attach Vim editing to any text field the user focuses. The extension cannot know in advance which sites the user edits text on. It only reads and changes the text field the user is typing in, and the user can exclude sites in the options or the popup.

**Remote code:** No, I am not using remote code. All JavaScript is bundled in the package.

**Data usage:** tick none of the data categories. Vimotion does not collect or transmit any user data.

Then tick all three certifications:
- I do not sell or transfer user data to third parties, outside of the approved use cases.
- I do not use or transfer user data for purposes that are unrelated to my item's single purpose.
- I do not use or transfer user data to determine creditworthiness or for lending purposes.

**Privacy policy URL:** https://goodbyeplanet.github.io/vimotion/privacy (after GitHub Pages is turned on for the `docs/` folder)

## Distribution

**Visibility:** Public, or Unlisted to share only by link at first.

**Regions:** All regions.
