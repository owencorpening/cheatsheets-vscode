// The panel in a real VS Code. Run: npm run test:vscode (README, "Build from source").
// The tests share one window and run in order. Each opens the sheet it needs.
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { after, afterEach, before, test } = require('node:test');
const { openWindow, VERSION } = require('./window');

const example = fs.readFileSync(path.join(__dirname, '../../examples/git-cyberpunk.html'), 'utf8');
const filler = count => Array.from({ length: count }, (_, i) => `<p>Line ${i}</p>`).join('\n');

const SHEETS = {
  'commands.md': '# Commands\n\nUse **grep** to look, and grep again.\n\n| Key | Does |\n|---|---|\n| `q` | quits |\n\n```bash\nls -la\n```\n',
  'git-cyberpunk.html': example,
  'crlf.md': '# Windows lines\r\n\r\n| Key | Does |\r\n|---|---|\r\n| `q` | quits |\r\n\r\n```bash\r\nls -la\r\ncd ..\r\n```\r\n\r\n[pods](k8s\\pods.md)\r\n',
  'k8s/pods.md': '# Pods\n\nA zebrafish lives here.\n',
  // For the part of find that scrolls: a match in a box that scrolls both ways, and one that a box cuts off.
  'boxes.html': `<!DOCTYPE html><title>Boxes</title><p>&lt;branch&gt; needle one</p>${filler(80)}
<div id="scrolls" style="height:80px;width:150px;overflow:auto"><div style="width:1500px">${filler(40)}<p style="padding-left:1200px">needle two</p>${filler(40)}</div></div>
${filler(80)}
<div id="cuts" style="width:100px;overflow:hidden;white-space:nowrap">A long line that the box cuts off well before the needle three</div>`
};

let win;

before(async () => {
  win = await openWindow(SHEETS);
  console.log(`VS Code ${VERSION}`);
  await win.command('Cheatsheets: Toggle Panel');
  await win.panel();
  await win.widen(300);
}, { timeout: 300000 });

after(() => win && win.close());

// A picture of the window at each failure, in test/vscode/failures (CI keeps it with the run).
afterEach(async t => {
  if (t.passed !== false || !win) return;
  console.log(win.report());
  const dir = path.join(__dirname, 'failures');
  fs.mkdirSync(dir, { recursive: true });
  await win.page.screenshot({ path: path.join(dir, `${t.name.replace(/\W+/g, '-')}.png`) }).catch(() => {});
});

const check = (name, run) => test(name, { timeout: 90000 }, run);
const onDisk = file => path.join(win.folder, file);

// Clicks a sheet in the list and waits for its text. In an HTML sheet, that's the text of the sheet's own page.
async function open(file, text) {
  // A test that failed halfway may have left a search, which hides the list.
  await win.inPanel('the list shows', () => {
    if (!document.getElementById('files').hidden) return true;
    document.getElementById('search').value = '';
    document.getElementById('search').dispatchEvent(new Event('input'));
    return false;
  });
  await win.click(`#files [data-file="${file}"]`);
  await shows(file, text);
}

const shows = (file, text) => win.inPanel(`${file} is open and shows "${text}"`, ([file, text]) => {
  const active = document.querySelector('#files .file-item.active');
  const frame = document.querySelector('#content iframe');
  const shown = (frame ? frame.contentDocument.body : document.getElementById('content')).innerText;
  return active && active.dataset.file === file && shown.includes(text);
}, [file, text]);

const listed = () => win.inPanel('the list', () => [...document.querySelectorAll('#files .file-item')].map(item => item.dataset.file));

check('it starts, and the panel lists the sheets with the first one open', async () => {
  await shows('boxes.html', '<branch> needle one');
  assert.deepEqual(await listed(), ['boxes.html', 'commands.md', 'crlf.md', 'git-cyberpunk.html', 'k8s/pods.md']);
});

check('a Markdown sheet opens, with its table and its code buttons', async () => {
  await open('commands.md', 'Use grep to look');
  const found = await win.inPanel('the sheet', () => ({
    heading: document.querySelector('#content h1').textContent,
    cell: document.querySelector('#content td code').textContent,
    buttons: document.querySelectorAll('#content .code-actions button').length
  }));
  assert.deepEqual(found, { heading: 'Commands', cell: 'q', buttons: 3 });
});

check('an HTML sheet shows its escaped text on first open, after switching away and back, and after Refresh (#31)', async () => {
  // Every line of the example with a <placeholder>, as a reader should see it.
  const wanted = [...example.matchAll(/class="cmd">([^<]*&lt;[^<]*)</g)].map(([, text]) => text.replace(/&lt;/g, '<').replace(/&gt;/g, '>'));
  assert.ok(wanted.includes('git clone <url>') && wanted.length >= 10, `the example has changed: ${wanted}`);
  const seen = () => win.inPanel('every placeholder shows', wanted => {
    const page = document.querySelector('#content iframe').contentDocument;
    const drawn = cmd => cmd.getBoundingClientRect().width > 0 && cmd.checkVisibility({ visibilityProperty: true, opacityProperty: true });
    const shown = [...page.querySelectorAll('.cmd')].filter(drawn).map(cmd => cmd.innerText);
    return wanted.every(text => shown.includes(text));
  }, wanted);

  await open('git-cyberpunk.html', 'git clone <url>');
  await seen();
  await picture('1-first-open');
  await open('boxes.html', '<branch> needle one');
  await open('git-cyberpunk.html', 'git clone <url>');
  await seen();
  await picture('2-away-and-back');
  await refresh();
  await shows('git-cyberpunk.html', 'git clone <url>');
  await seen();
  await picture('3-after-refresh');

  await open('boxes.html', '<branch> needle one');
  await refresh();
  await shows('boxes.html', '<branch> needle one');
});

// SHOTS=<folder> keeps pictures to look at. The text is in the page a moment before it's painted.
async function picture(name) {
  if (!process.env.SHOTS) return;
  await new Promise(done => setTimeout(done, 500));
  await win.page.screenshot({ path: path.join(process.env.SHOTS, `${name}.png`) });
}

// Refresh draws the whole panel again. The mark is gone once that has happened.
async function refresh() {
  await win.inPanel('the panel is marked', () => { window.before = true; return true; });
  await win.command('Cheatsheets: Refresh');
  await win.inPanel('the panel is drawn again', () => !window.before && !!document.querySelector('#files .file-item.active'));
}

check('search finds a sheet by its text and opens it at the match', async () => {
  await win.command('Cheatsheets: Search All Sheets');
  await win.inPanel('the search box has the focus', () => document.hasFocus() && document.activeElement.id === 'search');
  await win.page.keyboard.type('zebrafish');
  await win.inPanel('one result', () => {
    const results = [...document.querySelectorAll('#results .result')];
    return results.length === 1 && results[0].dataset.file === 'k8s/pods.md' && results[0].querySelector('mark').textContent === 'zebrafish';
  });
  await win.page.keyboard.press('Enter');
  await win.inPanel('the match is marked', () => document.querySelector('#content mark.current')?.textContent === 'zebrafish');
  // Esc in the search box clears the search.
  await win.page.keyboard.press('Escape');
  await win.inPanel('the list is back', () => !document.getElementById('files').hidden);
});

const status = text => win.inPanel(`find says "${text}"`, text => document.getElementById('find-status').textContent === text, text);

check('find goes through a Markdown sheet', async () => {
  await open('commands.md', 'Use grep to look');
  await win.command('Cheatsheets: Find in Open Sheet');
  await win.inPanel('the find box has the focus', () => document.hasFocus() && document.activeElement.id === 'find-input');
  await win.page.keyboard.type('grep');
  await status('1 of 2');
  await win.page.keyboard.press('Enter');
  await status('2 of 2');
  assert.equal(await win.inPanel('the marks', () => document.querySelectorAll('#content mark.found').length), 2);
  await win.page.keyboard.press('Escape');
  await win.inPanel('the marks are gone', () => !document.querySelector('#content mark') && document.getElementById('find-bar').hidden);
});

check('find in an HTML sheet scrolls each match into view, and puts a cut-off line back', async () => {
  await open('boxes.html', 'needle one');
  await win.command('Cheatsheets: Find in Open Sheet');
  await win.inPanel('the find box has the focus', () => document.hasFocus() && document.activeElement.id === 'find-input');
  await win.page.keyboard.type('needle');
  await status('1 of 3');

  // The painted match must be inside the panel, and inside the box around it.
  const visible = (word, box) => win.inPanel(`"${word}" is in view`, ([word, box]) => {
    const page = document.querySelector('#content iframe').contentDocument;
    const view = page.defaultView;
    const [match] = view.CSS.highlights.get('cheatsheets-current');
    if (!match.startContainer.data.slice(match.startOffset).startsWith(word)) return false;
    const range = page.createRange();
    range.setStart(match.startContainer, match.startOffset);
    range.setEnd(match.endContainer, match.endOffset);
    const at = range.getBoundingClientRect();
    const inside = outer => at.width > 0 && at.top >= outer.top - 1 && at.bottom <= outer.bottom + 1 && at.left >= outer.left - 1 && at.right <= outer.right + 1;
    return inside({ top: 0, left: 0, bottom: view.innerHeight, right: view.innerWidth }) && (!box || inside(page.getElementById(box).getBoundingClientRect()));
  }, [word, box]);
  const cutOff = left => win.inPanel(`the cut-off line is ${left ? 'scrolled' : 'back'}`, left =>
    (document.querySelector('#content iframe').contentDocument.getElementById('cuts').scrollLeft > 0) === left, left);

  await visible('needle one');
  await win.page.keyboard.press('Enter');
  await status('2 of 3');
  await visible('needle two', 'scrolls');
  await win.page.keyboard.press('Enter');
  await status('3 of 3');
  await visible('needle three', 'cuts');
  await cutOff(true);
  await win.page.keyboard.press('Shift+Enter');
  await status('2 of 3');
  await cutOff(false);
  await win.page.keyboard.press('Escape');
  await win.inPanel('the paint is gone', () => {
    const view = document.querySelector('#content iframe').contentWindow;
    return !view.CSS.highlights.has('cheatsheets-current') && !view.CSS.highlights.has('cheatsheets-found');
  });
});

check('the cursor stays in the box a command asked for, when VS Code gives the panel the focus twice', async () => {
  await open('commands.md', 'Commands');
  // VS Code does this by itself about once in twenty times. Here it's done on purpose, in one go.
  const after = await win.inPanel('both boxes', () => [['openFind', 'find-input'], ['focusSearch', 'search']].map(([command, id]) => {
    window.dispatchEvent(new MessageEvent('message', { data: { command } }));
    document.activeElement.blur();
    window.dispatchEvent(new Event('focus'));
    return document.activeElement.id === id;
  }));
  assert.deepEqual(after, [true, true]);
});

const tab = name => win.page.locator(`.tabs-container .tab.active[data-resource-name="${name}"]`);

check('Edit opens the sheet in an editor, and saving it updates the panel', async () => {
  await open('commands.md', 'Use grep to look');
  await win.command('Cheatsheets: Edit Open Sheet');
  await tab('commands.md').waitFor();
  await win.page.locator('.editor-instance .monaco-editor.focused').waitFor();
  await win.page.keyboard.press(process.platform === 'darwin' ? 'Meta+ArrowDown' : 'Control+End');
  await win.page.keyboard.type('Typed in the editor');
  await win.page.keyboard.press(process.platform === 'darwin' ? 'Meta+S' : 'Control+S');
  await win.until('the file is saved', () => fs.readFileSync(onDisk('commands.md'), 'utf8').endsWith('Typed in the editor'));
  await shows('commands.md', 'Typed in the editor');
});

check('New sheet makes the file, and opens it in the panel and in an editor', async () => {
  await open('commands.md', 'Commands');
  await win.command('Cheatsheets: New Sheet');
  const box = win.page.locator('.quick-input-widget input');
  await win.until('it asks for a name', async () => (await box.first().getAttribute('placeholder')).startsWith('Name, for example'));
  await win.page.keyboard.type('docker');
  await win.page.keyboard.press('Enter');
  await tab('docker.md').waitFor();
  assert.equal(fs.readFileSync(onDisk('docker.md'), 'utf8'), '# docker\n\n');
  await shows('docker.md', 'docker');
});

check('a sheet that is changed, added or deleted on disk shows up without Refresh', async () => {
  await open('k8s/pods.md', 'zebrafish');
  fs.writeFileSync(onDisk('k8s/pods.md'), '# Pods\n\nA walrus lives here now.\n');
  await shows('k8s/pods.md', 'A walrus lives here now.');

  fs.writeFileSync(onDisk('k8s/added.md'), '# Added\n');
  await win.until('the new sheet is listed', async () => (await listed()).includes('k8s/added.md'));
  fs.rmSync(onDisk('k8s/added.md'));
  await win.until('the deleted sheet is gone', async () => !(await listed()).includes('k8s/added.md'));
});

check('a sheet with Windows line endings has its table and code, and its backslash link opens', async () => {
  await open('crlf.md', 'Windows lines');
  const found = await win.inPanel('the sheet', () => ({
    cell: document.querySelector('#content td code').textContent, code: document.querySelector('#content pre code').textContent
  }));
  assert.deepEqual(found, { cell: 'q', code: 'ls -la\ncd ..\n' });
  await win.click('#content a');
  await shows('k8s/pods.md', 'lives here');
});

check('Choose folder: Escape changes nothing, a folder without sheets says so, and the sheets of a picked one show', async () => {
  await open('commands.md', 'Commands');
  const setting = () => JSON.parse(fs.readFileSync(win.settings, 'utf8'))['cheatsheets.folder'];
  const empty = path.join(path.dirname(win.folder), 'Émpty');
  fs.mkdirSync(empty);

  let picker = await win.chooseFolder();
  assert.equal(picker.title, 'Choose your cheatsheets folder');
  assert.equal(path.normalize(picker.start).toLowerCase(), (win.folder + path.sep).toLowerCase());
  await picker.cancel();
  assert.equal(setting(), win.folder);
  await shows('commands.md', 'Commands');

  picker = await win.chooseFolder();
  await picker.use(empty);
  await win.inPanel('it says there are no sheets there', () => /No .md or .html files found in:\s*.*mpty/.test(document.body.innerText));
  assert.equal(path.relative(empty, setting()), '');

  picker = await win.chooseFolder();
  await picker.use(win.folder);
  await win.until('the sheets are back', async () => (await listed()).includes('commands.md'));
  assert.equal(path.relative(win.folder, setting()), '');
});

// Last: it takes the sheets away.
check('the folder is removed while it is open, and comes back', async () => {
  await open('commands.md', 'Commands');
  fs.rmSync(win.folder, { recursive: true, maxRetries: 10, retryDelay: 200 });
  await win.inPanel('the panel says there are no sheets', () => document.body.innerText.includes('No .md or .html files found in'));
  fs.mkdirSync(win.folder);
  fs.writeFileSync(onDisk('again.md'), '# Here again\n');
  await shows('again.md', 'Here again');
});
