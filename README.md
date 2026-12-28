<picture>
  <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/owencorpening/cheatsheets-vscode/master/brand/banner/cheatsheets-readme-1280x320-dark.png">
  <img src="https://raw.githubusercontent.com/owencorpening/cheatsheets-vscode/master/brand/banner/cheatsheets-readme-1280x320.png" alt="Cheatsheets: Your own Markdown and HTML cheatsheets, in VS Code's sidebar." width="100%">
</picture>

# Cheatsheets

[![Open VSX](https://img.shields.io/open-vsx/v/owencorpening/oat-cheatsheets)](https://open-vsx.org/extension/owencorpening/oat-cheatsheets) [![tests](https://img.shields.io/github/actions/workflow/status/owencorpening/cheatsheets-vscode/ci.yml?label=tests)](https://github.com/owencorpening/cheatsheets-vscode/actions/workflows/ci.yml) [![license](https://img.shields.io/github/license/owencorpening/cheatsheets-vscode)](https://github.com/owencorpening/cheatsheets-vscode/blob/master/LICENSE) [![status](https://img.shields.io/badge/status-stable-green)](https://github.com/owencorpening/cheatsheets-vscode)

Keep your own reference notes open while you code. Cheatsheets shows the Markdown and HTML files from a folder you choose in VS Code's secondary sidebar: the list on the left, the sheet on the right. In a narrow panel, the list is above the sheet. One shortcut shows it and hides it.

![The Cheatsheets panel showing a Git cheatsheet with a table, a code block, and a checklist](https://raw.githubusercontent.com/owencorpening/cheatsheets-vscode/master/images/screenshot.png)

## Features

- **Markdown and HTML.** Write quick sheets in Markdown (tables, code blocks, and task lists all render), or build fully styled reference pages in HTML.
- **Search.** Look through every sheet at once, or find a word in the one you have open.
- **Coloured code.** Code blocks in Markdown sheets are highlighted, in colours that suit your theme.
- **Images and links.** Show a picture that sits beside the sheet, and link from one sheet to another.
- **Use a code block in one click.** Copy it, insert it into your file, or send it to the terminal.
- **Follows your editor, if you like.** Switch to a Python file and your Python sheet opens.
- **Your own folder.** Every `.md` and `.html` file in the folder appears in the list, sorted by name. Subfolders are groups you can close.
- **Edit and add sheets.** Open the current sheet in an editor, or start a new one, from the panel or the Command Palette.
- **Stays current.** Add, rename, or edit a file and the panel updates on its own.
- **Checklists that remember.** Tick a `- [ ]` box and it stays ticked the next time you open the sheet.
- **Fully local.** Nothing is sent anywhere, and no internet connection is needed, unless a sheet of yours shows an image from the web.

## Get started

Cheatsheets needs VS Code 1.106 or newer: the first version that lets every extension add a panel to the secondary sidebar.

1. Install **OAT Cheatsheets** from the Extensions view (search "OAT Cheatsheets", by owencorpening).
2. Press **Ctrl+Alt+C** (Mac: **Ctrl+Cmd+C**) to open the panel.
3. Click the folder button at the top of the panel, or run **Cheatsheets: Choose Folder**, and pick the folder for your cheatsheets.
4. No sheets yet? Click **New sheet**.

The folder is saved in the **Cheatsheets: Folder** setting, where you can also type it. If you leave it empty, Cheatsheets uses the folder you have open in VS Code.

## Usage

| What | How |
|------|-----|
| Show the panel, or hide the sidebar | `Ctrl+Alt+C` (Mac: `Ctrl+Cmd+C`), or **Cheatsheets: Toggle Panel** |
| Open a cheatsheet | Click it in the list, or see [Keyboard and screen readers](#keyboard-and-screen-readers) |
| Go back to the previous sheet | `Alt+Left` (Mac: `Ctrl+-`) in the panel, the arrow button at the top, or **Cheatsheets: Back to Previous Sheet** |
| Edit the open sheet | The pencil button at the top of the panel, or **Cheatsheets: Edit Open Sheet** |
| Make a new sheet | The new file button, or **Cheatsheets: New Sheet** |
| Choose the cheatsheets folder | The folder button, or **Cheatsheets: Choose Folder** |
| Close or open a group | Click its heading, or `Tab` to it and press `Enter` or `Space` |
| Search all sheets | Type in the box above the list, or run **Cheatsheets: Search All Sheets** |
| Find in the open sheet | `Ctrl+F` (Mac: `Cmd+F`) in the panel, or **Cheatsheets: Find in Open Sheet** |
| Copy, insert or send a code block | Point at the block in a Markdown sheet, or `Tab` to it, and pick a button |
| Hold the open sheet while following the editor | The pin button above the list, or **Cheatsheets: Pin or Release Sheet** |
| Reload the list by hand | **Cheatsheets: Refresh** from the Command Palette |
| Change a shortcut, or give a command one | Keyboard Shortcuts (`Ctrl+K Ctrl+S`), search "Cheatsheets" |

In a narrow panel, the buttons at the top are in its **…** menu.

## Edit and add sheets

**Edit** opens the current sheet, Markdown or HTML, in a normal editor. Save it and the panel updates.

**New sheet** asks for a name and makes a Markdown file with that name as its heading, ready to type in. It goes in the same subfolder as the open sheet, or at the top level if that's where the open sheet is. A name that is already taken is refused, and so is one with a `/` or another character that Windows doesn't allow in file names.

## Images and links

**Images** work as in VS Code's own Markdown preview: `![Keys](img/keys.png)` shows `img/keys.png` from the sheet's folder. For a path with spaces, write `![Keys](<my pics/keys.png>)` or use `%20`. A path that starts with `/` starts at the top of your cheatsheets folder.

- PNG, JPEG, GIF, WebP, SVG, AVIF, BMP and ICO, up to 20 MB each.
- Only images inside your cheatsheets folder are shown. `../` can't lead out of it, and neither can a linked (symlinked) file or folder. An image that can't be shown has a dashed outline and says why.
- Images from the web (`https://...`) load from the web each time the sheet opens, as they always have. That needs a connection, and the site can see the request.

**Links** to another sheet, such as `[Git](git.md)` or `[Pods](work/k8s.md#pods--services)`, open it in the panel. Backslashes work too, and on Windows and macOS so do other capitals than the file's; on Linux `Git.md` and `git.md` are two files. The part after `#` is a heading's name in lower case with dashes for spaces, as on GitHub. `[Down](#last-part)` scrolls within the sheet. Web links open in your browser.

**Back** returns to the sheet you had open before, at the place you left it.

**HTML sheets** get the same for `<img>` tags and links that are in the page when it opens. Images from CSS, `srcset`, or added later by a script need a web address or a `data:` one.

## Subfolders

Put sheets in subfolders and each one gets a heading in the list, after the sheets at the top level. Groups can hold groups, up to 5 levels deep. A group you close stays closed, also after a restart.

- Folders whose name starts with a dot, and `node_modules`, are left out.
- Linked (symlinked) folders aren't followed. A linked file is listed only if it leads to a sheet inside your cheatsheets folder.
- Two sheets can have the same name in different folders. Search results show the folder, and searching for a folder's name finds its sheets.

If you haven't set a folder, this covers the subfolders of the project you have open.

## Remote windows: SSH, WSL and containers

Your sheets come with you. Cheatsheets runs on your own computer, so the folder you set is the same one in every window, local or remote. Install it on your own computer; it doesn't need to be on the remote machine.

- **Edit, New sheet, images and links** work on your sheets wherever they are. **Choose folder** shows the folders of your own computer only, and its title says so. For one on the remote machine, see below.
- **Folder not set:** the project you have open is used, also when it's on the remote machine.
- **Sheets kept on the remote machine:** set **Cheatsheets: Folder** to their full path there, for example `/home/you/cheatsheets`. **Choose folder** can't pick it. A path that isn't on your computer is looked for on the remote machine, once a folder there is open. To use it for that machine only, set it in the **Remote** tab of Settings; **Choose folder** then changes that one.
- **The same path in both places:** the one on your computer is used.
- `~` means your home folder on your own computer. For the remote one, write the full path.
- Linked files on the remote machine aren't listed, and linked images aren't shown, because VS Code can't tell where they lead.

What has been tried, all of it on Linux:

- **Dev container**, with Microsoft's Dev Containers extension and Docker on the same computer: a folder on your own computer, no folder set, and a folder that is only in the container. In each, sheets show and **Edit** and **New sheet** work. In the last, links between sheets, images, and changes made in the container work too. **Choose folder** is tried with VS Code's own folder picker (`files.simpleDialog.enable`), as a test can't work your system's. `npm run test:vscode` repeats this.
- **Remote - SSH**, by hand, before images and links between sheets were added.

Not tried: WSL, Codespaces, containers from Windows or a Mac, and containers on another machine. They should work the same way. In Codespaces in a browser there is no "your own computer", so only sheets in the codespace can be used.

## Search

![Searching for "stash": two sheets listed with the matching text, and the first one open at the match](https://raw.githubusercontent.com/owencorpening/cheatsheets-vscode/master/images/screenshot-search.png)

**Across all sheets.** Type in the box above the list. It looks in sheet names and text, ignoring case, and shows each matching sheet with a short piece of the text and the number of matches. Click a result, or press `Enter` for the first one. A sheet opens at the first match, highlighted. `Esc` clears the search and brings back the full list. The first search reads every sheet, which takes about 2 seconds for 1,000 sheets, some very big ([measured](https://github.com/owencorpening/cheatsheets-vscode/blob/master/docs/many-sheets.md)); after that only changed sheets are read.

**In the open sheet.** Click in the panel and press `Ctrl+F` (Mac: `Cmd+F`). `Enter` goes to the next match, `Shift+Enter` to the previous one, and `Esc` closes the find bar. It works in Markdown and HTML sheets, also when the focus is inside an HTML sheet, unless the sheet's own script uses the key.

The two treat HTML sheets a little differently. Search reads the file: its text, not its tags, styles or scripts, so it doesn't find text that a script adds, and it does find text that the styles hide. Find reads the open sheet as shown, so it's the other way round, and a search result can open with "No matches" when its text is hidden. Text in a closed `<details>` is found once you open it. Find doesn't look in text boxes, frames inside the sheet, or text added by CSS.

Matches in an HTML sheet are painted over its text in yellow and orange, and its elements aren't changed. The panel can do this because the sheet's frame belongs to the panel; no security setting was loosened for it.

## Code blocks

![The Git sheet with the Copy, Insert at cursor and Send to terminal buttons showing on a code block](https://raw.githubusercontent.com/owencorpening/cheatsheets-vscode/master/images/screenshot-code.png)

Point at a code block in a Markdown sheet, or reach it with `Tab`, and three buttons appear:

- **Copy** puts the text on the clipboard.
- **Insert at cursor** writes it into the file you're editing, replacing any selected text.
- **Send to terminal** types it into the active terminal, or a new one. You press `Enter` to run it.

If a block has several lines, Cheatsheets asks before sending, because the terminal may run each line as it arrives. Blank lines around the text and control characters are left out when sending. HTML sheets don't get these buttons.

**Colours.** Name the language after the opening ` ``` ` and the block is highlighted:

- Shell (`bash`, `sh`, `zsh`), shell sessions (`console`), PowerShell
- Python, JavaScript, TypeScript, Go, Rust, Java, C
- HTML, XML, CSS, SQL, JSON, YAML, TOML, INI
- Git sessions (`git`), `diff`, `gitignore`, `gitconfig`, Dockerfile, Makefile

A block with no language, or one that isn't listed, stays plain: Cheatsheets doesn't guess. So does a block of more than 10,000 characters. There is one set of colours each for light, dark and the two high contrast kinds of theme, and an open sheet changes with your theme. They aren't your theme's own code colours, which VS Code doesn't share with panels.

## Follow the file you're editing

![The Python sheet, opened by switching to a Python file and held with the pin button above the list](https://raw.githubusercontent.com/owencorpening/cheatsheets-vscode/master/images/screenshot-follow.png)

Turn on **Cheatsheets: Follow Editor** in Settings, and switching files opens the matching sheet. It's off by default.

- **By name.** A Python file opens `python.md` or `02-python.md`. The name is VS Code's [language ID](https://code.visualstudio.com/docs/languages/identifiers), and common short names such as `docker`, `bash` and `js` work too.
- **By your own list.** **Cheatsheets: Sheet Map** links a language ID or a file pattern to a sheet, and wins over names. For a sheet in a subfolder, give its path, such as `work/git.md`. If both a pattern and a language fit, the pattern wins:

  ```json
  "cheatsheets.sheetMap": {
    "shellscript": "terminal.md",
    "*.tf": "terraform.md",
    "tests/*.py": "pytest.md"
  }
  ```

- **Editing a sheet?** The panel shows that sheet.
- **No match?** The current sheet stays open.
- **Pin.** The pin button above the list holds the current sheet until you click it again, even after a restart.

Following never opens a hidden panel or takes the cursor out of your file. The matching happens on your machine.

## Keyboard and screen readers

Everything in the panel works without a mouse. On a Mac, `Ctrl` is `Cmd`, unless the table says otherwise.

| Keys | What they do |
|------|------|
| `Ctrl+Alt+C` (Mac: `Ctrl+Cmd+C`) | Show the panel, with the keyboard in it, or hide it |
| `Tab`, `Shift+Tab` | Search box, pin button, list, sheet, and out of the panel |
| `Up`, `Down`, `Home`, `End`, a letter | Move in the list or the search results. `Down` in the search box goes there |
| `Enter` or `Space` | Open the sheet, or open or close the group |
| `Right`, `Left` | Open or close a group; `Left` on a sheet goes to its group |
| `Ctrl+F`, then `Enter`, `Shift+Enter`, `Esc` | Find in the sheet: next, previous, close |
| `Alt+Left` (Mac: `Ctrl+-`) | Back to the previous sheet |
| `F6`, `Shift+F6` | To the next or previous part of VS Code, from an HTML sheet too |

- The keyboard stays in the list when you open a sheet, so you can look at the next one. `Tab` goes to the sheet, and the arrow keys scroll it.
- Closing find, and a refresh, put you back where you were.
- A screen reader hears the number of sheets found, "Copied" and the name of a sheet that opens, once each. Groups say whether they're open, checkboxes have the text of their line, and the code buttons name the block they belong to.
- VS Code's shortcuts work inside an HTML sheet, unless the sheet's own script uses the key. The rest of an HTML sheet, such as its colours and names, is up to whoever wrote it.
- VS Code underlines links in Markdown sheets if you turn on **Accessibility: Underline Links**.

Text and controls were measured in VS Code's default light, dark and high contrast themes: at least 4.5:1 for text, code colours included, and 3:1 for icons and the focus outline. The panel has no animations. It was checked through VS Code's accessibility tree, not with a real screen reader. If yours says something odd, please [report it](https://github.com/owencorpening/cheatsheets-vscode/issues).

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

Cheatsheets reads files only from the folder you choose, and the only files it writes are the new sheets you ask for. It collects nothing, sends nothing, and has no analytics. If a sheet of yours shows an image from the web, that site gets the request for it. Checkbox state is kept by VS Code on your own machine.

## Support

Report a problem or ask for a feature on [GitHub Issues](https://github.com/owencorpening/cheatsheets-vscode/issues). More at [owensappliedthinking.com/tools/cheatsheets](https://owensappliedthinking.com/tools/cheatsheets/).

## Build from source

```bash
npm test                 # runs the tests with plain Node, no install needed
npm run test:vscode      # tests the panel in a real VS Code (Node 24.5 or later)
npx @vscode/vsce package # builds cheatsheets-<version>.vsix
code --install-extension cheatsheets-0.2.0.vsix
```

`npm run test:vscode` downloads the oldest VS Code the extension supports, about 150 MB, once. It uses a temporary profile and temporary sheets, never yours, and closes what it opened. On Linux no window appears; on Windows and a Mac one does. To use the newest VS Code, put `VSCODE_VERSION=stable` in front. A failed check leaves a picture of the window in `test/vscode/failures`.

It also opens a dev container, on Linux with Docker only; elsewhere that part is skipped and says why. It downloads a small Debian image, the Dev Containers extension and VS Code's server, and removes its image, container and volume afterwards. To run only that part: `node --test test/vscode/container.test.js`.

**What is tested where.** Every pull request runs both sets on GitHub's Linux and Windows machines, with the oldest VS Code the extension supports. The same runs on macOS (Apple silicon) once a week, and by hand with `gh workflow run ci.yml -f macos=true`, as GitHub often has no Mac free. The second set also runs in the newest VS Code, on Linux, once a week, and by hand with `gh workflow run ci.yml -f newest=true`. That includes paths with spaces and accents, sheets with Windows line endings, links with backslashes or other capitals, a folder that is removed and comes back, and, on Windows only, a folder on another drive. Not tested: Macs with Intel processors, network drives, and the newest VS Code on Windows, on macOS and on each pull request. The dev container test runs on GitHub's Linux machine only. For remote windows, see [above](#remote-windows-ssh-wsl-and-containers).

## Releasing

For the maintainer. Entries for the next version go under "Unreleased" in `CHANGELOG.md`. Then:

```bash
bin/release 0.3.0 --dry-run   # try it: nothing is committed, pushed or merged
bin/release 0.3.0
```

`npm run test:release` tests that script and the private names check in temporary clones. It can't reach GitHub or the stores.

It refuses to start with uncommitted changes, off `master`, or if the version is already tagged. Then it bumps `package.json`, dates the changelog entry, runs the tests, builds the `.vsix` into `dist/`, checks what's inside, and merges the bump through a pull request. It works in a temporary copy, so if anything fails, your checkout is as it was. If it stops after the pull request is open, run it again and it carries on.

It never publishes. It ends with a numbered list of the steps that are yours. The first is pushing the tag, and **that publishes at once** to the Visual Studio Marketplace and Open VSX.

---

Free and open source (MIT). Brand art in `brand/` is not covered by this licence; see `brand/license.txt`.

---

<sub>**AN OAT TOOL** from [Owen's Applied Thinking](https://owensappliedthinking.com/): *Where reasoning meets the real world.*</sub>
