// The panel without a mouse, in a real VS Code: where the keyboard can go, what is said, contrast and narrow panels.
// The tests share one window and run in order. SHOW=1 prints every contrast that was measured, and SHOTS=<folder> keeps
// pictures of the themes and the narrow layouts.
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { after, afterEach, before, test } = require('node:test');
const { openWindow, VERSION } = require('./window');

const mac = process.platform === 'darwin';
const SHEETS = {
  'a.md': `# A sheet

- [ ] Buy **milk** [the page](b.html)
  - [x] Two litres
- plain, with \`code\`

> A quote with \`code\`

[Down](#last-part) and [web](https://example.com) and ![Keys](none.png)

| Key | Does |
|---|---|
| \`q\` | quits |

\`\`\`bash
# a comment
ls -la "$HOME" | grep 12
\`\`\`

\`\`\`js
function f(x) { return new Map([[1, 'one']]); }
\`\`\`

\`\`\`diff
+added
-deleted
\`\`\`

\`\`\`
plain block
\`\`\`

${'Filler.\n\n'.repeat(60)}

## Last part

[After](b.html)
`,
  'b.html': `<!DOCTYPE html><title>B</title><h1 id="top">Bee</h1><a id="one" href="a.md">To A</a> <button id="two">Two</button>${'<p>Filler</p>'.repeat(80)}`,
  // It keeps Tab to itself, so by itself it would trap the keyboard.
  'trap.html': '<!DOCTYPE html><title>Trap</title><input id="field"><script>addEventListener("keydown", e => { if (e.key === "Tab") e.preventDefault(); })</script>',
  'plain.html': '<!DOCTYPE html><title>Plain</title><p>Nothing here takes the keyboard.</p>',
  'work/git.md': '# Git\n\nA zebrafish, and a second zebrafish.\n',
  'work/a-sheet-with-a-name-that-is-much-too-long-for-the-list.md': '# Long\n'
};

let win;
const errors = [];

before(async () => {
  win = await openWindow(SHEETS);
  console.log(`VS Code ${VERSION}`);
  win.page.on('pageerror', e => errors.push(e.message));
  await win.command('Cheatsheets: Toggle Panel');
  await win.panel();
  await win.widen(300);
  // Now that VS Code watches its settings file. This one adds the pin button.
  setting({ 'cheatsheets.followEditor': true });
  await win.inPanel('the pin', () => document.getElementById('pin'));
}, { timeout: 300000 });

after(() => win && win.close());

afterEach(async t => {
  if (t.passed !== false || !win) return;
  console.log(win.report());
  const dir = path.join(__dirname, 'failures');
  fs.mkdirSync(dir, { recursive: true });
  await win.page.screenshot({ path: path.join(dir, `${t.name.replace(/\W+/g, '-')}.png`) }).catch(() => {});
});

const check = (name, run) => test(name, { timeout: 120000 }, run);
const press = async (...keys) => { for (const key of keys) await win.page.keyboard.press(key); };

function setting(values) {
  fs.writeFileSync(win.settings, JSON.stringify({ ...JSON.parse(fs.readFileSync(win.settings, 'utf8')), ...values }));
}

// Where the keyboard is: a short name for the element, also inside an HTML sheet.
const where = () => win.inPanel('where the keyboard is', () => {
  if (!document.hasFocus()) return 'outside';
  const name = x => x.dataset.file || x.dataset.dir || x.id || x.getAttribute('aria-label') || x.getAttribute('href') || x.localName;
  const at = document.activeElement;
  if (at.localName !== 'iframe') return name(at);
  const inside = at.contentDocument.activeElement;
  return `frame ${inside ? name(inside) : ''}`.trim();
});
const at = (what, ask = where) => win.until(`the keyboard is at ${what}`, async () => {
  const now = await ask();
  if (now !== what) throw new Error(now);
  return true;
}, 5000);

// The focused element must show it: an outline of its own, or the one around an HTML sheet.
const visible = () => win.inPanel('the focus can be seen', () => {
  const at = document.activeElement;
  const box = at.localName === 'iframe' ? document.getElementById('content') : at;
  const style = getComputedStyle(box);
  const seen = box.getBoundingClientRect();
  return style.outlineStyle !== 'none' && parseFloat(style.outlineWidth) > 0 && seen.width > 0 && seen.bottom > 0 && seen.top < innerHeight;
});

const opened = file => win.inPanel(`${file} is open`, file => document.querySelector('#files .active')?.dataset.file === file
  && (!file.endsWith('.html') || document.querySelector('#content iframe')?.contentDocument.readyState === 'complete'), file);

async function inList(file) {
  await win.inPanel('the list shows', () => {
    document.querySelector('#find-close').click();
    const search = document.getElementById('search');
    if (search.value) { search.value = ''; search.dispatchEvent(new Event('input')); }
    return !document.getElementById('files').hidden;
  });
  // The sheet is drawn again also when it's open already, and keys pressed before that would be lost.
  await win.inPanel('the old sheet is marked', () => { document.getElementById('content').firstElementChild.oldSheet = true; return true; });
  await win.click(`#files [data-file="${file}"]`);
  await win.inPanel('the sheet is drawn', () => { const first = document.getElementById('content').firstElementChild; return first && !first.oldSheet; });
  await opened(file);
  await at(file);
}

// A sheet's name is said a moment after it is drawn, which also empties what was said before. For a test that listens
// next, so that it doesn't hear this one too.
async function inListAndSaid(file) {
  await inList(file);
  const words = `${path.parse(file).name} opened`;
  await win.inPanel(`"${words}" is said`, words => document.getElementById('spoken').textContent === words, words);
}

// What the two live regions are given from now on.
const listen = () => win.inPanel('listening', () => {
  window.said = [];
  if (window.listening) return true;
  window.listening = true;
  for (const id of ['notice', 'spoken']) {
    new MutationObserver(all => all.forEach(x => x.addedNodes.forEach(node => window.said.push(node.data)))).observe(document.getElementById(id), { childList: true });
  }
  return true;
});
const said = () => win.inPanel('what was said', () => ({ said: window.said })).then(x => x.said);

check('the list is one Tab stop, and arrow keys, Home, End and letters move in it', async () => {
  await inList('a.md');
  await press('ArrowDown');
  await at('b.html');
  await visible();
  await press('End');
  await at('work/git.md');
  await visible();
  await press('ArrowLeft');
  await at('work');
  await press('ArrowLeft');
  assert.equal(await win.inPanel('closed', () => document.querySelector('[data-dir="work"]').getAttribute('aria-expanded')), 'false');
  await press('ArrowDown');
  await at('work');
  await press('ArrowRight', 'ArrowRight');
  await at('work/a-sheet-with-a-name-that-is-much-too-long-for-the-list.md');
  assert.ok(await win.inPanel('the long name shows in full', () => document.activeElement.scrollWidth <= document.activeElement.clientWidth));
  await press('Home');
  await at('a.md');
  await press('t');
  await at('trap.html');
  await press('Home', 'ArrowDown', 'Enter');
  await opened('b.html');
  // The keyboard stays in the list, to look at the next sheet.
  await at('b.html');
  await press('ArrowUp', 'Space');
  await opened('a.md');
  await at('a.md');
  assert.equal(await win.inPanel('stops', () => document.querySelectorAll('#files [tabindex="0"]').length), 1);
  await press('Shift+Tab');
  await at('pin');
  await press('Shift+Tab');
  await at('search');
  await press('ArrowDown');
  await at('a.md');
});

check('Tab goes through a Markdown sheet, everything shows its focus, and Tab leads out again', async () => {
  await inList('a.md');
  const seen = [];
  for (let i = 0; i < 40; i++) {
    await press('Tab');
    await new Promise(done => setTimeout(done, 50));
    const now = await where();
    if (now === 'outside') break;
    await visible();
    seen.push(now);
  }
  assert.deepEqual(seen.slice(0, 7), ['content', 'Buy milk the page', 'b.html', 'Two litres', '#last-part', 'https://example.com', 'Copy: # a comment']);
  assert.ok(seen.includes('Send to terminal: plain block'));
  assert.equal(seen.at(-1), 'b.html');
  await press('Shift+Tab');
  await win.until('the keyboard is back in the sheet', async () => await where() !== 'outside', 5000);
});

check('a link takes the keyboard along: to a heading, to an HTML sheet, and back', async () => {
  await inList('a.md');
  await (await win.panel()).locator('a[href="#last-part"]').focus();
  await press('Enter');
  await at('h2');
  await press('Tab');
  await at('b.html');
  await press('Enter');
  await opened('b.html');
  await at('frame body');
  await visible();
  await press('Tab');
  await at('frame one');
  await press(mac ? 'Control+Minus' : 'Alt+ArrowLeft');
  await opened('a.md');
  await at('content');
});

// A person lets go of Alt after the sheet is drawn. Alt alone takes the keyboard to VS Code's menu bar.
check('Back keeps the keyboard, however long its keys are held', async () => {
  const [hold, key] = mac ? ['Control', 'Minus'] : ['Alt', 'ArrowLeft'];
  for (const sheet of ['b.html', 'work/git.md']) {
    await inList('a.md');
    await inList(sheet);
    await press('Tab');
    await at(sheet === 'b.html' ? 'frame one' : 'content');
    await win.page.keyboard.down(hold);
    await press(key);
    await opened('a.md');
    await at('content');
    await win.page.keyboard.up(hold);
    // VS Code moves the keyboard a moment after the key goes up.
    await new Promise(done => setTimeout(done, 500));
    assert.equal(await where(), 'content', `after Back from ${sheet}, the keyboard is in the sheet`);
  }
});

check('an HTML sheet does not hold the keyboard, even one that keeps Tab to itself', async () => {
  await inList('b.html');
  await press('Tab');
  await at('frame one');
  await press('Tab');
  await at('frame two');
  await press('Tab');
  await at('outside');
  await press('Shift+Tab');
  await win.until('the keyboard is back in the sheet', async () => (await where()).startsWith('frame'), 5000);

  // A sheet with nothing to stop at is a stop itself, so the arrow keys can scroll it.
  await inList('plain.html');
  await press('Tab');
  await at('frame body');
  await visible();

  await inList('trap.html');
  await (await win.panel()).locator('#content iframe').contentFrame().locator('#field').click();
  await press('Tab');
  await at('frame field');
  await win.page.keyboard.type('typed once');
  assert.equal(await win.inPanel('the text', () => document.querySelector('#content iframe').contentDocument.getElementById('field').value), 'typed once');
  await press('F6');
  await at('outside');
  // Other shortcuts of VS Code work from there too.
  await (await win.panel()).locator('#content iframe').contentFrame().locator('#field').click();
  await at('frame field');
  await press('F1');
  await win.page.locator('.quick-input-widget input').first().waitFor({ state: 'visible', timeout: 5000 });
  await press('Escape');
});

check('closing find gives the keyboard back to where it was', async () => {
  const find = mac ? 'Meta+f' : 'Control+f';
  await inList('a.md');
  await press(find);
  await at('find-input');
  await win.page.keyboard.type('code');
  await press('Escape');
  await at('a.md');
  await press('Tab', 'Tab', 'Tab', find, 'Tab', 'Tab', 'Tab');
  await at('find-close');
  await visible();
  await press('Enter');
  await at('b.html');
  // Also in an HTML sheet, and when what had the focus is gone.
  await inList('b.html');
  await press('Tab');
  await at('frame one');
  await press(find);
  await at('find-input');
  await press('Escape');
  await at('frame one');
  await press(find, 'Escape');
  await at('frame one');
});

check('a refresh leaves the keyboard where it was', async () => {
  let count = 0;
  const refreshed = async () => {
    await win.inPanel('marked', () => { window.before = true; return true; });
    // A change on disk, as the Command Palette would take the keyboard away. It must change what the panel shows.
    fs.writeFileSync(path.join(win.folder, `work/z${++count}.md`), '# New\n');
    await win.inPanel('drawn again', () => !window.before);
  };
  await inList('a.md');
  await press('ArrowDown');
  await refreshed();
  await at('b.html');
  await visible();
  await press('Shift+Tab', 'Shift+Tab');
  await refreshed();
  await at('search');
  await press('ArrowDown', 'Tab', 'Tab', 'Tab');
  await at('b.html');
  await refreshed();
  assert.equal(await win.inPanel('still on the link in the sheet', () => document.activeElement.closest('#content') && document.activeElement.localName), 'a');
  await inList('plain.html');
  await press('Tab');
  await at('frame body');
  await refreshed();
  await at('frame body');
  await inList('a.md');
  await press('Shift+Tab', 'Shift+Tab');
  await win.page.keyboard.type('zebrafish');
  await win.inPanel('a result', () => document.querySelector('#results .result'));
  await press('ArrowDown');
  await at('work/git.md');
  await refreshed();
  await at('work/git.md');
  await press('Escape');
  await at('search');
});

check('showing the panel puts the keyboard on something', async () => {
  await inList('a.md');
  await win.command('Cheatsheets: Toggle Panel');
  await win.until('the panel is hidden', async () => !await win.page.locator('.part.auxiliarybar').isVisible());
  await win.command('Cheatsheets: Toggle Panel');
  await at('a.md');
});

check('results, copied and an opened sheet are each said once', async () => {
  await inListAndSaid('a.md');
  await listen();
  await press('Shift+Tab', 'Shift+Tab');
  await win.page.keyboard.type('zebra', { delay: 60 });
  await win.until('the results are said', async () => (await said()).length);
  await new Promise(done => setTimeout(done, 1000));
  assert.deepEqual(await said(), ['1 sheet found']);
  await win.page.keyboard.type('xx');
  await win.until('no matches is said', async () => (await said()).length === 2);
  assert.equal((await said())[1], 'No matches');
  await press('Escape');

  await listen();
  await press('ArrowDown', 'ArrowDown', 'Enter');
  await opened('b.html');
  await win.until('the sheet is said', async () => (await said()).length);
  await new Promise(done => setTimeout(done, 500));
  assert.deepEqual(await said(), ['b opened']);

  await inListAndSaid('a.md');
  await listen();
  await (await win.panel()).locator('[aria-label="Copy: plain block"]').focus();
  await press('Enter');
  await win.until('copied is said', async () => (await said()).includes('Copied'));
  await new Promise(done => setTimeout(done, 2500));
  assert.deepEqual(await said(), ['Copied']);
});

check('the accessibility tree has the names and roles', async () => {
  await inList('a.md');
  await win.inPanel('the image that is missing says so', () => document.querySelector('#content img').alt.includes('not found'));
  const tree = await (await win.panel()).locator('body').ariaSnapshot();
  for (const line of ['navigation "Cheatsheets"', 'textbox "Search all sheets"', 'button "Pin this sheet"', 'tree "Sheets"', 'treeitem "a" [level=1] [selected]',
    'treeitem "work" [expanded] [level=1]', 'region "a"', 'checkbox "Buy milk the page"', 'checkbox "Two litres" [checked]', 'button "Insert at cursor: plain block"',
    'img "Keys. Image not found in your cheatsheets folder: none.png"']) {
    assert.ok(tree.includes(line), `${line} is not in:\n${tree.slice(0, 3000)}`);
  }
});

// Every piece of text the panel shows, with the contrast between its colour and what is behind it.
const contrasts = () => win.inPanel('the contrast of all text', () => {
  const canvas = new OffscreenCanvas(1, 1).getContext('2d', { willReadFrequently: true });
  const rgba = colour => { canvas.clearRect(0, 0, 1, 1); canvas.fillStyle = colour; canvas.fillRect(0, 0, 1, 1); const [r, g, b, a] = canvas.getImageData(0, 0, 1, 1).data; return [r, g, b, a / 255]; };
  const over = ([r, g, b, a], under) => [r, g, b].map((v, i) => v * a + under[i] * (1 - a)).concat(1);
  const light = c => c.slice(0, 3).map(v => v / 255).map(v => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)).reduce((t, v, i) => t + v * [0.2126, 0.7152, 0.0722][i], 0);
  const ratio = (a, b) => { const [x, y] = [light(a), light(b)].sort((p, q) => q - p); return Math.round((x + 0.05) / (y + 0.05) * 100) / 100; };
  const behind = x => {
    const up = [];
    for (let y = x; y; y = y.parentElement) up.unshift(y);
    return up.reduce((c, y) => over(rgba(getComputedStyle(y).backgroundColor), c), [255, 255, 255, 1]);
  };
  const found = {};
  const add = (what, value) => { if (!(what in found) || found[what] > value) found[what] = value; };
  const label = x => x.id ? '#' + x.id : [...x.classList].filter(c => c !== 'found').map(c => '.' + c).join('') || (x.closest('pre') ? 'pre ' : x.closest('blockquote') ? 'blockquote ' : '') + x.localName;
  const words = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let node; (node = words.nextNode());) {
    const x = node.parentElement;
    if (!node.data.trim() || !x.checkVisibility() || x.closest('.spoken, script, style')) continue;
    let faded = 1;
    for (let y = x; y; y = y.parentElement) faded *= y.matches('.code-actions') ? 1 : Number(getComputedStyle(y).opacity);
    const back = behind(x);
    const colour = rgba(getComputedStyle(x).color);
    colour[3] *= faded;
    add('text ' + label(x), ratio(over(colour, back), back));
  }
  for (const box of document.querySelectorAll('input[type="text"]')) {
    if (box.checkVisibility()) add('placeholder', ratio(over(rgba(getComputedStyle(box, '::placeholder').color), behind(box)), behind(box)));
  }
  for (const svg of document.querySelectorAll('button svg')) add('icon in ' + (svg.closest('.code-actions') ? 'code button' : label(svg.closest('button'))), ratio(over(rgba(getComputedStyle(svg).stroke), behind(svg)), behind(svg)));
  // The focus outline, against each background it's drawn on.
  const focus = rgba(getComputedStyle(document.body).getPropertyValue('--vscode-focusBorder'));
  for (const s of ['#sidebar', '#content', '#find-bar', '.group-name', '.code-actions']) if (document.querySelector(s)) { const back = behind(document.querySelector(s)); add('focus outline on ' + s, ratio(over(focus, back), back)); }
  // A code block takes the keyboard when it scrolls sideways. Its outline has a colour of its own.
  const pre = document.querySelector('#content pre');
  if (pre) {
    const had = document.activeElement;
    pre.tabIndex = -1;
    pre.focus();
    add('focus outline on #content pre', ratio(rgba(getComputedStyle(pre).outlineColor), behind(pre)));
    pre.removeAttribute('tabindex');
    had.focus();
  }
  const item = document.querySelector('.file-item.active');
  if (item === document.activeElement) add('focus outline on the open sheet', ratio(rgba(getComputedStyle(item).outlineColor), behind(item)));
  return { kind: document.body.className, found };
});

for (const [name, theme, kind] of [['dark', 'Default Dark Modern', 'vscode-dark'], ['light', 'Default Light Modern', 'vscode-light'],
  ['high contrast', 'Default High Contrast', 'vscode-high-contrast'], ['light high contrast', 'Default High Contrast Light', 'vscode-high-contrast-light'],
  // Newer than the oldest VS Code the extension supports.
  ...(VERSION === 'stable' ? [['newest dark', 'Dark 2026', 'vscode-dark'], ['newest light', 'Light 2026', 'vscode-light']] : [])]) {
  check(`text and controls have enough contrast in VS Code's ${name} theme`, async () => {
    setting({ 'workbench.colorTheme': theme });
    // By its name too: the window starts in another dark theme. Newer versions leave out "Default".
    await win.inPanel(`the theme is ${theme}`, ([theme, kind]) => document.body.classList.contains(kind)
      && theme.endsWith(document.body.dataset.vscodeThemeId), [theme, kind]);
    await inList('a.md');
    // Search results and the find bar, with a match in most kinds of text.
    const all = {};
    const take = async () => { for (const [what, value] of Object.entries((await contrasts()).found)) all[what] = Math.min(all[what] ?? 99, value); };
    await press('Shift+Tab', 'ArrowUp', 'Tab');
    await take();
    await press(mac ? 'Meta+f' : 'Control+f');
    await win.page.keyboard.type('e');
    await take();
    await press('Escape', 'Shift+Tab', 'Shift+Tab');
    await win.page.keyboard.type('zebrafish');
    await win.inPanel('a result', () => document.querySelector('#results .result'));
    await take();
    await win.inPanel('a notice', () => { showNotice('Copied'); return true; });
    await take();
    if (process.env.SHOTS) await win.page.screenshot({ path: path.join(process.env.SHOTS, `theme-${kind}.png`) });
    await press('Enter');
    await win.inPanel('open', () => document.querySelector('#content mark.current'));
    await take();
    await press('Escape', 'Escape');
    if (process.env.SHOW) console.log(name, JSON.stringify(all));
    const low = Object.entries(all).filter(([what, value]) => value < (/^(icon|focus)/.test(what) ? 3 : 4.5));
    assert.deepEqual(low, []);
  });
}

check('in a narrow panel and at 200% zoom, the list goes above the sheet and nothing is cut off', async () => {
  setting({ 'workbench.colorTheme': 'Default Dark Modern' });
  await inList('a.md');
  const layout = () => win.inPanel('the layout', () => {
    const list = document.getElementById('sidebar').getBoundingClientRect();
    const sheet = document.getElementById('content').getBoundingClientRect();
    return { width: innerWidth, above: list.bottom <= sheet.top + 1, sheet: Math.round(sheet.width), tall: sheet.height > 100, wide: document.documentElement.scrollWidth > innerWidth };
  });
  assert.equal((await layout()).above, false);
  await win.widen(-300);
  const narrow = await layout();
  if (process.env.SHOTS) await win.page.screenshot({ path: path.join(process.env.SHOTS, 'narrow.png') });
  assert.deepEqual([narrow.above, narrow.sheet, narrow.tall, narrow.wide], [true, narrow.width, true, false]);

  await win.widen(300);
  await win.until('they are side by side again', async () => !(await layout()).above);
  setting({ 'window.zoomLevel': 3.8 });
  await win.until('the zoom is 200%', () => win.page.evaluate(() => innerWidth < 710));
  // On Linux VS Code makes the panel narrower by itself then. On a Mac it can stay wide enough for both.
  await win.until('the panel has its new width', async () => { const { width } = await layout(); await new Promise(done => setTimeout(done, 1000)); return width === (await layout()).width; });
  const settled = await layout();
  if (settled.width >= 340) await win.widen(300 - settled.width);
  const zoomed = await win.until('the list is above the sheet', async () => { const now = await layout(); return now.above && now; });
  if (process.env.SHOTS) await win.page.screenshot({ path: path.join(process.env.SHOTS, 'zoom.png') });
  assert.deepEqual([zoomed.sheet, zoomed.tall, zoomed.wide], [zoomed.width, true, false]);
  await inList('a.md');
  await press('End');
  await win.until('the keyboard is at the end of the list', async () => (await where()).startsWith('work/z'));
  await visible();
});

check('the panel printed no errors', () => assert.deepEqual(errors, []));
