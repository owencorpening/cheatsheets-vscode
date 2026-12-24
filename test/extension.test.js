const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const vm = require('vm');
const { state, fakeView, fakeEditor, fakeTerminal } = require('./vscode-mock');
const ext = require('../src/extension');

function setup(files) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cheatsheets-'));
  for (const [name, body] of Object.entries(files)) fs.writeFileSync(path.join(dir, name), body);
  state.config = { folder: dir };
  state.workspaceFolders = null;
  state.executed = [];
  state.watchers = [];
  state.configListeners = [];
  Object.assign(state, { clipboard: '', editor: null, terminal: null, newTerminals: [], warnings: [], answer: undefined });
  const context = { extensionUri: { fsPath: path.join(__dirname, '..') }, subscriptions: [] };
  ext.activate(context);
  const view = fakeView();
  state.provider.resolveWebviewView(view);
  return { dir, view, context };
}

test('lists .md and .html files in order and shows the first one', () => {
  const { view } = setup({ 'b.md': '# Bee', 'a.html': '<p>hi</p>', 'notes.txt': 'x' });
  assert.match(view.webview.html, /data-file="a\.html"/);
  assert.match(view.webview.html, /data-file="b\.md"/);
  assert.doesNotMatch(view.webview.html, /notes/);
  assert.ok(view.webview.html.indexOf('a.html') < view.webview.html.indexOf('b.md'));
  assert.match(view.webview.html, /<iframe srcdoc="<p>hi<\/p>"/);
});

test('renders markdown checkboxes', () => {
  const { view } = setup({ 'a.md': '- [ ] todo\n- [x] done\n' });
  assert.match(view.webview.html, /<input disabled="" type="checkbox"> todo/);
  assert.match(view.webview.html, /<input checked="" disabled="" type="checkbox"> done/);
});

test('renders markdown tables', () => {
  const { view } = setup({ 'a.md': '| Cmd | Does |\n|---|---|\n| `ls` | list |\n' });
  assert.match(view.webview.html, /<table>/);
  assert.match(view.webview.html, /<td><code>ls<\/code><\/td>/);
});

test('escapes file names and folder paths in the panel HTML', () => {
  const { view } = setup({ '<b>x.md': '# hi' });
  assert.match(view.webview.html, /&lt;b&gt;x/);
  assert.doesNotMatch(view.webview.html, /<b>x/);
});

test('loads a clicked file and keeps it open after a refresh', () => {
  const { view } = setup({ 'a.md': '# A', 'b.md': '# B' });
  view.send({ command: 'load', file: 'b.md' });
  assert.equal(view.posted.at(-1).file, 'b.md');
  assert.match(view.posted.at(-1).html, /<h1>B<\/h1>/);
  state.commands['cheatsheets.refresh']();
  assert.match(view.webview.html, /class="file-item active" data-file="b\.md"/);
});

test('ignores load requests for files outside the list', () => {
  const { view } = setup({ 'a.md': '# A' });
  view.send({ command: 'load', file: '../../etc/passwd' });
  assert.equal(view.posted.length, 0);
});

test('watches the folder and refreshes when a file is added', async () => {
  const { dir, view } = setup({ 'a.md': '# A' });
  assert.equal(state.watchers.length, 1);
  assert.equal(state.watchers[0].pattern.base.fsPath, dir);
  fs.writeFileSync(path.join(dir, 'c.md'), '# C');
  state.watchers[0].onDidCreate.fire();
  await new Promise(r => setTimeout(r, 400));
  assert.match(view.webview.html, /data-file="c\.md"/);
});

test('moves the watcher when the folder setting changes', () => {
  const { context } = setup({ 'a.md': '# A' });
  const other = fs.mkdtempSync(path.join(os.tmpdir(), 'cheatsheets-'));
  state.config = { folder: other };
  state.configListeners.forEach(fn => fn({ affectsConfiguration: k => k === 'cheatsheets.folder' }));
  assert.equal(state.watchers.length, 2);
  assert.ok(state.watchers[0].disposed);
  context.subscriptions.forEach(s => s.dispose && s.dispose());
});

test('falls back to the workspace folder when no folder is set', () => {
  const { dir } = setup({ 'a.md': '# A' });
  state.config = { folder: '' };
  state.workspaceFolders = [{ uri: { fsPath: dir } }];
  const view = fakeView();
  state.provider.resolveWebviewView(view);
  assert.match(view.webview.html, /data-file="a\.md"/);
});

test('shows a set-folder prompt when there is no folder at all', () => {
  setup({});
  state.config = { folder: '' };
  state.workspaceFolders = null;
  const view = fakeView();
  state.provider.resolveWebviewView(view);
  assert.match(view.webview.html, /No cheatsheets folder set/);
});

test('toggle shows the panel when hidden and closes the sidebar when shown', () => {
  const { view } = setup({ 'a.md': '# A' });
  view.visible = false;
  state.commands['cheatsheets.toggle']();
  assert.deepEqual(state.executed.at(-1), ['cheatsheets.panel.focus']);
  view.visible = true;
  state.commands['cheatsheets.toggle']();
  assert.deepEqual(state.executed.at(-1), ['workbench.action.closeAuxiliaryBar']);
});

// ---- Search ----

// What the panel shows for a search: one entry per result, in order.
function searchFor(view, query) {
  view.send({ command: 'search', query });
  const msg = view.posted.at(-1);
  assert.equal(msg.command, 'results');
  assert.equal(msg.query, query);
  return { html: msg.html, files: Array.from(msg.html.matchAll(/data-file="([^"]*)"/g), m => m[1]) };
}

test('search matches sheet text and file names, ignoring case', () => {
  const { view } = setup({ 'docker.md': 'Remove a Container', 'git.md': '`git stash`', 'zsh.html': '<p>container</p>' });
  assert.deepEqual(searchFor(view, 'CONTAINER').files, ['docker.md', 'zsh.html']);
  assert.deepEqual(searchFor(view, 'Docker').files, ['docker.md']);
  assert.deepEqual(searchFor(view, 'html').files, [], 'the file ending is not part of the name');
});

test('a sheet whose name matches comes before sheets that only mention it', () => {
  const { view } = setup({ 'a.md': 'see git', 'git.md': 'stash' });
  assert.deepEqual(searchFor(view, 'git').files, ['git.md', 'a.md']);
});

test('results show the sheet name, the number of matches and the matching text', () => {
  const { view } = setup({ 'git.md': '# Undo\n\nUse **git** restore to drop edits.\n\n- git reset\n' });
  const { html } = searchFor(view, 'git');
  assert.match(html, /<span class="result-name">git<\/span><span class="result-count">2<\/span>/);
  assert.match(html, /<span class="result-text">Undo · Use <mark>git<\/mark> restore to drop edits\. · git reset<\/span>/);
});

test('long text around a match is shortened', () => {
  const { view } = setup({ 'a.md': `${'before '.repeat(50)}needle ${'after '.repeat(50)}` });
  const text = searchFor(view, 'needle').html.match(/<span class="result-text">(.*?)<\/span>/)[1];
  assert.match(text, /^…(before )+<mark>needle<\/mark>( after)+…$/);
  assert.ok(text.length < 130);
});

test('search says when nothing matches', () => {
  const { view } = setup({ 'a.md': '# A', 'b.html': '<p>b</p>' });
  const { html, files } = searchFor(view, 'nowhere');
  assert.deepEqual(files, []);
  assert.match(html, /No matches/);
});

test('search finds the right sheets among many', () => {
  const files = {};
  for (let i = 0; i < 300; i++) files[`sheet-${String(i).padStart(3, '0')}.md`] = i % 100 === 7 ? 'has the needle' : 'only hay';
  const { view } = setup(files);
  assert.deepEqual(searchFor(view, 'needle').files, ['sheet-007.md', 'sheet-107.md', 'sheet-207.md']);
  assert.equal(searchFor(view, 'sheet').files.length, 300);
});

test('HTML sheets are searched by visible text only', () => {
  const { view } = setup({
    'a.html': '<html><head><title>secret1</title><style>.secret2 {}</style></head><body><!-- secret3 -->' +
      '<script>const secret4 = "</div>";</script><p class="secret5" title="a > secret6">Copy &amp; paste &rarr; &#x2318;V</p></body></html>'
  });
  for (let i = 1; i <= 6; i++) assert.deepEqual(searchFor(view, `secret${i}`).files, [], `secret${i}`);
  assert.deepEqual(searchFor(view, 'copy & paste → ⌘v').files, ['a.html']);
});

test('search follows the text as read, not the Markdown source', () => {
  const { view } = setup({ 'a.md': 'git **commit** `--amend`\n\n| one | two |\n|---|---|\n| three | four |\n' });
  assert.deepEqual(searchFor(view, 'git commit --amend').files, ['a.md']);
  assert.deepEqual(searchFor(view, '**commit').files, []);
  assert.deepEqual(searchFor(view, 'three four').files, [], 'a match stays inside one table cell');
});

test('regular expression characters in a search are plain text', () => {
  const { view } = setup({ 'a.md': 'press Ctrl+C (twice) for $HOME/[x]', 'b.md': 'CtrlC' });
  for (const q of ['ctrl+c', '(twice)', '$home/[x]']) assert.deepEqual(searchFor(view, q).files, ['a.md'], q);
  assert.deepEqual(searchFor(view, '.*').files, []);
});

test('search text, sheet text and file names are escaped', () => {
  const { view } = setup({ '<i>x.md': '`<img src=x onerror=alert(1)>`' });
  const { html } = searchFor(view, '<img');
  assert.match(html, /<mark>&lt;img<\/mark> src=x/);
  assert.match(html, /&lt;i&gt;x/);
  assert.doesNotMatch(html, /<img|<i>/);
  view.send({ command: 'search', query: '"><script>bad()</script>' });
  state.commands['cheatsheets.refresh']();
  assert.match(view.webview.html, /value="&quot;&gt;&lt;script&gt;bad\(\)/);
  assert.doesNotMatch(view.webview.html, /<script>bad/);
});

test('search picks up a sheet that changed on disk', () => {
  const { dir, view } = setup({ 'a.md': 'old text' });
  assert.deepEqual(searchFor(view, 'brand new').files, []);
  fs.writeFileSync(path.join(dir, 'a.md'), 'brand new text');
  assert.deepEqual(searchFor(view, 'brand new').files, ['a.md']);
});

test('the search survives a refresh, and an empty one is not answered', () => {
  const { view } = setup({ 'a.md': 'stash' });
  searchFor(view, 'stash');
  state.commands['cheatsheets.refresh']();
  assert.match(view.webview.html, /id="search"[^>]* value="stash"/);
  const before = view.posted.length;
  view.send({ command: 'search', query: '' });
  assert.equal(view.posted.length, before);
  state.commands['cheatsheets.refresh']();
  assert.match(view.webview.html, /id="search"[^>]* value=""/);
});

test('the search and find commands focus their boxes, also when the panel was not open yet', async () => {
  const { view } = setup({ 'a.md': '# A' });
  await state.commands['cheatsheets.search']();
  assert.deepEqual(state.executed.at(-1), ['cheatsheets.panel.focus']);
  assert.deepEqual(view.posted.at(-1), { command: 'focusSearch' });
  await state.commands['cheatsheets.find']();
  assert.deepEqual(view.posted.at(-1), { command: 'openFind' });

  ext.activate({ extensionUri: {}, subscriptions: [] });
  await state.commands['cheatsheets.search']();
  const late = fakeView();
  state.provider.resolveWebviewView(late);
  assert.equal(late.posted.length, 0);
  late.send({ command: 'ready' });
  assert.deepEqual(late.posted, [{ command: 'focusSearch' }]);
});

test("the panel's own script is valid JavaScript", () => {
  const { view } = setup({ 'a.md': '# A' });
  const scripts = Array.from(view.webview.html.matchAll(/<script>([\s\S]*?)<\/script>/g), m => m[1]);
  assert.equal(scripts.length, 1);
  assert.doesNotThrow(() => new vm.Script(scripts[0]));
});

// ---- Code blocks: copy, insert, send to the terminal ----

// Send a message from the panel, wait for it to be handled, and return the notice the panel shows.
async function useCode(view, command, text) {
  const before = view.posted.length;
  view.send({ command, text });
  await new Promise(r => setImmediate(r));
  const notices = view.posted.slice(before);
  assert.ok(notices.length <= 1 && notices.every(m => m.command === 'notice'));
  return notices.length ? notices[0].text : null;
}

test('copy puts the exact text on the clipboard and confirms it', async () => {
  const { view } = setup({ 'a.md': '# A' });
  const text = '  if (a < b) {\n\treturn "&amp;";\n  }\n';
  assert.equal(await useCode(view, 'copyCode', text), 'Copied');
  assert.equal(state.clipboard, text);
});

test('insert writes at the cursor and leaves the cursor after the text', async () => {
  const { view } = setup({ 'a.md': '# A' });
  state.editor = fakeEditor('one three', [4, 4]);
  assert.equal(await useCode(view, 'insertCode', 'two\n'), 'Inserted');
  assert.equal(state.editor.text, 'one two\nthree');
  assert.deepEqual(state.editor.selections.map(s => [s.start, s.end]), [[8, 8]]);
  assert.deepEqual(state.executed.at(-1), ['workbench.action.focusActiveEditorGroup']);
});

test('insert replaces the selection, at every cursor', async () => {
  const { view } = setup({ 'a.md': '# A' });
  state.editor = fakeEditor('old and old', [0, 3], [8, 11]);
  await useCode(view, 'insertCode', 'newer');
  assert.equal(state.editor.text, 'newer and newer');
});

test('insert says so when there is no editor, or the editor refuses', async () => {
  const { view } = setup({ 'a.md': '# A' });
  assert.match(await useCode(view, 'insertCode', 'x'), /No editor is open/);
  state.editor = fakeEditor('locked', [0, 0]);
  state.editor.writable = false;
  assert.match(await useCode(view, 'insertCode', 'x'), /Could not insert/);
  assert.equal(state.editor.text, 'locked');
});

test('one line goes to the active terminal without Enter and without asking', async () => {
  const { view } = setup({ 'a.md': '# A' });
  state.terminal = fakeTerminal();
  assert.equal(await useCode(view, 'sendCode', 'git status'), 'Sent to the terminal');
  assert.deepEqual(state.terminal.sent, [['git status', false]]);
  assert.equal(state.terminal.shown, 1);
  assert.equal(state.warnings.length, 0);
  assert.equal(state.newTerminals.length, 0);
});

test('a new terminal is opened when there is none, or the active one has ended', async () => {
  const { view } = setup({ 'a.md': '# A' });
  await useCode(view, 'sendCode', 'ls');
  assert.deepEqual(state.newTerminals[0].sent, [['ls', false]]);
  state.terminal = fakeTerminal();
  state.terminal.exitStatus = { code: 0 };
  await useCode(view, 'sendCode', 'pwd');
  assert.deepEqual(state.terminal.sent, []);
  assert.deepEqual(state.newTerminals[1].sent, [['pwd', false]]);
});

test('several lines are only sent after a yes', async () => {
  const { view } = setup({ 'a.md': '# A' });
  for (const text of ['rm a\nrm b', 'rm a\r\nrm b', 'rm a\rrm b']) {
    state.terminal = fakeTerminal();
    state.answer = undefined;
    assert.equal(await useCode(view, 'sendCode', text), null);
    assert.deepEqual(state.terminal.sent, []);
    assert.match(state.warnings.at(-1)[0], /2 lines/);
    assert.equal(state.warnings.at(-1)[1].modal, true);
    state.answer = 'Send to Terminal';
    await useCode(view, 'sendCode', text);
    assert.deepEqual(state.terminal.sent, [['rm a\nrm b', false]]);
  }
  assert.equal(state.newTerminals.length, 0);
});

test('line breaks around one command, and control characters, cannot run it', async () => {
  const { view } = setup({ 'a.md': '# A' });
  state.terminal = fakeTerminal();
  await useCode(view, 'sendCode', '\n\nmake clean \n\n');
  await useCode(view, 'sendCode', 'make\u000f all\u0003\u001b');
  await useCode(view, 'sendCode', '\n \n');
  assert.deepEqual(state.terminal.sent, [['make clean', false], ['make all', false]]);
  assert.equal(state.warnings.length, 0);
});

test('HTML sheets are shown as they were, in their own frame', () => {
  const { view } = setup({ 'a.html': '<pre><code>ls</code></pre>' });
  assert.match(view.webview.html, /<iframe srcdoc="<pre><code>ls<\/code><\/pre>"/);
  assert.match(view.webview.html, /let activeIsHtml = true;/);
  assert.match(view.webview.html, /if \(!activeIsHtml\) addCodeButtons\(\);/);
});
