# How long the panel takes with 1,000 sheets

Measured 2026-12-27 on an AMD Ryzen 7 5700U laptop (Linux, Node 24.14, Chrome without a window).
Milliseconds, the middle of 3 runs. The folder is made up by `test/many-sheets.js`: 1,000 sheets in
up to 4 levels of subfolders, a tenth of them HTML, five of them about 2.7 MB, next to a
`node_modules` and a `.git` with 10,000 files each. Measure again, in about half a minute, with:

    npm ci --prefix test/vscode && node scripts/measure-many-sheets.js

- **Extension** is the work in VS Code's extension process, with the tests' stand-in for VS Code.
- **In one go** is the longest time in it without a break. All extensions share that process, so
  they wait that long.
- **Page** is the panel's own part, until it is laid out. The 0.15 s that the panel waits for
  more typing isn't in here.

| What | Extension | of that, in one go | Page |
| --- | ---: | ---: | ---: |
| Show the panel | 7 | 7 | 92 |
| First search | 1968 | 118 | 99 |
| Then type "c" | 101 | 103 | 76 |
| Then type "co" | 47 | 47 | 94 |
| Then type "com" | 43 | 43 | 112 |
| Then type "comm" | 30 | 30 | 65 |
| Then type "commit" | 29 | 31 | 68 |
| Then type "commit b" | 24 | 24 | 35 |
| Then type "commit branch" | 20 | 20 | 18 |
| Search for nothing there | 18 | 18 | 4 |
| Open a sheet of 2.7 MB | 334 | 335 | 2001 |
| A sheet changes (0.3 s of it is waiting for more) | 307 | 7 | |
| Search after that change | 19 | 19 | 2 |
| 10,000 changes in `node_modules` and `.git` | 27 | 27 | |

The aims were half a second while typing and two seconds to show the panel.

## The first search

It reads every sheet, which took 2,018 ms in one go: about half for the five very big sheets. All
other extensions waited for it. It still takes 2 seconds, but now in slices of about 200,000
characters, with a break after each. A very long Markdown sheet is cut at its headings for that.
Whatever is typed meanwhile is searched as soon as the reading is done, and after 0.3 s the panel
says "Reading your sheets…". Later searches read only what changed.

## Not changed

- **Opening a very big sheet** takes about 2 seconds, nearly all of it Chrome laying out 2.7 MB of
  text. If such a sheet comes first in the list, showing the panel takes as long.
- **A big Markdown sheet without headings** is still read in one go.

## A real VS Code

Tried once, in VS Code 1.106 on Linux, on a busy computer, with 20,000 files each in `node_modules`
and `.git`: the 1,000 sheets were listed as soon as they were made, the first search took 3.4 s and
said that it was reading, and a change on disk was found within 0.7 s. VS Code itself, not this
extension, watches those folders; the extension drops what it reports about them.

## The test

`test/many-sheets.test.js` times nothing. It counts what is read: one sheet to show the panel, each
sheet once for the first search, none while typing on, one after a change, nothing in
`node_modules` or `.git`, and less than 300,000 characters without a break.
