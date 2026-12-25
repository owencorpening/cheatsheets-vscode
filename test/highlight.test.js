const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const vm = require('vm');
const { state, fakeView } = require('./vscode-mock');
const ext = require('../src/extension');
const { highlight, renderMarkdown, HIGHLIGHT_CSS } = require('../src/highlight');
const { marked } = require('../media/marked.cjs');

const decode = s => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&');
const textOf = html => decode(html.replace(/<[^>]*>/g, ''));

function open(files) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cheatsheets-'));
  for (const [name, body] of Object.entries(files)) fs.writeFileSync(path.join(dir, name), body);
  Object.assign(state, { config: { folder: dir }, workspaceFolders: null, watchers: [], configListeners: [], editorListeners: [], editor: null });
  ext.activate({ extensionUri: { fsPath: path.join(__dirname, '..') }, subscriptions: [], workspaceState: { get: (k, d) => d, update() {} } });
  const view = fakeView();
  state.provider.resolveWebviewView(view);
  return view;
}

// ---- A page small enough to run the panel's own find and copy code on ----

class Node {
  constructor(name, data = '') { this.localName = name; this.data = data; this.childNodes = []; this.parentNode = null; this.attrs = {}; }
  get nodeType() { return this.localName ? 1 : 3; }
  get length() { return this.data.length; }
  get textContent() { return this.localName ? this.childNodes.map(n => n.textContent).join('') : this.data; }
  get className() { return this.attrs.class || ''; }
  set className(v) { this.attrs.class = v; }
  append(...nodes) { for (const n of nodes) { n.remove(); n.parentNode = this; this.childNodes.push(n); } }
  remove() { if (this.parentNode) { this.parentNode.childNodes = this.parentNode.childNodes.filter(n => n !== this); this.parentNode = null; } }
  replaceWith(...nodes) {
    const parent = this.parentNode;
    const at = parent.childNodes.indexOf(this);
    parent.childNodes.splice(at, 1, ...nodes);
    this.parentNode = null;
    nodes.forEach(n => { n.parentNode = parent; });
  }
  splitText(at) {
    const rest = new Node(null, this.data.slice(at));
    this.data = this.data.slice(0, at);
    rest.parentNode = this.parentNode;
    this.parentNode.childNodes.splice(this.parentNode.childNodes.indexOf(this) + 1, 0, rest);
    return rest;
  }
  normalize() {
    this.childNodes = this.childNodes.reduce((out, n) => {
      if (n.nodeType === 3 && !n.data) return out;
      if (n.nodeType === 3 && out.length && out.at(-1).nodeType === 3) out.at(-1).data += n.data;
      else out.push(n);
      return out;
    }, []);
    this.childNodes.forEach(n => n.localName && n.normalize());
  }
  setAttribute(k, v) { this.attrs[k] = v; }
  addEventListener(kind, run) { this[kind] = run; }
  all(test) { return this.childNodes.flatMap(n => (n.localName ? [...(test(n) ? [n] : []), ...n.all(test)] : [])); }
  // The page as HTML, with neighbouring pieces of text joined.
  get html() { return this.localName ? `<${this.localName}${this.className && ` class="${this.className}"`}>${this.childNodes.map(n => n.html).join('')}</${this.localName}>` : this.data; }
}

function page(html) {
  const content = new Node('main');
  let at = content;
  for (const [, tag, text] of html.matchAll(/(<[^>]+>)|([^<]+)/g)) {
    if (text) at.append(new Node(null, decode(text)));
    else if (tag.startsWith('</')) at = at.parentNode;
    else {
      const node = new Node(/^<([\w-]+)/.exec(tag)[1]);
      node.className = (/class="([^"]*)"/.exec(tag) || [])[1] || '';
      at.append(node);
      at = node;
    }
  }
  return content;
}

// The panel's script from one heading to the next, run on `content`.
function panel(content) {
  const script = open({ 'a.md': '# A' }).webview.html;
  const part = (from, to) => script.slice(script.indexOf(from), script.indexOf(to));
  const posted = [];
  const world = {
    Node: { TEXT_NODE: 3, ELEMENT_NODE: 1 },
    byId: () => content,
    vscode: { postMessage: m => posted.push(m) },
    document: {
      createElement: name => new Node(name),
      querySelectorAll: q => content.all(n => (q === '#content mark.found' ? n.localName === 'mark' : n.localName === 'pre'))
    }
  };
  vm.createContext(world);
  vm.runInContext(part('const SEPARATOR =', 'function showMatch') + part('const CODE_ACTIONS', 'let noticeTimer') +
    ';globalThis.found = () => matches;', world);
  return { world, posted };
}

const SAMPLES = {
  bash: 'git commit -m "it\'s <b> & $HOME" # done\nfor f in *.txt; do echo "$f"; done\ncat <<EOF\n<br>\nEOF',
  shell: 'ls -la | grep x', zsh: 'echo hi', console: '$ git status\nOn branch main',
  python: 'def f(x: int) -> str:\n\treturn f"{x}" if x > 1 else None  # c',
  javascript: 'const a = `x ${b < 1 ? "<i>" : "&amp;"} y`; // c', js: 'let a = 1', typescript: 'interface A<T> { b?: string }', ts: 'let a: number = 1',
  json: '{"a": [1, true, null, "x"]}', yaml: 'a: 1\nb: "x" # c', yml: 'a: 1', sql: "SELECT count(*) FROM t WHERE a <> 'x' -- c",
  html: '<!-- c --><p class="a">hi &amp; <script>let a = "</p>"</script></p>', css: 'a:hover { color: red; }',
  git: '$ git commit -m "x"\n# On branch main', diff: '-old\n+new', gitignore: '# c\nnode_modules/', gitconfig: '[user]\nname = A',
  docker: 'FROM node AS b\nRUN echo "x"', dockerfile: 'FROM a'
};

test('code blocks with a language are coloured, whatever the case of its name', () => {
  for (const [lang, code] of Object.entries(SAMPLES)) {
    assert.match(renderMarkdown('```' + lang + '\n' + code + '\n```'), /<pre><code class="language-[a-z]+">[\s\S]*<span class="tok-/, lang);
  }
  assert.match(renderMarkdown('```Python title="x"\nimport os\n```'), /<span class="tok-keyword">import<\/span>/);
  assert.match(renderMarkdown('~~~sh\necho hi\n~~~'), /tok-/);
});

test('no language, or an unknown one, renders exactly as before', () => {
  for (const sheet of ['```\nif x: return "a" # c\n```', '    if (a) return 1;\n', '```nosuch\nif x\n```', '```text\nif x\n```', '```constructor\nif x\n```',
    '```extend\nif x\n```', '```dfs\nif x\n```', 'Use `if (a) return` here', '# T\n\n| a |\n|---|\n| `ls` |\n\n- [ ] x']) {
    assert.equal(renderMarkdown(sheet), marked.parse(sheet, { gfm: true }), sheet);
  }
});

test('colouring never changes the text', () => {
  const odd = ['a\u00a0= "x\u00a0y"\u200b', '\tif  a :\n\n\n  b  ', '<script>alert(1)</script>', '&lt;b&gt; &amp;amp; &#39;', '"unclosed', '\u{1f600} = "é"'];
  for (const [lang, code] of Object.entries(SAMPLES)) {
    for (const text of [code, ...odd]) assert.equal(textOf(highlight(text, lang)), text, lang);
  }
});

test('code that contains HTML stays text', () => {
  for (const lang of Object.keys(SAMPLES)) {
    const html = renderMarkdown('```' + lang + '\n<img src=x onerror="a()"></code></pre><script>b()</script>\n```');
    assert.deepEqual([...new Set(html.match(/<\/?[a-z]+/g))].sort(), ['</code', '</pre', '</span', '<code', '<pre', '<span'].filter(t => html.includes(t)), lang);
    assert.doesNotMatch(html, /<(img|script)/);
  }
  assert.doesNotMatch(renderMarkdown('```js"><img\nlet a\n```'), /<img/);
});

test('copy, insert and send get the exact text of a coloured block', () => {
  for (const [lang, code] of Object.entries(SAMPLES)) {
    const content = page(renderMarkdown('```' + lang + '\n' + code + '\n```'));
    const { world, posted } = panel(content);
    world.addCodeButtons();
    const buttons = content.all(n => n.localName === 'button');
    assert.equal(buttons.length, 3);
    buttons.forEach(b => b.click());
    assert.deepEqual(posted.map(m => [m.command, m.text]), ['copyCode', 'insertCode', 'sendCode'].map(c => [c, code]), lang);
  }
});

test('find works inside coloured code, across colours, and leaves the page as it was', () => {
  const content = page(renderMarkdown('# git\n\n```bash\ngit commit -m "msg" # note\n```\n\nThe git tool'));
  const { world } = panel(content);
  const before = content.html;
  assert.ok(content.all(n => n.className === 'tok-string').length);
  for (const [query, count, pieces] of [['git', 3, 1], ['git commit -m "msg"', 1, 4], ['mmit -m', 1, 2], ['g" #', 1, 3], ['nothing', 0, 0]]) {
    world.markMatches(query);
    const found = world.found();
    assert.equal(found.length, count, query);
    if (count) {
      assert.equal(found.at(-1).map(m => m.textContent).join('').toLowerCase(), query);
      if (count === 1) assert.ok(found[0].length >= Math.min(pieces, 2), `${query}: ${found[0].length} pieces`);
    }
    world.clearMarks();
    content.normalize();
    assert.equal(content.html, before, query);
  }
});

test('search across sheets finds text that crosses colours', async () => {
  const view = open({ 'a.md': '```html\n<a href="x">\n```\n\n```bash\ngit commit --amend\n```', 'b.md': 'nothing' });
  for (const query of ['<a href="x">', 'git commit --amend']) {
    view.send({ command: 'search', query });
    await new Promise(done => setImmediate(done));
    const { html } = view.posted.at(-1);
    assert.match(html, /data-file="a\.md" data-count="1"/, query);
    assert.doesNotMatch(html, /tok-/);
  }
});

test('the panel shows coloured Markdown, first and later sheets, and leaves HTML sheets alone', async () => {
  const code = '<pre><code class="language-js">let a = 1</code></pre>';
  const view = open({ 'a.md': '```js\nlet a = 1\n```', 'b.html': code, 'c.md': '```js\nlet c\n```' });
  assert.match(view.webview.html, /<span class="tok-keyword">let<\/span>/);
  for (const file of ['b.html', 'c.md']) {
    view.send({ command: 'load', file });
    await new Promise(done => setImmediate(done));
    const { html } = view.posted.findLast(m => m.command === 'content');
    if (file === 'b.html') assert.equal(html, code);
    else assert.match(html, /tok-keyword/);
  }
});

// ---- Colours ----

const luminance = hex => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255)
  .map(v => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)).reduce((t, v, i) => t + v * [0.2126, 0.7152, 0.0722][i], 0);
const contrast = (a, b) => { const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };

test('every kind of theme has every colour, readable on its code background', () => {
  // The code block backgrounds of VS Code's default themes: Dark Modern, Light Modern, and the two high contrast ones.
  const themes = { 'body': '#2b2b2b', 'body.vscode-light': '#f2f2f2', 'body.vscode-high-contrast': '#000000', 'body.vscode-high-contrast-light': '#f2f2f2' };
  const used = [...HIGHLIGHT_CSS.matchAll(/var\((--tok-\w+)\)/g)].map(m => m[1]);
  assert.equal(used.length, 9);
  for (const [where, background] of Object.entries(themes)) {
    const rule = HIGHLIGHT_CSS.split('\n').find(line => line.trim().startsWith(where + ' {'));
    for (const name of used) {
      const colour = new RegExp(name + ': (#[0-9a-f]{6});').exec(rule);
      assert.ok(colour, `${where} ${name}`);
      assert.ok(contrast(colour[1], background) >= 4.5, `${where} ${name}: ${contrast(colour[1], background).toFixed(2)}`);
    }
  }
  assert.ok(open({ 'a.md': '# A' }).webview.html.includes(HIGHLIGHT_CSS));
});

test('nothing is loaded from the network, and nothing is added to the shared globals', () => {
  assert.equal(globalThis.Prism, undefined);
  assert.doesNotMatch(open({ 'a.md': '```js\nlet a\n```' }).webview.html, /<script[^>]+src|<link|@import|url\(/);
});

// ---- Speed ----

test('a 5,000-line sheet opens without a noticeable wait', t => {
  const block = lang => '```' + lang + '\n' + Array(4).fill(SAMPLES[lang]).join('\n') + '\n```\n\nSome text.\n\n';
  let sheet = '';
  while (sheet.split('\n').length < 5000) sheet += Object.keys(SAMPLES).map(block).join('');
  renderMarkdown(sheet);
  const time = run => { const start = performance.now(); run(); return performance.now() - start; };
  const plain = time(() => marked.parse(sheet, { gfm: true }));
  const coloured = time(() => renderMarkdown(sheet));
  t.diagnostic(`${sheet.split('\n').length} lines: ${plain.toFixed(0)} ms without colours, ${coloured.toFixed(0)} ms with`);
  assert.ok(coloured < 1000, `${coloured} ms`);
});

test('a block Prism would choke on stays plain, or stops the colouring soon', t => {
  const nasty = n => "select 'x from `t\n".repeat(n);
  const long = '```bash\n' + nasty(5000) + '```';
  assert.equal(renderMarkdown(long), marked.parse(long, { gfm: true }));
  const start = performance.now();
  const html = renderMarkdown(('```bash\n' + nasty(500) + '```\n\n').repeat(20) + '```js\nlet a\n```');
  t.diagnostic(`${(performance.now() - start).toFixed(0)} ms`);
  assert.ok(performance.now() - start < 5000);
  assert.doesNotMatch(html, /language-js">.*tok-/);
  assert.match(renderMarkdown('```js\nlet a\n```'), /tok-/, 'the next sheet starts fresh');
});
