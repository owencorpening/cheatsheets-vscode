// Edit, New Sheet and Choose Folder, in a local window and in a remote one.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { vscode, state, fakeView } = require('./vscode-mock');
const ext = require('../src/extension');

const pkg = require('../package.json');
const tick = (ms = 0) => new Promise(done => setTimeout(done, ms));
const run = id => state.commands[`cheatsheets.${id}`]();
const temp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'cheatsheets-edit-'));
const read = (dir, name) => fs.readFileSync(path.join(dir, name), 'utf8');
const listed = view => [...view.webview.html.matchAll(/<button class="file-item[^"]*" data-file="([^"]*)"/g)].map(m => m[1]);
const active = view => view.webview.html.match(/class="file-item active" data-file="([^"]*)"/)?.[1];

function write(dir, files) {
  for (const [name, body] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
    fs.writeFileSync(path.join(dir, name), body);
  }
}

// files: the cheatsheets folder on this computer. null: no folder is set. remote: a remote window, with these files.
async function setup(files, { config = {}, stored = {}, remote, open = true, kind } = {}) {
  const dir = files && temp();
  if (files) write(dir, files);
  const root = remote ? temp() : null;
  if (remote) write(root, { '/home/me/project/.keep': '', ...remote });
  Object.assign(state, {
    config: { folder: dir || '', ...config }, workspaceFolders: remote ? [{ uri: vscode.Uri.remote('/home/me/project') }] : null,
    executed: [], watchers: [], configListeners: [], editorListeners: [], editor: null, warnings: [], answer: undefined,
    typed: undefined, inputs: [], picked: undefined, pickers: [], errors: [], infos: [], opened: [], saved: [], workspaceValue: undefined,
    remoteRoot: root, remoteDown: false, remoteReads: 0
  });
  const workspaceState = {
    get: (key, fallback) => (key in stored ? stored[key] : fallback),
    update(key, value) { if (value === undefined) delete stored[key]; else stored[key] = value; return Promise.resolve(); }
  };
  ext.activate({ extensionUri: { fsPath: path.join(__dirname, '..') }, subscriptions: [], workspaceState, extension: { extensionKind: kind } });
  const view = fakeView();
  if (open) state.provider.resolveWebviewView(view);
  for (let i = 0; open && !view.webview.html && i < 200; i++) await tick(5);
  return { dir, root, view, stored };
}

test('back and all three are commands, with buttons in the panel\'s title bar', () => {
  const ids = ['cheatsheets.back', 'cheatsheets.edit', 'cheatsheets.new', 'cheatsheets.chooseFolder'];
  for (const id of ids) assert.ok(pkg.contributes.commands.find(c => c.command === id && c.category === 'Cheatsheets' && c.icon));
  assert.deepStrictEqual(pkg.contributes.menus['view/title'].map(m => m.command), ids);
});

// ---- Edit ----

test('edit opens the current sheet, Markdown or HTML, and saving it refreshes the panel', async () => {
  const { dir, view } = await setup({ 'a.md': '# A', 'work/b.html': '<p>b</p>' });
  await run('edit');
  view.send({ command: 'load', file: 'work/b.html' });
  await run('edit');
  assert.deepStrictEqual(state.opened, ['a.md', 'work/b.html'].map(f => [vscode.Uri.file(path.join(dir, f)).toString(), { preview: false }]));
  write(dir, { 'work/b.html': '<p>new text</p>' });
  state.watchers.at(-1).onDidChange.fire(vscode.Uri.file(path.join(dir, 'work/b.html')));
  await tick(400);
  assert.match(view.webview.html, /new text/);
  assert.strictEqual(active(view), 'work/b.html');
});

test('edit says so when there is no sheet to edit', async () => {
  await setup({ 'a.md': '# A' }, { open: false });
  await run('edit');
  assert.match(state.infos[0], /Open a cheatsheet/);
  const { dir } = await setup({ 'a.md': '# A' });
  fs.rmSync(path.join(dir, 'a.md'));
  await run('edit');
  assert.match(state.errors[0], /a\.md is no longer/);
  await setup(null);
  await run('edit');
  assert.match(state.warnings[0][0], /No cheatsheets folder/);
  assert.deepStrictEqual(state.opened, []);
});

test('while following the editor, a sheet being edited shows itself, not the Markdown sheet', async () => {
  const { view } = await setup({ 'git.md': '# Git', 'markdown.md': '# M', 'python.md': '# P' }, { config: { followEditor: true } });
  const shown = () => view.posted.filter(m => m.command === 'content').at(-1)?.file;
  await run('edit');
  assert.strictEqual(shown(), undefined, 'git.md stays');
  const sheet = state.editor;
  state.editorListeners.forEach(fn => fn({ document: { languageId: 'python', uri: vscode.Uri.file('/x/a.py') } }));
  assert.strictEqual(shown(), 'python.md');
  state.editorListeners.forEach(fn => fn(sheet));
  assert.strictEqual(shown(), 'git.md');
  state.editorListeners.forEach(fn => fn({ document: { languageId: 'markdown', uri: vscode.Uri.file('/x/git.md') } }));
  assert.strictEqual(shown(), 'markdown.md', 'another file with the same name is not the sheet');
});

// ---- New sheet ----

test('a new sheet gets a heading, is selected and opens for editing', async () => {
  const { dir, view } = await setup({ 'a.md': '# A' });
  view.send({ command: 'search', query: 'A' });
  state.typed = ' docker.MD ';
  await run('new');
  assert.strictEqual(read(dir, 'docker.md'), '# docker\n\n');
  assert.deepStrictEqual(listed(view), ['a.md', 'docker.md']);
  assert.strictEqual(active(view), 'docker.md');
  assert.match(view.webview.html, /id="search"[^>]* value=""/, 'the list shows, not the search');
  assert.strictEqual(state.opened[0][0], vscode.Uri.file(path.join(dir, 'docker.md')).toString());
  assert.deepStrictEqual(state.opened[0][1].selection.at, [2, 0, 2, 0], 'the cursor is below the heading');
  assert.deepStrictEqual(state.errors, []);
});

test('a new sheet goes in the open sheet\'s subfolder, and a closed group is opened', async () => {
  const { dir, view, stored } = await setup({ 'a.md': '# A', 'work/in/b.md': '# B' }, { stored: { collapsedFolders: ['work', 'other'] } });
  view.send({ command: 'load', file: 'work/in/b.md' });
  state.typed = 'c';
  await run('new');
  assert.ok(state.inputs[0].prompt.endsWith(path.join(dir, 'work', 'in')));
  assert.strictEqual(read(dir, 'work/in/c.md'), '# c\n\n');
  assert.strictEqual(active(view), 'work/in/c.md');
  assert.deepStrictEqual(stored.collapsedFolders, ['other']);
});

test('a new sheet works before the panel was opened, and moves the pin', async () => {
  const { dir, stored } = await setup({ 'a.md': '# A', 'markdown.md': '# M' }, { open: false, stored: { pinnedSheet: 'a.md' }, config: { followEditor: true } });
  state.typed = 'new';
  await run('new');
  assert.ok(fs.existsSync(path.join(dir, 'new.md')));
  assert.strictEqual(stored.pinnedSheet, 'new.md');
  assert.deepStrictEqual(state.executed.at(-1), ['cheatsheets.panel.focus', { preserveFocus: true }], 'the cursor stays free for the editor');
  const view = fakeView();
  state.provider.resolveWebviewView(view);
  assert.strictEqual(active(view), 'new.md');
});

test('a name in use is refused while typing, and never overwrites a file', async () => {
  const { dir } = await setup({ 'git.md': 'mine' });
  state.typed = async ({ validateInput }) => {
    assert.match(await validateInput('git'), /already a sheet called git\.md/);
    assert.match(await validateInput('git.md'), /already/);
    assert.strictEqual(await validateInput('git2'), undefined);
    assert.strictEqual(await validateInput(''), undefined);
    return 'git';
  };
  await run('new');
  assert.match(state.errors[0], /already a sheet called git\.md/);
  // One that appears after the name was checked.
  state.typed = () => { write(dir, { 'late.md': 'theirs' }); return 'late'; };
  await run('new');
  assert.match(state.errors[1], /already/);
  assert.strictEqual(read(dir, 'git.md') + read(dir, 'late.md'), 'minetheirs');
  assert.deepStrictEqual(state.opened, []);
});

test('bad names are refused, and nothing is written', async () => {
  const { dir } = await setup({ 'work/a.md': '# A' });
  for (const name of ['../x', '..', '.', '..\\x', '/tmp/x', 'C:\\x', 'C:x', 'a/b', '.hidden', 'end.', 'a\u0000b', 'a\nb', 'what?', 'page.html', 'con', 'NUL.txt', '', '  ', '.md']) {
    state.errors = [];
    state.typed = name;
    await run('new');
    assert.strictEqual(state.errors.length, 1, JSON.stringify(name));
    if (name.trim()) assert.ok(await state.inputs.at(-1).validateInput(name), JSON.stringify(name));
  }
  state.typed = undefined;
  await run('new');
  assert.deepStrictEqual(fs.readdirSync(dir), ['work']);
  assert.deepStrictEqual(fs.readdirSync(path.join(dir, 'work')), ['a.md']);
  assert.deepStrictEqual(state.opened, []);
});

test('links cannot lead a new sheet out of the folder', async () => {
  const { dir, view } = await setup({ 'work/a.md': '# A' });
  const away = temp();
  assert.strictEqual(active(view), 'work/a.md');
  fs.symlinkSync(path.join(away, 'target.md'), path.join(dir, 'work', 'dangling.md'));
  state.typed = 'dangling';
  await run('new');
  assert.match(state.errors[0], /already/);
  state.typed = () => {
    fs.rmSync(path.join(dir, 'work'), { recursive: true });
    fs.symlinkSync(away, path.join(dir, 'work'));
    return 'b';
  };
  await run('new');
  assert.match(state.warnings[0][0], /can't be found/);
  assert.deepStrictEqual(fs.readdirSync(away), []);
});

test('with no folder set, a new sheet asks for the folder first', async () => {
  await setup(null);
  state.typed = 'x';
  await run('new');
  assert.strictEqual(state.warnings[0][1], 'Choose Folder');
  assert.strictEqual(state.inputs.length, 0);
  const dir = temp();
  Object.assign(state, { answer: 'Choose Folder', picked: vscode.Uri.file(dir) });
  await run('new');
  assert.strictEqual(state.config.folder, dir);
  assert.strictEqual(read(dir, 'x.md'), '# x\n\n');
});

test('a folder that is gone is not made again', async () => {
  const { dir } = await setup({});
  fs.rmSync(dir, { recursive: true });
  state.typed = 'x';
  await run('new');
  assert.match(state.warnings[0][0], /can't be found/);
  assert.ok(!fs.existsSync(dir));
});

// ---- Choose folder ----

test('choosing a folder saves the setting and shows its sheets', async () => {
  const { dir, view } = await setup({ 'a.md': '# A' });
  const other = temp();
  write(other, { 'z.md': '# Z' });
  await run('chooseFolder');
  assert.deepStrictEqual(state.saved, [], 'closing the picker changes nothing');
  assert.strictEqual(state.pickers[0].defaultUri.fsPath, dir);
  assert.ok(state.pickers[0].canSelectFolders && !state.pickers[0].canSelectFiles);
  state.picked = vscode.Uri.file(other);
  await run('chooseFolder');
  assert.deepStrictEqual(state.saved, [['folder', other, vscode.ConfigurationTarget.Global]]);
  assert.deepStrictEqual(listed(view), ['z.md']);
  // A workspace with its own setting would hide the user's, so that one is changed.
  state.workspaceValue = other;
  await run('chooseFolder');
  assert.strictEqual(state.saved[1][2], vscode.ConfigurationTarget.Workspace);
});

test('the empty states offer the folder picker, and a first sheet', async () => {
  const none = await setup(null);
  assert.match(none.view.webview.html, /No cheatsheets folder set[^]*ask\('chooseFolder'\)">Choose folder/);
  assert.doesNotMatch(none.view.webview.html, /ask\('newSheet'\)"|openSettings/);
  none.view.send({ command: 'chooseFolder' });
  await tick();
  assert.strictEqual(state.pickers[0].defaultUri.fsPath, os.homedir());
  const empty = await setup({});
  assert.match(empty.view.webview.html, /ask\('newSheet'\)">New sheet[^]*ask\('chooseFolder'\)">Choose folder/);
  state.typed = 'first';
  empty.view.send({ command: 'newSheet' });
  await tick(20);
  assert.strictEqual(active(empty.view), 'first.md');
});

// ---- Remote windows ----

test('in a remote window, a folder on this computer is edited and added to here', async () => {
  const { dir, view } = await setup({ 'a.md': '# A' }, { remote: {} });
  await run('edit');
  assert.strictEqual(state.opened[0][0], vscode.Uri.file(path.join(dir, 'a.md')).toString());
  state.typed = 'b';
  await run('new');
  assert.ok(fs.existsSync(path.join(dir, 'b.md')));
  assert.strictEqual(active(view), 'b.md');
  assert.strictEqual(state.remoteReads, 0);
});

test('in a remote window, the folder picker is for this computer', async () => {
  await setup(null, { remote: {} });
  const dir = temp();
  state.picked = vscode.Uri.file(dir);
  await run('chooseFolder');
  assert.strictEqual(state.pickers[0].defaultUri.scheme, 'file');
  assert.match(state.pickers[0].title, /your own computer/);
  assert.strictEqual(state.config.folder, dir);
  state.picked = vscode.Uri.remote('/srv/sheets');
  await run('chooseFolder');
  assert.match(state.errors[0], /isn't on your own computer/);
  assert.strictEqual(state.config.folder, dir);
});

test('the folder picker names the computer it shows, also when Cheatsheets runs on the remote machine', async () => {
  const { UI, Workspace } = vscode.ExtensionKind;
  for (const [remote, kind, title] of [
    [undefined, UI, 'Choose your cheatsheets folder'], [{}, UI, 'Choose your cheatsheets folder, on your own computer'],
    [{}, Workspace, 'Choose your cheatsheets folder, on the remote machine']
  ]) {
    await setup(null, { remote, kind });
    await run('chooseFolder');
    assert.strictEqual(state.pickers[0].title, title);
  }
});

test('sheets on the remote machine can be edited and added too', async () => {
  const { root, view } = await setup(null, { remote: { '/home/me/project/docs/a.md': '# A' } });
  await run('edit');
  assert.strictEqual(state.opened[0][0], 'vscode-remote://ssh-remote+box/home/me/project/docs/a.md');
  state.typed = async ({ validateInput, prompt }) => {
    assert.match(prompt, /in \/home\/me\/project\/docs$/);
    assert.match(await validateInput('a'), /already a sheet called docs\/a\.md/);
    return 'b';
  };
  await run('new');
  assert.strictEqual(read(root, '/home/me/project/docs/b.md'), '# b\n\n');
  assert.strictEqual(active(view), 'docs/b.md');
  state.typed = 'a';
  await run('new');
  assert.match(state.errors[0], /already/);
  assert.strictEqual(read(root, '/home/me/project/docs/a.md'), '# A');
  state.remoteDown = true;
  state.typed = 'c';
  await run('new');
  assert.strictEqual(state.errors.length + state.warnings.length, 2, 'a lost connection is reported');
  assert.ok(!fs.existsSync(path.join(root, '/home/me/project/docs/c.md')));
});
