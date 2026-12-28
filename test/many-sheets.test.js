// A folder with many sheets. Nothing here is timed: how much is read, and how much in one go, is the same on every
// computer. scripts/measure-many-sheets.js has the times, and docs/many-sheets.md the results.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { state, fakeView } = require('./vscode-mock');
const { makeFolder } = require('./many-sheets');
const ext = require('../src/extension');
const { marked } = require('../media/marked.cjs');
const { htmlToText, markdownPieces } = require('../src/search');

function open(t, options) {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'cheatsheets-'));
  t.after(() => fs.rmSync(folder, { recursive: true, force: true }));
  const names = makeFolder(folder, options);
  Object.assign(state, { config: { folder }, workspaceFolders: null, watchers: [], configListeners: [], editorListeners: [], editor: null });
  ext.activate({ extensionUri: { fsPath: path.join(__dirname, '..') }, subscriptions: [], workspaceState: { get: (key, other) => other, update() {} } });
  const view = fakeView();
  // Every sheet and folder read from here on, and how much text at most without a break for other extensions.
  const seen = { files: [], dirs: [], most: 0 };
  let now = 0;
  const { readFileSync, readdirSync } = fs;
  t.mock.method(fs, 'readFileSync', (file, ...rest) => {
    const text = readFileSync(file, ...rest);
    if (String(file).startsWith(folder)) {
      seen.files.push(path.relative(folder, file).split(path.sep).join('/'));
      if (!now) setImmediate(() => { now = 0; });
      now += text.length;
      seen.most = Math.max(seen.most, now);
    }
    return text;
  });
  t.mock.method(fs, 'readdirSync', (dir, ...rest) => {
    if (String(dir).startsWith(folder)) seen.dirs.push(path.relative(folder, dir));
    return readdirSync(dir, ...rest);
  });
  state.provider.resolveWebviewView(view);
  const results = query => view.posted.filter(m => m.command === 'results' && m.query === query);
  const search = async query => {
    const had = results(query).length;
    view.send({ command: 'search', query });
    while (results(query).length === had) await new Promise(next => setImmediate(next));
    return results(query).at(-1).html;
  };
  const take = () => { const { files, dirs, most } = seen; Object.assign(seen, { files: [], dirs: [], most: 0 }); return { files, dirs, most }; };
  return { folder, names, view, results, search, take };
}
const uri = file => ({ scheme: 'file', path: file.split(path.sep).join('/'), fsPath: file });
const settle = () => new Promise(done => setTimeout(done, 400));

test('showing 1,000 sheets reads one of them, and never looks in node_modules or .git', t => {
  const { view, names, take } = open(t, { big: 0, other: 50 });
  assert.equal((view.webview.html.match(/data-file="/g) || []).length, 1000);
  const { files, dirs } = take();
  assert.deepEqual(files, [names[0]]);
  assert.deepEqual(dirs.filter(dir => /node_modules|\.git/.test(dir)), []);
  assert.equal(new Set(dirs).size, dirs.length);
});

test('the first search reads each sheet once, with breaks; typing on reads none; after a change only that sheet', async t => {
  const { view, folder, names, results, search, take } = open(t, { big: 0 });
  take();
  // Three keys while the sheets are being read.
  view.send({ command: 'search', query: 'c' });
  assert.equal(results('c').length, 0, 'the first slice is not the whole folder');
  view.send({ command: 'search', query: 'co' });
  assert.match(await search('com'), /class="file-item result/);
  const first = take();
  assert.deepEqual(first.files.toSorted(), names.toSorted());
  assert.ok(first.most < 300000, `${first.most} characters in one go`);
  assert.deepEqual([results('c').length, results('co').length], [0, 0], 'only the last search is answered');

  for (const query of ['comm', 'commit', 'nothing like this']) await search(query);
  assert.deepEqual(take(), { files: [], dirs: [], most: 0 });

  fs.appendFileSync(path.join(folder, names[17]), '\nzebra\n');
  state.watchers.at(-1).onDidChange.fire(uri(path.join(folder, names[17])));
  await settle();
  assert.deepEqual(take().files, [names[0]], 'the redrawn panel shows the open sheet');
  assert.match(await search('zebra'), new RegExp(`data-file="${names[17]}"`));
  assert.deepEqual(take().files, [names[17]]);
});

test('changes in node_modules and .git cause no work', async t => {
  const { view, folder, take } = open(t, { count: 20, big: 0, other: 20 });
  take();
  view.webview.html = 'as it was';
  const [watcher] = state.watchers;
  for (let i = 0; i < 1000; i++) {
    for (const name of [`node_modules/p/${i}.md`, `.git/objects/${i}`, `work/node_modules/p/${i}.html`]) {
      for (const event of ['onDidCreate', 'onDidChange', 'onDidDelete']) watcher[event].fire(uri(path.join(folder, name)));
    }
  }
  await settle();
  assert.deepEqual(take(), { files: [], dirs: [], most: 0 });
  assert.equal(view.webview.html, 'as it was');
});

test('a sheet added, and one changed, while the first search still reads are found', async t => {
  const { folder, names, results, view } = open(t, { count: 400, big: 0 });
  view.send({ command: 'search', query: 'zebra' });
  assert.equal(results('zebra').length, 0);
  fs.appendFileSync(path.join(folder, names[0]), '\nzebra\n');
  fs.writeFileSync(path.join(folder, 'new.md'), 'zebra');
  state.provider.refresh();
  while (!results('zebra').length) await new Promise(next => setImmediate(next));
  assert.deepEqual([...results('zebra').at(-1).html.matchAll(/data-file="([^"]*)"/g)].map(m => m[1]), ['new.md', names[0]].toSorted());
});

test('another folder chosen while the first search still reads: nothing of the old one is shown', async t => {
  const { results, view, take } = open(t, { count: 400, big: 0 });
  view.send({ command: 'search', query: 'c' });
  const other = fs.mkdtempSync(path.join(os.tmpdir(), 'cheatsheets-'));
  t.after(() => fs.rmSync(other, { recursive: true, force: true }));
  fs.writeFileSync(path.join(other, 'cat.md'), 'cat');
  state.config.folder = other;
  state.provider.refresh();
  view.send({ command: 'search', query: 'c' }); // the redrawn page asks again
  await settle();
  assert.equal(results('c').length, 1);
  assert.match(results('c')[0].html, /cat\.md/);
  assert.ok(take().files.length < 400);
});

test('the panel says so when reading takes a while', async t => {
  const { view, results } = open(t, { count: 400, big: 0 });
  t.mock.timers.enable({ apis: ['setTimeout'] });
  view.send({ command: 'search', query: 'c' });
  t.mock.timers.tick(300);
  assert.deepEqual(view.posted, [{ command: 'reading' }]);
  while (!results('c').length) await new Promise(next => setImmediate(next));
  view.send({ command: 'search', query: 'co' });
  t.mock.timers.tick(1000);
  assert.equal(view.posted.filter(m => m.command === 'reading').length, 1);
});

test('a very big sheet is read in pieces, with the same text', t => {
  const { folder, names } = open(t, { count: 3, big: 1 });
  const text = raw => htmlToText(marked.parse(raw, { gfm: true }));
  const raw = fs.readFileSync(path.join(folder, names[1]), 'utf8');
  const pieces = markdownPieces(raw);
  assert.ok(pieces.length > 10 && Math.max(...pieces.map(p => p.length)) < 150000);
  assert.equal(pieces.join(''), raw);
  assert.equal(pieces.map(text).join(''), text(raw));
  // Not inside a code block or a comment, however long.
  const lines = '# not a heading\n'.repeat(20000);
  for (const held of [`\`\`\`\`sh\n\`\`\`\n${lines}\`\`\`\`\n`, `~~~\n\`\`\`\n${lines}~~~\n`, `<!--\n${lines}-->\n`]) {
    const [first, ...rest] = markdownPieces(`${held}# Next\n${'x\n'.repeat(60000)}`);
    assert.equal(first, held);
    assert.ok(rest[0].startsWith('# Next'));
  }
  assert.equal(markdownPieces('# a\n# b\n').length, 1);
});
