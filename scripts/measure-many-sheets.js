#!/usr/bin/env node
// How long the panel takes with a big folder: 1,000 made-up sheets in subfolders, five of them about 2.7 MB, and a
// tenth HTML, next to a node_modules and a .git with 10,000 files each. Takes about half a minute:
//
//   npm ci --prefix test/vscode && node scripts/measure-many-sheets.js [number of sheets]
//
// The extension runs with the tests' stand-in for VS Code. Its page runs in Chromium, without a window, if there is
// one: CHROME_PATH, or the usual places. Without Chromium only the extension's part is measured.
// docs/many-sheets.md has the results.
const { performance } = require('perf_hooks');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { state, fakeView } = require('../test/vscode-mock');
const { makeFolder } = require('../test/many-sheets');
const ext = require('../src/extension');

const RUNS = 3;
const count = Number(process.argv[2]) || 1000;
const TYPED = ['c', 'co', 'com', 'comm', 'commit', 'commit b', 'commit branch'];
const pause = ms => new Promise(done => setTimeout(done, ms));
const middle = list => list.toSorted((a, b) => a - b)[Math.floor(list.length / 2)];

function findChrome() {
  const places = [process.env.CHROME_PATH, '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe'];
  return places.find(p => p && fs.existsSync(p));
}

// How long `work` takes until `done()` is true, and the longest time in it that nothing else could run.
async function time(work, done) {
  await pause(30);
  let longest = 0;
  let last = performance.now();
  let on = true;
  const beat = () => { const now = performance.now(); longest = Math.max(longest, now - last); last = now; if (on) setImmediate(beat); };
  setImmediate(beat);
  const start = performance.now();
  await work();
  while (!done()) {
    if (performance.now() - start > 60000) throw new Error('Waited a minute');
    await new Promise(next => setImmediate(next));
  }
  const took = performance.now() - start;
  await new Promise(next => setImmediate(next));
  beat();
  on = false;
  return { took, longest };
}

function start(folder) {
  Object.assign(state, { config: { folder }, watchers: [], configListeners: [], editorListeners: [], editor: null });
  ext.activate({ extensionUri: { fsPath: path.join(__dirname, '..') }, subscriptions: [], workspaceState: { get: (key, other) => other, update() {} } });
  return fakeView();
}

async function main() {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'many-sheets-'));
  let browser;
  const rows = new Map();
  const add = (what, { took, longest, page }) => {
    const row = rows.get(what) || { took: [], longest: [], page: [] };
    row.took.push(took);
    row.longest.push(longest);
    if (page !== undefined) row.page.push(page);
    rows.set(what, row);
  };
  try {
    const names = makeFolder(folder, { count, other: 10000 });
    const chrome = findChrome();
    let chromium;
    try { ({ chromium } = require('../test/vscode/node_modules/playwright-core')); } catch { /* said below */ }
    if (chrome && chromium) browser = await chromium.launch({ executablePath: chrome });
    else console.log(`Without the page: ${chrome ? 'run npm ci --prefix test/vscode first' : 'no Chrome found, set CHROME_PATH'}\n`);

    for (let run = 0; run < RUNS; run++) {
      const view = start(folder);
      const results = () => view.posted.filter(m => m.command === 'results');
      const shown = await time(() => state.provider.resolveWebviewView(view), () => view.webview.html);
      let page;
      if (browser) {
        page = await browser.newPage({ viewport: { width: 500, height: 900 } });
        const problems = [];
        page.on('pageerror', e => problems.push(e.message));
        const vsCode = '<script>window.acquireVsCodeApi = () => ({ postMessage() {}, getState() {}, setState() {} });</script>';
        const begin = performance.now();
        await page.setContent(view.webview.html.replace('<head>', `<head>${vsCode}`));
        await page.evaluate(() => document.body.offsetHeight);
        shown.page = performance.now() - begin;
        if (problems.length) throw new Error(`The page's script failed: ${problems}`);
      }
      add('Show the panel', shown);

      // The time the page takes for a message, until it is laid out.
      const inPage = msg => page && page.evaluate(m => {
        if (m.query) document.getElementById('search').value = m.query;
        const begin = performance.now();
        if (m.command === 'results') document.getElementById('results').innerHTML = '';
        window.dispatchEvent(new MessageEvent('message', { data: m }));
        document.body.offsetHeight;
        const took = performance.now() - begin;
        if (m.command === 'results' && !document.getElementById('results').children.length) throw new Error('No results on the page');
        return took;
      }, msg);
      const search = async query => {
        const before = results().length;
        const spent = await time(() => view.send({ command: 'search', query }), () => results().slice(before).some(m => m.query === query));
        return { ...spent, page: await inPage(results().at(-1)) };
      };
      add('First search', await search(TYPED[0]));
      for (const query of TYPED) add(`Then type "${query}"`, await search(query));
      add('Search for nothing there', await search('zebra'));

      const content = () => view.posted.filter(m => m.command === 'content').at(-1);
      const big = names[2];
      const opened = await time(() => view.send({ command: 'load', file: big }), () => content()?.file === big);
      add('Open a sheet of 2.7 MB', { ...opened, page: await inPage(content()) });
      view.send({ command: 'load', file: names[0] });

      const changed = path.join(folder, names[17]);
      fs.appendFileSync(changed, '\nzebra\n');
      const [watcher] = state.watchers.slice(-1);
      const uri = file => ({ scheme: 'file', path: file.replaceAll(path.sep, '/'), fsPath: file });
      view.webview.html = '';
      add('A sheet changes (0.3 s of it is waiting for more)', await time(() => watcher.onDidChange.fire(uri(changed)), () => view.webview.html));
      add('Search after that change', await search('zebra'));

      // An install in node_modules, or git at work.
      const others = Array.from({ length: 10000 }, (_, i) => uri(path.join(folder, i % 2 ? `node_modules/p/${i}.md` : `.git/objects/${i}`)));
      view.webview.html = 'the same';
      add('10,000 changes in node_modules and .git', await time(() => others.forEach(u => watcher.onDidCreate.fire(u)), () => true));
      await pause(400);
      if (view.webview.html !== 'the same') throw new Error('It drew the panel again for a change that can\'t matter');
      if (page) await page.close();
    }
  } finally {
    if (browser) await browser.close();
    fs.rmSync(folder, { recursive: true, force: true });
  }
  console.log(`${count} sheets. Milliseconds, the middle of ${RUNS} runs. ${os.cpus()[0].model.trim()}, ${os.platform()}, Node ${process.versions.node}\n`);
  console.log('| What | Extension | of that, in one go | Page |\n| --- | ---: | ---: | ---: |');
  const ms = list => (list.length ? Math.round(middle(list)) : '');
  for (const [what, r] of rows) console.log(`| ${what} | ${ms(r.took)} | ${ms(r.longest)} | ${ms(r.page)} |`);
}

main().then(() => process.exit(0), e => { console.error(e); process.exit(1); });
