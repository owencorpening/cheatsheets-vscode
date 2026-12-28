const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const vm = require('vm');
const { vscode, state, fakeView, fakeEditor, fakeTerminal } = require('./vscode-mock');
const ext = require('../src/extension');

// A name that needs escaping. Windows doesn't allow < and > in one, but it does allow &.
const onWindows = process.platform === 'win32';
const tag = name => (onWindows ? `&lt;${name}&gt;` : `<${name}>`);

// Stands in for VS Code's per-workspace storage.
function fakeStorage(values = {}) {
  return {
    values,
    get: (key, fallback) => (key in values ? values[key] : fallback),
    update(key, value) {
      if (value === undefined) delete values[key];
      else values[key] = value;
      return Promise.resolve();
    }
  };
}

function setup(files, config = {}, storage = fakeStorage()) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cheatsheets-'));
  for (const [name, body] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
    fs.writeFileSync(path.join(dir, name), body);
  }
  state.config = { folder: dir, ...config };
  state.workspaceFolders = null;
  state.executed = [];
  state.watchers = [];
  state.configListeners = [];
  Object.assign(state, { clipboard: '', editor: null, terminal: null, newTerminals: [], warnings: [], answer: undefined, editorListeners: [] });
  const context = { extensionUri: { fsPath: path.join(__dirname, '..') }, subscriptions: [], workspaceState: storage };
  ext.activate(context);
  const view = fakeView();
  state.provider.resolveWebviewView(view);
  return { dir, view, context, storage };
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
  const { view } = setup({ [`${tag('b')}x.md`]: '# hi' });
  assert.match(view.webview.html, onWindows ? /&amp;lt;b&amp;gt;x/ : /&lt;b&gt;x/);
  // Without the page's script, which has the name as a JavaScript string.
  assert.doesNotMatch(view.webview.html.split('<script>')[0], onWindows ? /&lt;b&gt;x/ : /<b>x/);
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
  state.workspaceFolders = [{ uri: vscode.Uri.file(dir) }];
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

// With many sheets the first answer comes later: they are read in slices.
async function firstSearch(view, query) {
  view.send({ command: 'search', query });
  while (view.posted.at(-1)?.command !== 'results') await new Promise(next => setImmediate(next));
}

test('toggle gives the panel the keyboard once more when the page says it has none', async () => {
  const { view } = setup({ 'a.md': '# A' });
  const focused = () => state.executed.filter(([id]) => id === 'cheatsheets.panel.focus').length;
  view.visible = false;
  state.commands['cheatsheets.toggle']();
  await new Promise(done => setImmediate(done));
  assert.deepEqual([focused(), view.posted.at(-1)], [1, { command: 'checkFocus' }]);
  view.visible = true;
  view.send({ command: 'noFocus' });
  assert.equal(focused(), 2);
  // Hidden again in the meantime: it stays hidden.
  view.visible = false;
  view.send({ command: 'noFocus' });
  assert.equal(focused(), 2);
});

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

test('search finds the right sheets among many', async () => {
  const files = {};
  for (let i = 0; i < 300; i++) files[`sheet-${String(i).padStart(3, '0')}.md`] = i % 100 === 7 ? 'has the needle' : 'only hay';
  const { view } = setup(files);
  await firstSearch(view, 'needle');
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
  const { view } = setup({ [`${tag('i')}x.md`]: '`<img src=x onerror=alert(1)>`' });
  const { html } = searchFor(view, '<img');
  assert.match(html, /<mark>&lt;img<\/mark> src=x/);
  assert.match(html, onWindows ? /&amp;lt;i&amp;gt;x/ : /&lt;i&gt;x/);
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

  ext.activate({ extensionUri: {}, subscriptions: [], workspaceState: fakeStorage() });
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

// ---- HTML sheets in the iframe ----

// The sheet as the iframe gets it: a browser decodes the srcdoc attribute once.
function iframeSheet(html) {
  const srcdoc = /<iframe srcdoc="([^"]*)"/.exec(html)[1];
  return srcdoc.replace(/&(quot|amp|lt|gt);/g, (_, name) => ({ quot: '"', amp: '&', lt: '<', gt: '>' })[name]);
}
const ESCAPED_SHEET = '<p class="cmd">git switch &lt;branch&gt; &amp;&amp; echo "&amp;lt;"</p>';

test('an HTML sheet keeps its escaped text when the panel first renders and after a refresh', () => {
  const { view } = setup({ 'a.html': ESCAPED_SHEET });
  assert.equal(iframeSheet(view.webview.html), ESCAPED_SHEET);
  state.commands['cheatsheets.refresh']();
  assert.equal(iframeSheet(view.webview.html), ESCAPED_SHEET);
});

test('an HTML sheet keeps its escaped text when the panel is updated', () => {
  const { view } = setup({ 'a.md': '# A', 'b.html': ESCAPED_SHEET });
  view.send({ command: 'load', file: 'b.html' });
  const msg = view.posted.at(-1);
  assert.equal(msg.isHtml, true);
  // Run the panel's own line that builds the iframe from the message.
  const line = /el\.innerHTML = '<iframe[^\n]*;/.exec(view.webview.html)[0];
  const el = {};
  vm.runInNewContext(line, { el, msg });
  assert.equal(iframeSheet(el.innerHTML), ESCAPED_SHEET);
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

// ---- Following the editor ----

const SHEETS = { '01-git.md': '# Git', '02-python.md': '# Python', 'docker.md': '# Docker', 'tf.html': '<p>tf</p>' };
const FOLLOW = { followEditor: true };

// Switch to a file, as VS Code reports it, and return the sheet that opened, or null if none did.
function switchTo(view, languageId, fsPath = `/work/file.${languageId}`) {
  const before = view.posted.length;
  state.editor = { document: { languageId, uri: { fsPath } } };
  state.editorListeners.forEach(fn => fn(state.editor));
  const opened = view.posted.slice(before).filter(m => m.command === 'content');
  assert.ok(opened.length <= 1);
  return opened.length ? opened[0].file : null;
}

test('following is off by default, and there is no pin then', () => {
  const { view } = setup(SHEETS);
  assert.equal(switchTo(view, 'python'), null);
  assert.doesNotMatch(view.webview.html, /id="pin"/);
  state.commands['cheatsheets.togglePin']();
  assert.equal(view.posted.length, 0);
  const settings = require('../package.json').contributes.configuration.properties;
  assert.equal(settings['cheatsheets.followEditor'].default, false);
});

test('switching to a file opens the sheet named after its language', () => {
  const { view } = setup(SHEETS, FOLLOW);
  assert.equal(switchTo(view, 'python'), '02-python.md');
  assert.match(view.posted.at(-1).html, /<h1>Python<\/h1>/);
  assert.equal(switchTo(view, 'dockerfile', '/work/Dockerfile'), 'docker.md', 'a common other name');
});

test('sheet names match whatever their case or number, but only as a whole', () => {
  const { view } = setup({ '0.md': '', '1_Rust.md': '', 'java.md': '', 'javascript-old.md': '', 'JS.md': '' }, FOLLOW);
  assert.equal(switchTo(view, 'rust'), '1_Rust.md');
  assert.equal(switchTo(view, 'javascript'), 'JS.md');
  assert.equal(switchTo(view, 'java'), 'java.md');
});

test('with no match, or no editor, the current sheet stays open', () => {
  const { view } = setup(SHEETS, FOLLOW);
  switchTo(view, 'python');
  assert.equal(switchTo(view, 'haskell'), null);
  assert.equal(switchTo(view, 'constructor'), null);
  state.editorListeners.forEach(fn => fn(undefined));
  state.commands['cheatsheets.refresh']();
  assert.match(view.webview.html, /class="file-item active" data-file="02-python\.md"/);
});

test('switching between files of one language leaves the sheet alone', () => {
  const { view } = setup(SHEETS, FOLLOW);
  assert.equal(switchTo(view, 'python', '/work/a.py'), '02-python.md');
  assert.equal(switchTo(view, 'python', '/work/b.py'), null);
});

test('the sheet map wins over names, and a file pattern wins over a language', () => {
  const sheetMap = { python: 'docker', '*.tf': 'tf.html', 'tests/*.py': '01-git.md', ruby: 'missing.md', shellscript: 7 };
  const { view } = setup({ ...SHEETS, 'ruby.md': '' }, { ...FOLLOW, sheetMap });
  assert.equal(switchTo(view, 'python', '/work/app.py'), 'docker.md');
  assert.equal(switchTo(view, 'python', '/work/tests/app.py'), '01-git.md');
  assert.equal(switchTo(view, 'plaintext', '/work/infra/main.tf'), 'tf.html');
  assert.equal(switchTo(view, 'ruby'), 'ruby.md', 'a mapped sheet that is not there is skipped');
  assert.equal(switchTo(view, 'shellscript'), null);
});

test('the pin holds the sheet until it is released', () => {
  const { view, storage } = setup(SHEETS, FOLLOW);
  assert.match(view.webview.html, /id="pin"[^>]* aria-pressed="false"/);
  switchTo(view, 'python');
  view.send({ command: 'togglePin' });
  assert.deepEqual(view.posted.at(-1), { command: 'pinned', pinned: true });
  assert.equal(switchTo(view, 'dockerfile'), null);
  state.commands['cheatsheets.refresh']();
  assert.match(view.webview.html, /id="pin"[^>]* aria-pressed="true"/);
  assert.match(view.webview.html, /class="file-item active" data-file="02-python\.md"/);

  state.commands['cheatsheets.togglePin']();
  assert.equal(view.posted.at(-1).file, 'docker.md', 'releasing goes back to the file being edited');
  assert.deepEqual(storage.values, {});
});

test('the pin survives a restart, and moves to a sheet picked by hand', () => {
  const { view, storage } = setup(SHEETS, FOLLOW);
  view.send({ command: 'togglePin' });
  view.send({ command: 'load', file: 'docker.md' });
  assert.equal(switchTo(view, 'python'), null);
  const again = setup(SHEETS, FOLLOW, storage);
  assert.match(again.view.webview.html, /class="file-item active" data-file="docker\.md"/);
  assert.equal(switchTo(again.view, 'python'), null);
});

test('a pinned sheet that is deleted is released', () => {
  const { dir, view, storage } = setup(SHEETS, FOLLOW);
  view.send({ command: 'load', file: 'docker.md' });
  view.send({ command: 'togglePin' });
  fs.unlinkSync(path.join(dir, 'docker.md'));
  state.commands['cheatsheets.refresh']();
  assert.deepEqual(storage.values, {});
  assert.equal(switchTo(view, 'python'), '02-python.md');
});

test('following never shows the panel or moves the focus', () => {
  const { view } = setup(SHEETS, FOLLOW);
  view.visible = false;
  switchTo(view, 'python');
  assert.deepEqual(state.executed, []);
  assert.ok(view.posted.every(m => m.command === 'content'));

  // A panel that was never opened starts on the matching sheet.
  setup(SHEETS, FOLLOW);
  state.editor = { document: { languageId: 'dockerfile', uri: { fsPath: '/work/Dockerfile' } } };
  const late = fakeView();
  state.provider.resolveWebviewView(late);
  assert.match(late.webview.html, /class="file-item active" data-file="docker\.md"/);
  assert.equal(late.posted.length, 0);
});

test('turning the setting on follows the file already open', () => {
  const { view } = setup(SHEETS);
  switchTo(view, 'python');
  state.config.followEditor = true;
  state.configListeners.forEach(fn => fn({ affectsConfiguration: k => k === 'cheatsheets.followEditor' }));
  assert.match(view.webview.html, /class="file-item active" data-file="02-python\.md"/);
  assert.match(view.webview.html, /id="pin"/);
});

// ---- Subfolders ----

const { MAX_DEPTH, listSheets } = require('../src/files');
const { sheetFor } = require('../src/follow');

const listedFiles = view => Array.from(view.webview.html.matchAll(/<button class="file-item[^>]* data-file="([^"]*)"/g), m => m[1]);
const headings = view => Array.from(view.webview.html.matchAll(/<button class="group-name" aria-expanded="(\w+)" data-dir="([^"]*)"/g), m => [m[2], m[1]]);
const uri = (...parts) => (vscode.Uri.file(path.join(...parts)));
const settled = () => new Promise(r => setTimeout(r, 400));

// Links need a privilege on Windows that a test run may not have.
function link(t, target, at, type) {
  try {
    fs.symlinkSync(target, at, type);
    return true;
  } catch (e) {
    if (e.code !== 'EPERM') throw e;
    t.skip('links are not allowed here');
    return false;
  }
}

test('subfolders are groups, after the top-level sheets', () => {
  const { view } = setup({ 'z.md': 'z', 'work/git.md': 'g', 'work/api/rest.html': 'r', 'home/a.md': 'a', 'empty/notes.txt': 'x', 'a.md': 'a' });
  assert.deepEqual(listedFiles(view), ['a.md', 'z.md', 'home/a.md', 'work/git.md', 'work/api/rest.html']);
  assert.deepEqual(headings(view), [['home', 'true'], ['work', 'true'], ['work/api', 'true']]);
  // The list shows the short name; the path is in the tooltip.
  assert.match(view.webview.html, /title="work\/git\.md"[^>]*>\s*git\s*<\/button>/);
});

test('a flat folder has no headings, and only its sheets are listed', () => {
  const { view } = setup({ 'b.md': '# B', 'a.html': '<p>a</p>' });
  assert.deepEqual(headings(view), []);
  const list = view.webview.html.match(/<ul id="files"[^>]*>([\s\S]*?)<\/ul>/)[1];
  assert.equal(list, `
      <li role="none"><button class="file-item active" data-file="a.html" title="a.html" role="treeitem" tabindex="-1" aria-level="1" aria-posinset="1" aria-setsize="2" aria-selected="true">
        a
      </button></li>
      <li role="none"><button class="file-item " data-file="b.md" title="b.md" role="treeitem" tabindex="-1" aria-level="1" aria-posinset="2" aria-setsize="2" aria-selected="false">
        b
      </button></li>`);
});

test('sheets with the same name in different folders open separately and keep separate state', () => {
  const { view } = setup({ 'git.md': '# Top', 'work/git.md': '# Work', 'home/git.md': '# Home' });
  for (const [file, title] of [['work/git.md', 'Work'], ['home/git.md', 'Home'], ['git.md', 'Top']]) {
    view.send({ command: 'load', file });
    // The panel keeps ticked boxes under this name, which for a top-level sheet is the file name as before.
    assert.equal(view.posted.at(-1).file, file);
    assert.match(view.posted.at(-1).html, new RegExp(`<h1>${title}</h1>`));
  }
});

test('search covers subfolders and tells same-named sheets apart', () => {
  const { view } = setup({ 'git.md': 'stash', 'work/git.md': 'stash', 'work/other.md': 'none' });
  const { files, html } = searchFor(view, 'stash');
  assert.deepEqual(files, ['git.md', 'work/git.md']);
  assert.match(html, /<span class="result-name">work\/git<\/span>/);
});

test('a closed group stays closed after a refresh and a restart, and can be opened again', () => {
  const files = { 'a.md': 'a', 'work/git.md': 'g', 'work/api/rest.md': 'r' };
  const { view, storage } = setup(files);
  view.send({ command: 'toggleGroup', dir: 'work', collapsed: true });
  state.commands['cheatsheets.refresh']();
  assert.deepEqual(headings(view), [['work', 'false'], ['work/api', 'true']]);
  assert.match(view.webview.html, /data-dir="work"[\s\S]*?<\/button>\s*<ul role="group" hidden>/);
  const restarted = setup(files, {}, storage);
  assert.deepEqual(headings(restarted.view), [['work', 'false'], ['work/api', 'true']]);
  restarted.view.send({ command: 'toggleGroup', dir: 'work', collapsed: false });
  state.commands['cheatsheets.refresh']();
  assert.deepEqual(headings(restarted.view)[0], ['work', 'true']);
  assert.equal(storage.values.collapsedFolders, undefined);
});

test('hidden folders and node_modules are left out, and so is anything too deep', () => {
  const deep = Array.from({ length: MAX_DEPTH }, (_, i) => `d${i}`).join('/');
  const { view } = setup({ 'a.md': 'a', '.git/x.md': 'x', 'node_modules/p/README.md': 'x', 'w/node_modules/p.md': 'x', [`${deep}/in.md`]: 'in', [`${deep}/more/out.md`]: 'out' });
  assert.deepEqual(listedFiles(view), ['a.md', `${deep}/in.md`]);
});

test('group names are escaped', () => {
  const { view } = setup({ [`${tag('b')}'x/a.md`]: 'a' });
  assert.match(view.webview.html, onWindows ? /data-dir="&amp;lt;b&amp;gt;&#39;x"/ : /data-dir="&lt;b&gt;&#39;x"/);
  assert.doesNotMatch(view.webview.html.split('<script>')[0], onWindows ? /&lt;b&gt;'x/ : /<b>'x/);
});

test('a loop of linked folders is not followed', t => {
  const { dir, view } = setup({ 'a.md': 'a', 'work/git.md': 'g' });
  if (!link(t, dir, path.join(dir, 'work', 'loop'), 'dir')) return;
  link(t, path.join(dir, 'work'), path.join(dir, 'again'), 'dir');
  state.commands['cheatsheets.refresh']();
  assert.deepEqual(listedFiles(view), ['a.md', 'work/git.md']);
  view.send({ command: 'load', file: 'work/loop/a.md' });
  assert.equal(view.posted.length, 0);
});

test('nothing outside the folder can be listed or opened, by name or by link', t => {
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'outside-'));
  fs.writeFileSync(path.join(outside, 'secret.md'), 'SECRET');
  const { dir, view } = setup({ 'a.md': 'a', 'work/git.md': 'g' });
  const name = path.basename(outside);
  for (const file of [`../${name}/secret.md`, `work/../../${name}/secret.md`, `..\\${name}\\secret.md`, path.join(outside, 'secret.md'),
    'work/../a.md', './a.md', 'work\\git.md', 'work', '', null, 7, { a: 1 }, ['a.md']]) {
    view.send({ command: 'load', file });
    assert.equal(view.posted.length, 0, JSON.stringify(file));
  }
  if (!link(t, path.join(outside, 'secret.md'), path.join(dir, 'link.md'))) return;
  link(t, outside, path.join(dir, 'linked'), 'dir');
  link(t, path.join(dir, 'work', 'git.md'), path.join(dir, 'own.md'));
  link(t, path.join(dir, 'gone.md'), path.join(dir, 'broken.md'));
  state.commands['cheatsheets.refresh']();
  assert.deepEqual(listedFiles(view), ['a.md', 'own.md', 'work/git.md'], 'a link to a sheet inside the folder still works');
  for (const file of ['link.md', 'linked/secret.md']) view.send({ command: 'load', file });
  assert.equal(view.posted.length, 0);

  // A listed sheet swapped for a link afterwards, before the list is looked up again.
  fs.rmSync(path.join(dir, 'work', 'git.md'));
  link(t, path.join(outside, 'secret.md'), path.join(dir, 'work', 'git.md'));
  view.send({ command: 'load', file: 'work/git.md' });
  assert.equal(view.posted.length, 0);
  assert.deepEqual(searchFor(view, 'SECRET').files, []);
});

test('adding, renaming or deleting a sheet or a whole subfolder updates the list', async () => {
  const { dir, view } = setup({ 'a.md': 'a', 'work/git.md': 'g' });
  const [watcher] = state.watchers;
  assert.equal(watcher.pattern.pattern, '**');
  fs.writeFileSync(path.join(dir, 'work', 'new.md'), 'n');
  watcher.onDidCreate.fire(uri(dir, 'work', 'new.md'));
  await settled();
  assert.deepEqual(listedFiles(view), ['a.md', 'work/git.md', 'work/new.md']);
  // A folder is reported by its own name only.
  fs.renameSync(path.join(dir, 'work'), path.join(dir, 'job'));
  watcher.onDidDelete.fire(uri(dir, 'work'));
  watcher.onDidCreate.fire(uri(dir, 'job'));
  await settled();
  assert.deepEqual(listedFiles(view), ['a.md', 'job/git.md', 'job/new.md']);
  fs.rmSync(path.join(dir, 'job'), { recursive: true });
  watcher.onDidDelete.fire(uri(dir, 'job'));
  await settled();
  assert.deepEqual(listedFiles(view), ['a.md']);
});

test('other files coming and going do not redraw the panel', async () => {
  const { dir, view } = setup({ 'a.md': 'a' });
  const [watcher] = state.watchers;
  view.webview.html = 'untouched';
  fs.mkdirSync(path.join(dir, 'node_modules'));
  fs.writeFileSync(path.join(dir, 'node_modules', 'x.md'), 'x');
  watcher.onDidCreate.fire(uri(dir, 'node_modules', 'x.md'));
  watcher.onDidCreate.fire(uri(dir, 'build.log'));
  watcher.onDidChange.fire(uri(dir, 'build.log'));
  await settled();
  assert.equal(view.webview.html, 'untouched');
  watcher.onDidChange.fire(uri(dir, 'a.md'));
  await settled();
  assert.match(view.webview.html, /data-file="a\.md"/);
});

test('following the editor finds sheets in subfolders, top level first', () => {
  const none = () => false;
  assert.equal(sheetFor(['work/python.md'], 'python', {}, none), 'work/python.md');
  assert.equal(sheetFor(['02-python.md', 'work/python.md'], 'python', {}, none), '02-python.md');
  const files = ['git.md', 'home/git.md', 'work/git.md'];
  for (const [given, sheet] of [['work/git.md', 'work/git.md'], ['work/git', 'work/git.md'], ['work\\git.md', 'work/git.md'], ['git.md', 'git.md']]) {
    assert.equal(sheetFor(files, 'x', { x: given }, none), sheet, given);
  }
  assert.equal(sheetFor(['home/tf.md'], 'x', { x: 'tf.md' }, none), 'home/tf.md');
});

test('1,000 sheets in 50 subfolders are listed quickly', async t => {
  const files = Object.fromEntries(Array.from({ length: 1000 }, (_, i) => [`g${i % 50}/s${i}.md`, `# Sheet ${i}\n\nsome text`]));
  const { dir, view } = setup(files);
  assert.equal(listedFiles(view).length, 1000);
  const time = async (what, body) => {
    const start = performance.now();
    await body();
    const ms = performance.now() - start;
    t.diagnostic(`${what}: ${ms.toFixed(1)} ms`);
    // Far above what it takes, so a slow machine doesn't fail it.
    assert.ok(ms < 5000, what);
  };
  await time('look through the folder', () => listSheets(dir));
  await time('refresh the panel', () => state.commands['cheatsheets.refresh']());
  await time('first search', () => firstSearch(view, 'Sheet 99'));
  await time('next search', () => searchFor(view, 'Sheet 999'));
  await time('open a sheet', () => view.send({ command: 'load', file: 'g7/s7.md' }));
});
