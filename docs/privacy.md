# Vimotion privacy policy

_Last updated: December 21, 2026_

Vimotion adds Vim-style editing to text fields in your browser. It does not collect, store or send any personal data.

## What Vimotion does not do

- It does not send anything over the network. The extension makes no requests to any server, including ours.
- It does not use analytics, tracking or advertising.
- It does not sell or share data with anyone.

## Data that stays in your browser

- **Settings.** Your options and key mappings are saved with the browser's `storage.sync`. If you are signed in to your browser with sync turned on, the browser (Chrome or Firefox) syncs them across your own devices. Vimotion's developers never see them.
- **Text you edit.** Vimotion reads and changes the text field you are typing in, only so that Vim commands work. The text is not stored or sent anywhere. Registers (text you yank or delete) are kept in memory on the page and are gone when you leave it.
- **Clipboard.** Clipboard sync is off by default. If you turn it on, your browser asks for permission. Vimotion then copies yanked and deleted text to your system clipboard and reads the clipboard when you paste with `p`. Clipboard contents are used only on your device. Turning clipboard sync off gives the permission back.

## Permissions

- **Access to all websites:** so Vimotion can attach to text fields on any site you edit.
- **Storage:** to save your settings.
- **Active tab:** so the toolbar popup can show the current site and turn Vimotion off for it.
- **Clipboard (optional):** asked for only when you turn on clipboard sync.

## Changes

If this policy changes, the new version will be published at this address with a new date.

## Contact

Questions: open an issue at https://github.com/GoodbyePlanet/vimotion/issues
