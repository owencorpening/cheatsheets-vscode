<picture>
  <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/owencorpening/cheatsheets-vscode/master/brand/banner/cheatsheets-readme-1280x320-dark.png">
  <img src="https://raw.githubusercontent.com/owencorpening/cheatsheets-vscode/master/brand/banner/cheatsheets-readme-1280x320.png" alt="Cheatsheets: Your own Markdown and HTML cheatsheets, in VS Code's sidebar." width="100%">
</picture>

# Cheatsheets

[![Open VSX](https://img.shields.io/open-vsx/v/owencorpening/oat-cheatsheets)](https://open-vsx.org/extension/owencorpening/oat-cheatsheets) [![tests](https://img.shields.io/github/actions/workflow/status/owencorpening/cheatsheets-vscode/ci.yml?label=tests)](https://github.com/owencorpening/cheatsheets-vscode/actions/workflows/ci.yml) [![license](https://img.shields.io/github/license/owencorpening/cheatsheets-vscode)](https://github.com/owencorpening/cheatsheets-vscode/blob/master/LICENSE) [![status](https://img.shields.io/badge/status-stable-green)](https://github.com/owencorpening/cheatsheets-vscode)

Keep your own reference notes open while you code. Cheatsheets shows the Markdown and HTML files from a folder you choose in VS Code's secondary sidebar: the list on the left, the sheet on the right. One shortcut shows it and hides it.

![The Cheatsheets panel showing a Git cheatsheet with a table, a code block, and a checklist](https://raw.githubusercontent.com/owencorpening/cheatsheets-vscode/master/images/screenshot.png)

## Features

- **Markdown and HTML.** Write quick sheets in Markdown (tables, code blocks, and task lists all render), or build fully styled reference pages in HTML.
- **Search.** Look through every sheet at once, or find a word in the one you have open.
- **Your own folder.** Every `.md` and `.html` file in the folder appears in the list, sorted by name.
- **Stays current.** Add, rename, or edit a file and the panel updates on its own.
- **Checklists that remember.** Tick a `- [ ]` box and it stays ticked the next time you open the sheet.
- **Fully local.** Nothing is sent anywhere, and no internet connection is needed.

## Get started

1. Install **OAT Cheatsheets** from the Extensions view (search "OAT Cheatsheets", by owencorpening).
2. Open Settings (`Ctrl+,`, Mac `Cmd+,`), search for **cheatsheets**, and set **Cheatsheets: Folder** to your cheatsheets folder, for example `C:\Users\you\cheatsheets` or `/home/you/cheatsheets`.
3. Press **Ctrl+Alt+C** (Mac: **Ctrl+Cmd+C**) to open the panel.

If you leave the folder setting empty, Cheatsheets uses the folder you have open in VS Code.

## Usage

| What | How |
|------|-----|
| Show the panel, or hide the sidebar | `Ctrl+Alt+C` (Mac: `Ctrl+Cmd+C`), or **Cheatsheets: Toggle Panel** |
| Open a cheatsheet | Click it in the list |
| Search all sheets | Type in the box above the list, or run **Cheatsheets: Search All Sheets** |
| Find in the open sheet | `Ctrl+F` (Mac: `Cmd+F`) in the panel, or **Cheatsheets: Find in Open Sheet** |
| Reload the list by hand | **Cheatsheets: Refresh** from the Command Palette |
| Change the shortcut | Keyboard Shortcuts (`Ctrl+K Ctrl+S`), search "Cheatsheets" |

## Search

![Searching for "stash": two sheets listed with the matching text, and the first one open at the match](https://raw.githubusercontent.com/owencorpening/cheatsheets-vscode/master/images/screenshot-search.png)

**Across all sheets.** Type in the box above the list. It looks in sheet names and text, ignoring case, and shows each matching sheet with a short piece of the text and the number of matches. Click a result, or press `Enter` for the first one. A Markdown sheet opens at the first match, highlighted. An HTML sheet opens at the top. `Esc` clears the search and brings back the full list.

**In the open sheet.** Click in the panel and press `Ctrl+F` (Mac: `Cmd+F`). `Enter` goes to the next match, `Shift+Enter` to the previous one, and `Esc` closes the find bar. This works in Markdown sheets only.

HTML sheets are searched by their text, not their tags, styles or scripts. Text that a sheet's own script adds, or that its styles hide, isn't handled specially: added text isn't found, and hidden text is.

## Tips

- Prefix file names with numbers to set the order: `01-git.md`, `02-docker.md`.
- HTML sheets run as self-contained pages, with their own styles and scripts. Use them for multi-column layouts, color-coded sections, or collapsible blocks.
- Only open HTML sheets you wrote or trust, since their scripts run inside the panel.
- Drag the panel to another spot in the sidebar and VS Code remembers where you put it.

## Examples

The [examples](https://github.com/owencorpening/cheatsheets-vscode/tree/master/examples) folder on GitHub has four styled HTML sheets to try or copy: the same git reference in three looks ([corporate](https://github.com/owencorpening/cheatsheets-vscode/blob/master/examples/git-corporate.html), [cyberpunk](https://github.com/owencorpening/cheatsheets-vscode/blob/master/examples/git-cyberpunk.html) and [mecha](https://github.com/owencorpening/cheatsheets-vscode/blob/master/examples/git-mecha.html)) and [VS Code shortcuts](https://github.com/owencorpening/cheatsheets-vscode/blob/master/examples/vscode-shortcuts-neon.html) in neon. Download them into your cheatsheets folder, or point **Cheatsheets: Folder** at a clone's `examples` folder. Each is a single file with no outside resources.

## Alternatives

- If you keep a single Markdown sheet, VS Code's built-in preview, opened to the side and locked, does the job with nothing to install.
- If you want one HTML sheet on a key, simple-cheatsheet toggles a single HTML file.

See [docs/competitors.md](https://github.com/owencorpening/cheatsheets-vscode/blob/master/docs/competitors.md) for a sourced comparison.

## Privacy

Cheatsheets reads files only from the folder you choose. It collects nothing, sends nothing, and has no analytics. Checkbox state is kept by VS Code on your own machine.

## Support

Report a problem or ask for a feature on [GitHub Issues](https://github.com/owencorpening/cheatsheets-vscode/issues). More at [owensappliedthinking.com/tools/cheatsheets](https://owensappliedthinking.com/tools/cheatsheets/).

## Build from source

```bash
npm test                 # runs the tests with plain Node, no install needed
npx @vscode/vsce package # builds cheatsheets-<version>.vsix
code --install-extension cheatsheets-0.2.0.vsix
```

---

Free and open source (MIT). Brand art in `brand/` is not covered by this licence; see `brand/license.txt`.

---

<sub>**AN OAT TOOL** from [Owen's Applied Thinking](https://owensappliedthinking.com/): *Where reasoning meets the real world.*</sub>
