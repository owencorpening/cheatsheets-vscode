# Changelog

## Unreleased

- The first search in a folder with many or very big sheets no longer holds up VS Code's other extensions. Sheets are read a few at a time, and the panel says "Reading your sheets…" if that takes a moment.
- The panel works without a mouse. Sheets in the list couldn't be reached by keyboard; now `Tab` goes to the list and the arrow keys, `Home`, `End` and letters move in it. See "Keyboard and screen readers" in the README.
- Closing find, following a link and a refresh keep the keyboard's place, and showing the panel puts it on the open sheet.
- Fixed: VS Code's shortcuts, such as `F1` and `F6`, did nothing while the keyboard was in an HTML sheet, and a sheet that uses `Tab` itself couldn't be left.
- Screen readers hear the number of search results, "Copied" and the sheet that opens, once each. Checkboxes, code buttons, sheets and HTML frames have names.
- In a narrow panel, or zoomed in, the list is above the sheet instead of squeezing it out.
- Easier to read: search matches, sheet names in the list, quotes, the search box's hint and comments in light themes have more contrast.
- An image that can't be shown says why in its place, not only when you point at it.
- Fixed: after **Cheatsheets: Find in Open Sheet** or **Cheatsheets: Search All Sheets**, the cursor was sometimes not in the box, so typing did nothing.
- Fixed on Windows and macOS: a link to `Git.md` didn't open `git.md`, though both systems take them for one file. A sheet open for editing under such a name is recognised too.
- Fixed: a cheatsheets folder that is removed, or on a drive that isn't connected, is shown again by itself when it's back. On Windows the panel stayed empty until Refresh.
- Fixed: once in a while, showing the panel with its shortcut left the keyboard outside it.
- Fixed on Windows and Linux: `Alt+Left` in an HTML sheet went back, but then left the keyboard on VS Code's menu bar.
- Fixed on Windows: **New Sheet** could make its file outside your cheatsheets folder, if a broken link in it had that name.
- **Choose folder** in Codespaces in a browser no longer says that it shows your own computer's folders: they are the remote machine's. In other remote windows it does show your own computer's, and the README says how to use a folder on the remote machine.
- Remote windows are now tested in a dev container too, with a real VS Code. The README lists what has been tried and what hasn't.
- For people working on Cheatsheets: the panel is tested in the newest VS Code once a week or by hand, on Linux. The tests run on macOS once a week or by hand too, not on every push, as GitHub often has no Mac free. A test of what screen readers hear no longer fails now and then, and on macOS the private names check names the line in a file that isn't UTF-8.

## 0.3.0 (2026-12-25)

- Images beside a sheet are shown, such as `![Keys](img/keys.png)`, also in subfolders and in HTML sheets. Only images inside your cheatsheets folder can be loaded.
- Links between sheets work: `[Git](git.md)` opens that sheet in the panel, `[Pods](k8s.md#pods)` goes to a heading, and `[Down](#last-part)` scrolls. A link to a sheet that isn't there says so.
- **Back**, with a button, `Alt+Left` (Mac: `Ctrl+-`) or **Cheatsheets: Back to Previous Sheet**, returns to the previous sheet where you left it.
- Fixed: clicking a link in an HTML sheet could replace the sheet with an error page. Its web links now open in your browser.
- Search across all your cheatsheets: a box above the list looks in sheet names and text, and shows each matching sheet with a short piece of the text. A sheet opens at the match. `Esc` brings back the full list.
- Find in the open sheet with `Ctrl+F` (Mac: `Cmd+F`) in the panel, with next and previous.
- Find works in HTML sheets too, with a count, next and previous, and a search result opens at its match. Text the sheet hides isn't matched. The sheet's own elements aren't changed, so its look and scripts stay as they were.
- Two new commands: **Cheatsheets: Search All Sheets** and **Cheatsheets: Find in Open Sheet**.
- Code blocks in Markdown sheets have three buttons, on hover or keyboard focus: copy, insert at the cursor, and send to the terminal. Sending never presses Enter for you, and a block with several lines asks first.
- Code blocks in Markdown sheets are coloured when they name a language, such as ` ```bash `. The colours suit light, dark and high contrast themes and change with yours. Copy, insert and send still give the exact text.
- Fixed: in VS Code's light high contrast theme, code in Markdown sheets was white on light grey.
- The panel can follow the file you're editing: turn on **Cheatsheets: Follow Editor** and switching to a Python file opens `python.md` or `02-python.md`. **Cheatsheets: Sheet Map** links languages or file patterns to sheets of your choice, and a pin button holds the current sheet. Off by default.
- Edit and add sheets without leaving VS Code, with three buttons at the top of the panel and three commands. **Cheatsheets: Edit Open Sheet** opens the sheet in an editor. **Cheatsheets: New Sheet** makes a Markdown sheet next to the open one, and never replaces a file. **Cheatsheets: Choose Folder** picks your cheatsheets folder, so you don't have to type its path in Settings. They work in remote windows too.
- While the panel follows the editor, a cheatsheet you open for editing shows itself, not the sheet about Markdown or HTML.
- Sheets in subfolders are listed too, each subfolder under a heading you can close, after the top-level sheets ([#28](https://github.com/owencorpening/cheatsheets-vscode/issues/28)). Up to 5 levels deep; hidden folders and `node_modules` are left out. Adding, renaming or deleting a subfolder updates the list by itself.
- A linked (symlinked) file that leads outside the cheatsheets folder is no longer listed or opened.
- Opening a sheet now always starts at the top, instead of keeping the last sheet's scroll position.
- Fixed: text such as `<branch>` in an HTML sheet, written `&lt;branch&gt;`, disappeared. It now shows, on first open and after a refresh.
- Your cheatsheets folder now works in remote windows too: SSH, WSL and containers ([#29](https://github.com/owencorpening/cheatsheets-vscode/issues/29)). Cheatsheets runs on your own computer, and reads a project or a folder on the remote machine through VS Code. Tested over SSH only.
- `~` works in the **Cheatsheets: Folder** setting, for the home folder on your own computer.
- Cheatsheets now needs VS Code 1.106 or newer, the first version that lets every extension add a panel to the secondary sidebar. Older versions stop getting updates.

## 0.2.2

- A **Sponsor** button on the Marketplace page links to Buy Me a Coffee, for anyone who wants to support Cheatsheets. Nothing changes inside VS Code.

## 0.2.1

- An `examples` folder on GitHub with four styled HTML sheets: git in corporate, cyberpunk and mecha looks, and VS Code shortcuts in neon. Linked from the README; not in the package.

## 0.2.0

- New shortcut: **Ctrl+Alt+C** (Mac: **Ctrl+Cmd+C**) shows the Cheatsheets panel, or hides the sidebar if it's already showing. The old Ctrl+Shift+C clashed with VS Code's "Open New External Terminal".
- New files, renames, and edits in your cheatsheets folder show up on their own. No more manual Refresh.
- The cheatsheet you're reading stays open when the list refreshes.
- Markdown now uses the full [marked](https://github.com/markedjs/marked) parser: tables, nested lists, task lists, and the rest of GitHub-flavored Markdown render properly.
- Removed the extra "Open Preview to the Side" item that Cheatsheets added to every Markdown file's right-click menu.
- File and folder names are escaped in the panel, and the panel only opens files that are in your cheatsheets folder.
- Marketplace listing: icon, license, README, and this changelog. It's listed as **OAT Cheatsheets** (ID `owencorpening.oat-cheatsheets`), because another extension already uses the name "cheatsheets" there. Inside VS Code the panel is still called Cheatsheets.

## 0.1.0

- First version: Markdown and HTML cheatsheets in the secondary sidebar, with checkboxes that remember their state.
