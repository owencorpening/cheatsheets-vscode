// A remote window (SSH, WSL, container): the extension runs on this computer, and the open project is on the
// remote machine, behind vscode.workspace.fs.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { vscode, state, fakeView, fakeEditor, fakeTerminal } = require('./vscode-mock');
const ext = require('../src/extension');

function write(root, files) {
  for (const [name, body] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(root, name)), { recursive: true });
    fs.writeFileSync(path.join(root, name), body);
  }
}
const until = async (check, what) => {
  for (let i = 0; i < 400; i++) { if (check()) return; await new Promise(done => setTimeout(done, 5)); }
  assert.fail(`never happened: ${what || check}`);
};
const listed = view => [...view.webview.html.matchAll(/<button class="file-item[^"]*" data-file="([^"]*)"/g)].map(m => m[1]);
const lastContent = view => view.posted.filter(m => m.command === 'content').at(-1);

// remote: files on the remote machine, by full path. local: files in a cheatsheets folder on this computer.
async function setup({ remote = {}, local, config = {}, project = '/home/me/project', editor = null, stored = {} }) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cheatsheets-remote-'));
  const dir = local && fs.mkdtempSync(path.join(os.tmpdir(), 'cheatsheets-local-'));
  fs.mkdirSync(path.join(root, project), { recursive: true });
  write(root, remote);
  if (local) write(dir, local);
  Object.assign(state, {
    config: { folder: dir || '', ...config }, workspaceFolders: [{ uri: vscode.Uri.remote(project) }], executed: [], watchers: [],
    configListeners: [], clipboard: '', editor, terminal: null, newTerminals: [], warnings: [], answer: undefined, editorListeners: [],
    remoteRoot: root, remoteDown: false, remoteReads: 0
  });
  const workspaceState = {
    get: (key, fallback) => (key in stored ? stored[key] : fallback),
    update(key, value) { if (value === undefined) delete stored[key]; else stored[key] = value; return Promise.resolve(); }
  };
  ext.activate({ extensionUri: { fsPath: path.join(__dirname, '..') }, subscriptions: [], workspaceState });
  const view = fakeView();
  state.provider.resolveWebviewView(view);
  await until(() => view.webview.html, 'the panel is drawn');
  return { root, dir, view, stored };
}

test('the extension runs on the user\'s own computer when it can', () => {
  assert.deepStrictEqual(require('../package.json').extensionKind, ['ui', 'workspace']);
});

test('a folder on this computer shows the same sheets in a local and a remote window', async () => {
  const { view } = await setup({ local: { 'git.md': '# Git', 'work/k8s.md': '# K' }, remote: { '/home/me/project/README.md': '# No' } });
  const remote = view.webview.html;
  assert.deepStrictEqual(listed(view), ['git.md', 'work/k8s.md']);
  assert.strictEqual(state.remoteReads, 0, 'nothing is read from the remote machine');
  state.workspaceFolders = null;
  state.provider.refresh();
  assert.strictEqual(view.webview.html, remote);
});

test('with no folder set, the open project on the remote machine is used', async () => {
  const { view } = await setup({ remote: {
    '/home/me/project/b.md': '# Bee', '/home/me/project/a.html': '<p>hi</p>', '/home/me/project/docs/z.md': '# Zed\n\nneedle',
    '/home/me/project/node_modules/x.md': 'x', '/home/me/project/.git/x.md': 'x', '/home/me/project/a.txt': 'x'
  } });
  assert.deepStrictEqual(listed(view), ['a.html', 'b.md', 'docs/z.md']);
  assert.match(view.webview.html, /<iframe srcdoc="<p>hi<\/p>"/);
  view.send({ command: 'load', file: 'docs/z.md' });
  await until(() => lastContent(view));
  assert.match(lastContent(view).html, /<h1>Zed<\/h1>/);
  view.send({ command: 'search', query: 'needle' });
  await until(() => view.posted.some(m => m.command === 'results'));
  assert.match(view.posted.find(m => m.command === 'results').html, /data-file="docs\/z\.md" data-count="1"/);
});

test('a set folder that is only on the remote machine is read there', async () => {
  const { view } = await setup({ config: { folder: '/srv/no-such-local-folder/sheets' }, remote: { '/srv/no-such-local-folder/sheets/r.md': '# R' } });
  assert.deepStrictEqual(listed(view), ['r.md']);
  assert.strictEqual(state.watchers.at(-1).pattern.base.toString(), 'vscode-remote://ssh-remote+box/srv/no-such-local-folder/sheets');
  // Nowhere at all: the panel says where it looked.
  state.config.folder = '/srv/nowhere';
  state.provider.refresh();
  await until(() => /nowhere/.test(view.webview.html));
  assert.match(view.webview.html, /<code>\/srv\/nowhere<\/code><br>This path isn't on your computer, so it was looked for on the remote machine/);
});

test('"~" is this computer\'s home folder, and Windows paths are kept as they are', () => {
  const { findStore, LocalStore, RemoteStore } = require('../src/store');
  const remote = [{ uri: vscode.Uri.remote('/home/me/project') }];
  for (const folders of [null, remote]) {
    assert.strictEqual(findStore('~/no-such-sheets', folders).folder, path.join(os.homedir(), 'no-such-sheets'));
    assert.strictEqual(findStore('~', folders).folder, path.join(os.homedir()));
  }
  assert.ok(findStore('C:\\Users\\me\\sheets', null) instanceof LocalStore);
  assert.strictEqual(findStore('C:\\Users\\me\\sheets', null).folder, 'C:\\Users\\me\\sheets');
  const onWindowsRemote = findStore('Q:\\no\\sheets', remote);
  assert.ok(onWindowsRemote instanceof RemoteStore);
  assert.strictEqual(onWindowsRemote.uri.path, '/Q:/no/sheets');
  // Only a remote window looks anywhere else.
  assert.ok(findStore('/srv/nowhere', null) instanceof LocalStore);
});

test('changes on the remote machine update the panel', async () => {
  const { root, view } = await setup({ remote: { '/home/me/project/a.md': '# One' } });
  const watcher = state.watchers.at(-1);
  assert.strictEqual(watcher.pattern.pattern, '**');
  const at = name => vscode.Uri.remote(`/home/me/project/${name}`);
  write(root, { '/home/me/project/a.md': '# Two' });
  watcher.onDidChange.fire(at('a.md'));
  await until(() => /<h1>Two<\/h1>/.test(view.webview.html));
  write(root, { '/home/me/project/sub/b.md': '# B' });
  watcher.onDidCreate.fire(at('sub'));
  await until(() => listed(view).includes('sub/b.md'));
  fs.rmSync(path.join(root, '/home/me/project/sub'), { recursive: true });
  watcher.onDidDelete.fire(at('sub'));
  await until(() => !listed(view).includes('sub/b.md'));
  const before = view.webview.html = `${view.webview.html}<!-- same -->`;
  watcher.onDidCreate.fire(at('node_modules/x/readme.md'));
  watcher.onDidCreate.fire(at('main.py'));
  await new Promise(done => setTimeout(done, 400));
  assert.strictEqual(view.webview.html, before, 'other files do not redraw it');
});

test('nothing outside a remote folder can be listed or opened, by name or by link', { skip: process.platform === 'win32' }, async () => {
  const { root, view } = await setup({ remote: { '/home/me/project/ok.md': '# ok', '/home/me/project/dir/in.md': '# in', '/home/me/secret.md': 'SECRET', '/home/me/private/p.md': 'SECRET' } });
  const project = path.join(root, '/home/me/project');
  fs.symlinkSync('../secret.md', path.join(project, 'leak.md'));
  fs.symlinkSync('../private', path.join(project, 'linked'));
  state.provider.refresh();
  await new Promise(done => setTimeout(done, 50));
  assert.deepStrictEqual(listed(view), ['ok.md', 'dir/in.md']);
  // A listed sheet, or its folder, is swapped for a link before the panel hears of it.
  fs.rmSync(path.join(project, 'dir'), { recursive: true });
  fs.symlinkSync('../private', path.join(project, 'dir'));
  fs.writeFileSync(path.join(root, '/home/me/private/in.md'), 'SECRET');
  for (const file of ['leak.md', 'linked/p.md', 'dir/in.md', '../secret.md', '/home/me/secret.md', 'dir/../../secret.md', '', null, 7]) view.send({ command: 'load', file });
  view.send({ command: 'search', query: 'secret' });
  await until(() => view.posted.some(m => m.command === 'results'));
  await new Promise(done => setTimeout(done, 50));
  assert.strictEqual(lastContent(view), undefined);
  assert.doesNotMatch(JSON.stringify(view.posted), /SECRET/);
});

test('a lost connection keeps the list, and the panel recovers', async () => {
  const { view } = await setup({ remote: { '/home/me/project/a.md': '# A', '/home/me/project/b.md': '# B' }, stored: { pinnedSheet: 'b.md' }, config: { folder: '', followEditor: true } });
  state.remoteDown = true;
  state.provider.refresh();
  await until(() => /Could not read file/.test(view.webview.html));
  assert.deepStrictEqual(listed(view), ['a.md', 'b.md']);
  state.remoteDown = false;
  state.provider.refresh();
  await until(() => /<h1>B<\/h1>/.test(view.webview.html), 'the pinned sheet is back');
});

test('the last sheet clicked wins, however slowly the others arrive', async () => {
  const files = Object.fromEntries(['a', 'b', 'c', 'd'].map(n => [`/home/me/project/${n}.md`, `# ${n}`]));
  const { view } = await setup({ remote: files });
  for (const file of ['b.md', 'c.md', 'd.md']) view.send({ command: 'load', file });
  await until(() => lastContent(view));
  await new Promise(done => setTimeout(done, 50));
  assert.deepStrictEqual(view.posted.filter(m => m.command === 'content').map(m => m.file), ['d.md']);
});

test('following the editor and the pin work with remote sheets, and kept state is used', async () => {
  const python = { document: { languageId: 'python', uri: vscode.Uri.remote('/home/me/project/x.py') } };
  const shell = { document: { languageId: 'shellscript', uri: vscode.Uri.remote('/home/me/project/x.sh') } };
  const remote = { '/home/me/project/a.md': '# A', '/home/me/project/python.md': '# Py', '/home/me/project/shellscript.md': '# Sh' };
  const { view, stored } = await setup({ remote, editor: python, config: { folder: '', followEditor: true }, stored: { collapsedFolders: ['x'] } });
  assert.match(view.webview.html, /<h1>Py<\/h1>/);
  state.editor = shell;
  state.editorListeners.forEach(fn => fn(shell));
  await until(() => lastContent(view)?.file === 'shellscript.md');
  state.commands['cheatsheets.togglePin']();
  assert.strictEqual(stored.pinnedSheet, 'shellscript.md');
  state.editorListeners.forEach(fn => fn(python));
  await new Promise(done => setTimeout(done, 30));
  assert.strictEqual(lastContent(view).file, 'shellscript.md');
  assert.deepStrictEqual(stored.collapsedFolders, ['x']);
});

test('the code block buttons act on the window the user is looking at', async () => {
  const { view } = await setup({ local: { 'a.md': '```sh\nls\n```' } });
  state.terminal = fakeTerminal();
  view.send({ command: 'sendCode', text: 'ls' });
  await until(() => state.terminal.sent.length);
  assert.deepStrictEqual(state.terminal.sent, [['ls', false]]);
  assert.strictEqual(state.newTerminals.length, 0);
  state.editor = fakeEditor('ab', [1, 1]);
  view.send({ command: 'insertCode', text: 'X' });
  await until(() => state.editor.text === 'aXb');
});

test('1,000 remote sheets are read once for a search, and only looked at after that', async () => {
  const files = {};
  for (let i = 0; i < 1000; i++) files[`/home/me/project/d${i % 50}/s${i}.md`] = `# S${i}\n\nword${i}`;
  const { view } = await setup({ remote: files });
  const search = async query => {
    const n = view.posted.length;
    const reads = state.remoteReads;
    view.send({ command: 'search', query });
    await until(() => view.posted.slice(n).some(m => m.command === 'results' && m.query === query));
    return state.remoteReads - reads;
  };
  const first = await search('word999');
  assert.match(view.posted.at(-1).html, /s999\.md/);
  assert.ok(await search('word99') < first / 2);
  // Fast typing shares one read, and only the last search is answered.
  const n = view.posted.length;
  const reads = state.remoteReads;
  for (const query of ['w', 'wo', 'wor', 'word1']) view.send({ command: 'search', query });
  await until(() => view.posted.length > n);
  assert.deepStrictEqual(view.posted.slice(n).map(m => m.query), ['word1']);
  assert.ok(state.remoteReads - reads <= 1000);
});
