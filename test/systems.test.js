// What differs between Linux, Windows and macOS: drives, capitals, accents, backslashes, line endings, and a
// folder that goes away. Runs on all three in CI.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { vscode, state, fakeView } = require('./vscode-mock');
const ext = require('../src/extension');

const onWindows = process.platform === 'win32';
const made = [];
test.after(() => made.forEach(dir => fs.rmSync(dir, { recursive: true, force: true })));

function open(files, { under = os.tmpdir(), name = 'sheets', config = {} } = {}) {
  const root = fs.mkdtempSync(path.join(under, 'cheatsheets-systems-'));
  made.push(root);
  const dir = path.join(root, name);
  fs.mkdirSync(dir);
  for (const [file, body] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
    fs.writeFileSync(path.join(dir, file), body);
  }
  Object.assign(state, {
    config: { folder: dir, ...config }, workspaceFolders: null, watchers: [], configListeners: [], editor: null, editorListeners: [],
    opened: [], errors: [], warnings: [], typed: undefined, clipboard: '', remoteRoot: null
  });
  ext.activate({ extensionUri: { fsPath: path.join(__dirname, '..') }, subscriptions: [], workspaceState: { get: (_, fallback) => fallback, update: async () => {} } });
  const view = fakeView();
  state.provider.resolveWebviewView(view);
  const link = href => { view.send({ command: 'openLink', href }); return view.posted.at(-1); };
  return { dir, view, link };
}
const listed = view => [...view.webview.html.matchAll(/<button class="file-item[^"]*" data-file="([^"]*)"/g)].map(m => m[1]);
const shown = () => state.provider._active;
const until = async (check, what) => {
  for (let i = 0; i < 1200; i++) { if (check()) return; await new Promise(done => setTimeout(done, 5)); }
  assert.fail(`never happened: ${what}`);
};
// VS Code's own way to write a path on Windows: the drive in small letters.
const asEditor = file => ({ document: { uri: vscode.Uri.file(onWindows ? file[0].toLowerCase() + file.slice(1) : file), languageId: 'markdown' } });

async function everythingWorks({ dir, view, link }) {
  assert.deepStrictEqual(listed(view), ['a.md', 'markdown.md', 'work/b.md']);
  assert.strictEqual(link('work/b.md').file, 'work/b.md');
  view.send({ command: 'image', file: 'work/b.md', src: '../k.png' });
  assert.match(view.posted.at(-1).url, /^data:image\/png;base64,/);
  view.send({ command: 'search', query: 'walrus' });
  assert.match(view.posted.at(-1).html, /data-file="a\.md"/);
  // The sheet itself, not the one about Markdown; and a file elsewhere is no sheet.
  state.provider.follow(asEditor(path.join(dir, 'a.md')));
  assert.strictEqual(shown(), 'a.md');
  state.provider.follow(asEditor(path.join(os.tmpdir(), 'a.md')));
  assert.strictEqual(shown(), 'markdown.md');
  state.typed = 'new';
  await state.commands['cheatsheets.new']();
  assert.deepStrictEqual([fs.readFileSync(path.join(dir, 'new.md'), 'utf8'), state.errors], ['# new\n\n', []]);
  fs.writeFileSync(path.join(dir, 'work', 'c.md'), '# C');
  state.watchers.at(-1).onDidCreate.fire(asEditor(path.join(dir, 'work', 'c.md')).document.uri);
  await until(() => listed(view).includes('work/c.md'), 'the added sheet is listed');
}
const FILES = { 'a.md': 'A walrus', 'markdown.md': '# About Markdown', 'work/b.md': '# B', 'k.png': 'x' };

test('a folder with spaces and accents in its path', () => everythingWorks(open(FILES, { name: 'Mis Chuletas é 夜 100%', config: { followEditor: true } })));

test('a folder on another drive than the temporary files', { skip: !onWindows }, t => {
  const under = path.join(__dirname, '..');
  if (path.parse(under).root.toLowerCase() === path.parse(os.tmpdir()).root.toLowerCase()) return t.skip('there is one drive here');
  return everythingWorks(open(FILES, { under, config: { followEditor: true } }));
});

test('a link between sheets written with backslashes', () => {
  const { view, link } = open({ 'a.md': '[b](work\\b.md) [up](.\\work\\c%20d.md#top)', 'work/b.md': '# B', 'work/c d.md': '[a](..\\a.md)' });
  const [b, cd] = [...view.webview.html.matchAll(/<a href="([^"#][^"]*)">/g)].map(m => m[1]);
  assert.strictEqual(link(b).file, 'work/b.md');
  link('..\\a.md');
  assert.strictEqual(link(cd).file, 'work/c d.md');
  assert.strictEqual(link('..\\a.md').file, 'a.md');
  assert.match(link('..\\..\\a.md').text, /outside your cheatsheets folder/);
});

test('a sheet with Windows line endings looks the same as one without', async () => {
  const text = '# Keys\n\nOne\ntwo  \nthree\n\n| Key | Does |\n|---|---|\n| `q` | quits |\n\n- [x] done\n- [ ] todo\n\n```bash\nls -la\n# list\n```\n\n    indented\n';
  const { view } = open({ 'a.md': text, 'b.md': text.replace(/\n/g, '\r\n') });
  const [a, b] = ['a.md', 'b.md'].map(file => { view.send({ command: 'load', file }); return view.posted.at(-1).html; });
  assert.strictEqual(b, a);
  view.send({ command: 'search', query: 'one two' });
  assert.strictEqual(view.posted.at(-1).html.match(/data-file=/g).length, 2);
});

// Windows and macOS usually take Git.md and git.md for one file, and macOS also the two ways to write é.
for (const [what, file, other] of [['capitals', 'Git Notes.md', 'git notes.md'], ['accents', 'caf\u00e9.md', 'cafe\u0301.md']]) {
  test(`a name that differs only by ${what} opens the same sheet where the system sees one file`, async () => {
    const { dir, view, link } = open({ 'a.md': '# A', [file]: '# It', 'markdown.md': '# M' }, { config: { followEditor: true } });
    const oneFile = fs.existsSync(path.join(dir, other));
    const answer = link(encodeURIComponent(other));
    if (oneFile) {
      assert.deepStrictEqual([answer.command, answer.file, shown()], ['content', file, file]);
      assert.deepStrictEqual(link(`${encodeURIComponent(other)}#it`), { command: 'goTo', fragment: 'it' });
      view.send({ command: 'load', file: 'a.md' });
      state.provider.follow(asEditor(path.join(dir, other)));
      assert.strictEqual(shown(), file);
      if (what === 'capitals') {
        view.send({ command: 'load', file: 'a.md' });
        state.provider.follow(asEditor(path.join(path.dirname(dir), 'SHEETS', file)));
        assert.strictEqual(shown(), file, 'the folder itself in other capitals');
      }
      state.typed = other.replace('.md', '');
      await state.commands['cheatsheets.new']();
      assert.match(state.errors[0], /already/);
      assert.strictEqual(fs.readFileSync(path.join(dir, file), 'utf8'), '# It');
    } else {
      assert.deepStrictEqual(answer, { command: 'notice', text: `There is no sheet called ${other}` });
      fs.writeFileSync(path.join(dir, other), '# Another');
      state.commands['cheatsheets.refresh']();
      assert.match(link(encodeURIComponent(other)).html, /Another/);
      assert.match(link(encodeURIComponent(file)).html, /It/);
    }
  });
}

test('a folder that is removed while it is open, and comes back', async () => {
  const { dir, view, link } = open({ 'a.md': '# A', 'work/b.md': '# B' });
  link('work/b.md');
  fs.rmSync(dir, { recursive: true });
  state.watchers.at(-1).onDidDelete.fire(asEditor(dir).document.uri);
  await until(() => view.webview.html.includes('No .md or .html files found in'), 'the panel says the folder is empty');
  view.send({ command: 'load', file: 'a.md' });
  await state.commands['cheatsheets.edit']();
  assert.deepStrictEqual(state.opened, []);
  fs.mkdirSync(dir);
  fs.writeFileSync(path.join(dir, 'a.md'), '# Back');
  // Nothing reports it: on Windows, VS Code's watcher stops when the folder goes.
  const watchers = state.watchers.length;
  await until(() => view.webview.html.includes('<h1>Back</h1>'), 'the sheet is back');
  assert.strictEqual(state.watchers.length, watchers + 1);
  assert.strictEqual(state.watchers.at(-2).disposed, true);
  state.commands['cheatsheets.refresh']();
  await until(() => state.provider._returnTimer === null, 'it stops looking');
});
