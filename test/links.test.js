// Images and links in a sheet, and going back.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { vscode, state, fakeView } = require('./vscode-mock');
const ext = require('../src/extension');
const { MAX_IMAGE, findTarget, imageType, isRelative, resolve } = require('../src/links');

const PNG = Buffer.from('89504e470d0a1a0a00ff', 'hex');
const URL_OF_PNG = `data:image/png;base64,${PNG.toString('base64')}`;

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

// remote: the sheets are on the remote machine. Outside the folder there is always a secret.png and a secret.md.
async function setup(files, { remote = false, config = {}, stored = {} } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cheatsheets-links-'));
  const dir = path.join(root, 'sheets');
  fs.mkdirSync(dir);
  write(root, { 'secret.png': PNG, 'secret.md': '# Secret', 'sheets-other/x.png': PNG });
  write(dir, files);
  Object.assign(state, {
    config: { folder: remote ? '' : dir, ...config }, workspaceFolders: remote ? [{ uri: vscode.Uri.remote('/sheets') }] : null, executed: [],
    watchers: [], configListeners: [], editor: null, editorListeners: [], external: [], remoteRoot: remote ? root : null, remoteDown: false
  });
  const workspaceState = {
    get: (key, fallback) => (key in stored ? stored[key] : fallback),
    update(key, value) { if (value === undefined) delete stored[key]; else stored[key] = value; return Promise.resolve(); }
  };
  ext.activate({ extensionUri: { fsPath: path.join(__dirname, '..') }, subscriptions: [], workspaceState });
  const view = fakeView();
  state.provider.resolveWebviewView(view);
  await until(() => view.webview.html, 'the panel is drawn');
  const ask = async msg => {
    const n = view.posted.length;
    view.send(msg);
    await until(() => view.posted.length > n, JSON.stringify(msg));
    return view.posted.at(-1);
  };
  const image = (src, file = 'a.md') => ask({ command: 'image', file, src });
  const link = href => ask({ command: 'openLink', href });
  const shown = () => state.provider._active;
  return { root, dir, view, stored, ask, image, link, shown };
}

test('an address in a sheet is worked out from the sheet\'s own folder', () => {
  const at = (from, to) => { const r = resolve(from, to); return r && [r.file, r.fragment]; };
  assert.deepStrictEqual(at('a.md', 'img/k.png'), ['img/k.png', '']);
  assert.deepStrictEqual(at('work/deep/a.md', '../k.png'), ['work/k.png', '']);
  assert.deepStrictEqual(at('work/a.md', '/k.png'), ['k.png', '']);
  assert.deepStrictEqual(at('a.md', './my%20pics/a%20b.png?v=2'), ['my pics/a b.png', '']);
  assert.deepStrictEqual(at('a.md', 'my pics/a b.png'), ['my pics/a b.png', '']);
  assert.deepStrictEqual(at('a.md', 'img\\k.png'), ['img/k.png', '']);
  assert.deepStrictEqual(at('a.md', '100%.md#50%'), ['100%.md', '50%']);
  assert.deepStrictEqual(at('work/a.md', 'b.md#caf%C3%A9'), ['work/b.md', 'café']);
  assert.deepStrictEqual(at('work/a.md', '#top'), ['work/a.md', 'top']);
  assert.deepStrictEqual(at('a.md', '..name/k.png'), ['..name/k.png', '']);
  for (const out of ['../k.png', '..', 'x/../../k.png', '%2e%2e/k.png', '..%2Fk.png', '..\\k.png', '..%5Ck.png', '/../k.png', 'a%00.png']) {
    assert.strictEqual(at('a.md', out), null, out);
  }
  assert.strictEqual(at('work/a.md', '../../k.png'), null);
});

test('only addresses without a scheme or a host are relative', () => {
  for (const yes of ['a.md', './a.md', '../a.md', '/a.md', '#x', 'a b.md', 'a.md#x:y']) assert.ok(isRelative(yes), yes);
  for (const no of ['', ' ', 'https://x', 'HTTP://x', 'mailto:a@b', 'data:image/png;base64,x', 'file:///etc/passwd', 'command:x', 'javascript:1', '//x.example/a', '\\\\host\\a', 'C:\\a.png']) {
    assert.ok(!isRelative(no), no);
  }
});

test('a heading is found by the name GitHub and VS Code give it', () => {
  const headings = ['Git', 'Pods & Services', 'Pods & Services', 'C++', 'Café déjà', 'snake_case `x`', 'constructor', 'Git'].map(textContent => ({ textContent }));
  const page = { getElementById: id => (id === 'own' ? 'own id' : null), querySelectorAll: () => headings };
  const at = name => headings.indexOf(findTarget(page, name));
  assert.deepStrictEqual(['git', 'pods--services', 'pods--services-1', 'c', 'café-déjà', 'snake_case-x', 'constructor', 'git-1', 'Git', 'nope'].map(at), [0, 1, 2, 3, 4, 5, 6, 7, 0, -1]);
  assert.strictEqual(findTarget(page, 'own'), 'own id');
});

for (const remote of [false, true]) {
  const where = remote ? 'on the remote machine' : 'on this computer';

  test(`images in the folder are shown, with sheets ${where}`, async () => {
    const { image } = await setup({ 'a.md': '![k](img/k.png)', 'work/b.md': '# B', 'img/k.png': PNG, 'my pics/a b.PNG': PNG, 'work/v.svg': '<svg/>', 'notes.txt': 'x' }, { remote });
    assert.deepStrictEqual(await image('img/k.png'), { command: 'image', file: 'a.md', src: 'img/k.png', url: URL_OF_PNG });
    assert.strictEqual((await image('my%20pics/a%20b.PNG')).url, URL_OF_PNG);
    assert.strictEqual((await image('../img/k.png', 'work/b.md')).url, URL_OF_PNG);
    assert.strictEqual((await image('v.svg', 'work/b.md')).url, `data:image/svg+xml;base64,${Buffer.from('<svg/>').toString('base64')}`);
    for (const [src, problem] of [['img/none.png', /not found.*img\/none\.png/], ['notes.txt', /Not an image/], ['a.md', /Not an image/], ['img', /Not an image/]]) {
      const answer = await image(src);
      assert.strictEqual(answer.url, undefined);
      assert.match(answer.problem, problem);
    }
  });

  test(`no image outside the folder is read, by name or by link, with sheets ${where}`, async () => {
    const { root, dir, image } = await setup({ 'a.md': '# A', 'work/b.md': '# B', 'img/k.png': PNG }, { remote });
    fs.symlinkSync(path.join(root, 'secret.png'), path.join(dir, 'link.png'));
    fs.symlinkSync(root, path.join(dir, 'up'));
    fs.symlinkSync(path.join(root, 'sheets-other'), path.join(dir, 'other'));
    fs.mkdirSync(path.join(dir, 'folder.png'));
    const all = ['../secret.png', '%2e%2e/secret.png', '..%2fsecret.png', '..\\secret.png', '/../secret.png', 'img/../../secret.png', '../sheets-other/x.png',
      'link.png', 'up/secret.png', 'other/x.png', 'folder.png', path.join(root, 'secret.png'), `file://${root}/secret.png`];
    for (const src of all) {
      for (const from of ['a.md', 'work/b.md', '../a.md', '../../x/a.md', 'up/a.md', '/a.md']) {
        assert.strictEqual((await image(src, from)).url, undefined, `${src} from ${from}`);
      }
    }
    // A link that stays inside works on this computer. On a remote machine VS Code can't say where it leads.
    fs.symlinkSync(path.join(dir, 'img/k.png'), path.join(dir, 'inside.png'));
    assert.strictEqual((await image('inside.png')).url, remote ? undefined : URL_OF_PNG);
  });

  test(`a link opens the other sheet, at its heading, with sheets ${where}`, async () => {
    const { view, link, ask, shown } = await setup({ 'a.md': '# A', 'my sheet.md': '# M', 'work/b.md': '# B', 'work/c.html': '<p>c</p>', 'notes.txt': 'x' }, { remote });
    let got = await link('work/b.md#pods--services');
    assert.deepStrictEqual([got.command, got.file, got.fragment, got.isHtml], ['content', 'work/b.md', 'pods--services', false]);
    got = await link('c.html');
    assert.deepStrictEqual([got.file, got.isHtml, 'fragment' in got], ['work/c.html', true, false]);
    assert.strictEqual((await link('../my%20sheet.md')).file, 'my sheet.md');
    assert.deepStrictEqual(await link('my%20sheet.md#m'), { command: 'goTo', fragment: 'm' });
    for (const [href, text] of [['nope.md#x', 'There is no sheet called nope.md'], ['../secret.md', 'That link leads outside your cheatsheets folder: ../secret.md'],
      ['notes.txt', 'Only .md and .html sheets open here, not notes.txt']]) {
      assert.deepStrictEqual(await link(href), { command: 'notice', text });
      assert.strictEqual(shown(), 'my sheet.md');
    }
    // Back through all of them, and then no further.
    for (const file of ['work/c.html', 'work/b.md', 'a.md']) {
      got = await ask({ command: 'back' });
      assert.deepStrictEqual([got.file, got.back], [file, true]);
    }
    assert.deepStrictEqual(await ask({ command: 'back' }), { command: 'notice', text: 'There is no earlier sheet' });
    assert.ok(view.webview.html);
  });
}

test('on a remote machine that takes Git.md and git.md for one file, a link to either opens it', async () => {
  const { root, link, shown } = await setup({ 'a.md': '# A', 'Git.md': '# Git' }, { remote: true });
  const oneFile = fs.existsSync(path.join(root, 'sheets', 'git.md'));
  const answer = await link('git.md');
  assert.deepStrictEqual([answer.command, shown()], oneFile ? ['content', 'Git.md'] : ['notice', 'a.md']);
});

test('the page itself is given no files by address', async () => {
  const { view } = await setup({ 'a.md': '# A' });
  assert.deepStrictEqual(view.webview.options, { enableScripts: true, localResourceRoots: [] });
});

test('a very large image is refused, and says so', async () => {
  const { dir, image } = await setup({ 'a.md': '# A' });
  fs.closeSync(fs.openSync(path.join(dir, 'big.png'), 'w'));
  fs.truncateSync(path.join(dir, 'big.png'), MAX_IMAGE + 1);
  assert.match((await image('big.png')).problem, /over 20 MB/);
});

test('web images and links are left as they are', async () => {
  const { view } = await setup({ 'a.md': '![w](https://x.example/k.png) [s](https://x.example/)' });
  assert.match(view.webview.html, /<img src="https:\/\/x\.example\/k\.png" alt="w">/);
  assert.match(view.webview.html, /<a href="https:\/\/x\.example\/">s<\/a>/);
  assert.doesNotMatch(view.webview.html, /Content-Security-Policy/);
  view.send({ command: 'openLink', href: 'https://x.example/' });
  for (const url of ['https://x.example/', 'mailto:a@b.example', 'file:///etc/passwd', 'command:workbench.action.quit', 'vscode://x/y']) view.send({ command: 'openWeb', url });
  assert.deepStrictEqual(state.external, ['https://x.example/', 'mailto:a@b.example']);
});

test('back skips a sheet that is gone, covers sheets opened from the list, and moves the pin', async () => {
  const { dir, view, stored, ask, link, shown } = await setup({ 'a.md': '# A', 'b.md': '# B', 'c.md': '# C' }, { config: { followEditor: true }, stored: { pinnedSheet: 'a.md' } });
  await ask({ command: 'load', file: 'b.md' });
  await link('c.md');
  assert.strictEqual(stored.pinnedSheet, 'c.md');
  fs.unlinkSync(path.join(dir, 'b.md'));
  await ask({ command: 'back' });
  await until(() => shown() === 'a.md');
  assert.strictEqual(stored.pinnedSheet, 'a.md');
  await state.commands['cheatsheets.back']();
  assert.deepStrictEqual(view.posted.at(-1), { command: 'notice', text: 'There is no earlier sheet' });
});

test('back stays within one cheatsheets folder', async () => {
  const { ask, shown } = await setup({ 'a.md': '# A', 'b.md': '# B' });
  await ask({ command: 'load', file: 'b.md' });
  const other = fs.mkdtempSync(path.join(os.tmpdir(), 'cheatsheets-links-'));
  write(other, { 'a.md': '# Other A', 'z.md': '# Z' });
  state.config.folder = other;
  state.provider.refresh();
  assert.strictEqual(shown(), 'a.md');
  assert.strictEqual((await ask({ command: 'back' })).command, 'notice');
});

test('a changed image is shown again without redrawing the panel', async () => {
  const { dir, view } = await setup({ 'a.md': '![k](k.png)', 'k.png': PNG });
  const before = view.webview.html = `${view.webview.html}<!-- same -->`;
  const at = name => vscode.Uri.file(path.join(dir, name));
  state.watchers.at(-1).onDidChange.fire(at('k.png'));
  await until(() => view.posted.some(m => m.command === 'imagesChanged'));
  assert.strictEqual(view.webview.html, before);
  const n = view.posted.length;
  state.watchers.at(-1).onDidChange.fire(at('notes.txt'));
  await new Promise(done => setTimeout(done, 400));
  assert.strictEqual(view.posted.length, n);
});

test('image types', () => {
  assert.deepStrictEqual(['a.png', 'a.JPG', 'x/a.svg', 'a.md', 'png', 'a.png.exe'].map(imageType), ['image/png', 'image/jpeg', 'image/svg+xml', null, null, null]);
});
