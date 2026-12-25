// What a screen reader is told, as far as the page's HTML goes. What the keys do is tested in a real VS Code
// (test/vscode/keyboard.test.js).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { state, fakeView } = require('./vscode-mock');
const ext = require('../src/extension');

function open(files, config = {}, kept = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cheatsheets-'));
  for (const [name, body] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
    fs.writeFileSync(path.join(dir, name), body);
  }
  Object.assign(state, { config: { folder: dir, ...config }, workspaceFolders: null, watchers: [], configListeners: [], editorListeners: [], editor: null });
  ext.activate({ extensionUri: { fsPath: path.join(__dirname, '..') }, subscriptions: [], workspaceState: { get: (key, other) => kept[key] ?? other, update() {} } });
  const view = fakeView();
  state.provider.resolveWebviewView(view);
  return view;
}

const FILES = { 'a.md': '# A needle', 'b.html': '<p>needle, needle</p>', 'work/git.md': '# Git', 'work/api/rest.md': '# Rest' };
const attributes = tag => Object.fromEntries([...tag.matchAll(/([\w-]+)="([^"]*)"/g)].map(m => [m[1], m[2]]));
const treeItems = html => [...html.matchAll(/<button [^>]*role="treeitem"[^>]*>/g)].map(m => attributes(m[0]));

test('the list is a tree that gives each item its level, its place, and whether it is open', () => {
  const items = treeItems(open(FILES, {}, { collapsedFolders: ['work/api'] }).webview.html);
  assert.deepEqual(items.map(x => [x['data-file'] || x['data-dir'], x['aria-level'], x['aria-posinset'], x['aria-setsize'], x['aria-selected'], x['aria-expanded']]), [
    ['a.md', '1', '1', '3', 'true', undefined],
    ['b.html', '1', '2', '3', 'false', undefined],
    ['work', '1', '3', '3', undefined, 'true'],
    ['work/git.md', '2', '1', '2', 'false', undefined],
    ['work/api', '2', '2', '2', undefined, 'false'],
    ['work/api/rest.md', '3', '1', '1', 'false', undefined]
  ]);
});

test('search results are items too, and their number of matches is more than a bare number', () => {
  const view = open(FILES);
  view.send({ command: 'search', query: 'needle' });
  const { html } = view.posted.at(-1);
  assert.deepEqual(treeItems(html).map(x => [x['data-file'], x['aria-posinset'], x['aria-setsize']]), [['a.md', '1', '2'], ['b.html', '2', '2']]);
  assert.match(html, /<span class="result-count">2<\/span><span class="spoken"> matches<\/span>/);
});

test('every button and box in the panel has a name, and so do the sheet and its frame', () => {
  const follow = { followEditor: true };
  for (const files of [FILES, { 'b.html': '<p>b</p>' }, {}]) {
    const page = open(files, follow).webview.html.replace(/<(script|style)>[\s\S]*?<\/\1>/g, '');
    for (const [, tag, inside] of page.matchAll(/(<button[^>]*>)([\s\S]*?)<\/button>/g)) {
      const text = inside.replace(/<[^>]*>/g, '').trim();
      assert.ok(attributes(tag)['aria-label'] || /\w/.test(text), `${tag} has no name`);
    }
    for (const [tag] of page.matchAll(/<(input|iframe)(?: [\w-]+(?:="[^"]*")?)*>/g)) assert.ok(attributes(tag)['aria-label'] || attributes(tag).title, `${tag} has no name`);
  }
  assert.match(open({ 'x/b & c.html': '<p>b</p>' }).webview.html, /<div id="content" lang="" role="region" aria-label="x\/b &amp; c" tabindex="-1"><iframe srcdoc="<p>b<\/p>" title="x\/b &amp; c"/);
  assert.match(open(FILES).webview.html, /<div id="content" lang="" role="region" aria-label="a" tabindex="0">/);
});

test('nothing in the panel moves by itself or slides, so there is no motion to reduce', () => {
  const css = open(FILES).webview.html.match(/<style>([\s\S]*?)<\/style>/)[1];
  assert.doesNotMatch(css, /transition|animation|scroll-behavior/);
});
