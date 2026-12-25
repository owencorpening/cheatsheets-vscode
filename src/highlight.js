// Colours for code blocks in Markdown sheets. The text of a block is never changed: copy, insert, send
// and find all read it back from the page.
const { Marked } = require('../media/marked.cjs');
const { tokenize, languages } = require('../media/prism.cjs');

// Names people write after ``` that Prism doesn't know. Its own short names (js, py, sh, yml...) work already.
const ALIASES = {
  zsh: 'bash', console: 'shell-session', terminal: 'shell-session', ps1: 'powershell', pwsh: 'powershell',
  mjs: 'javascript', cjs: 'javascript', node: 'javascript', python3: 'python', jsonc: 'json', json5: 'json',
  htm: 'html', gitconfig: 'ini', cfg: 'ini', conf: 'ini', editorconfig: 'ini', dockerignore: 'ignore',
  patch: 'diff', make: 'makefile', golang: 'go', rs: 'rust', postgresql: 'sql', mysql: 'sql', sqlite: 'sql'
};
const NOT_LANGUAGES = ['plain', 'plaintext', 'text', 'txt', 'extend', 'insertBefore', 'DFS'];

// Prism names dozens of kinds of token. These get a colour; anything else keeps the normal text colour.
const KINDS = {
  comment: 'comment', prolog: 'comment', cdata: 'comment', 'triple-quoted-string': 'string', shebang: 'comment',
  keyword: 'keyword', atrule: 'keyword', rule: 'keyword', important: 'keyword', boolean: 'keyword', null: 'keyword',
  tag: 'keyword', doctype: 'keyword', directive: 'keyword', section: 'keyword', target: 'keyword',
  string: 'string', char: 'string', 'attr-value': 'string', regex: 'string', url: 'string', 'template-string': 'string',
  number: 'number', constant: 'variable', entity: 'number', datetime: 'number', date: 'number', time: 'number',
  function: 'function', command: 'function', 'macro': 'function',
  variable: 'variable', property: 'variable', key: 'variable', 'attr-name': 'variable', parameter: 'variable',
  environment: 'variable', selector: 'type', 'class-name': 'type', builtin: 'type', namespace: 'type', table: 'type',
  inserted: 'inserted', 'inserted-sign': 'inserted', deleted: 'deleted', 'deleted-sign': 'deleted', coord: 'type'
};

// A block that isn't really in its language can make Prism very slow, so there are limits.
const MAX_BLOCK = 10000; // characters
const MAX_TIME = 500; // milliseconds for one sheet

const escape = text => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

function grammarFor(lang) {
  const name = String(lang || '').trim().split(/\s/)[0].toLowerCase();
  const known = Object.hasOwn(ALIASES, name) ? ALIASES[name] : name;
  return Object.hasOwn(languages, known) && !NOT_LANGUAGES.includes(known) ? languages[known] : null;
}

// Prism's tokens as HTML. Prism can write HTML itself, but that replaces non-breaking spaces.
function toHtml(token) {
  if (typeof token === 'string') return escape(token);
  if (Array.isArray(token)) return token.map(toHtml).join('');
  const kind = [token.type].concat(token.alias || []).find(name => Object.hasOwn(KINDS, name));
  const inside = toHtml(token.content);
  return kind ? `<span class="tok-${KINDS[kind]}">${inside}</span>` : inside;
}

// The block's HTML with colours, or null to leave it plain.
function highlight(code, lang) {
  const grammar = grammarFor(lang);
  return grammar && code.length <= MAX_BLOCK ? toHtml(tokenize(code, grammar)) : null;
}

let spent = 0;
const coloured = new Marked({
  gfm: true,
  renderer: {
    code({ text, lang }) {
      if (spent > MAX_TIME) return false;
      const start = Date.now();
      const html = highlight(text.replace(/\n$/, '') + '\n', lang);
      spent += Date.now() - start;
      return html === null ? false : `<pre><code class="language-${escape(lang.trim().split(/\s/)[0])}">${html}</code></pre>\n`;
    }
  }
});

// A Markdown sheet as HTML, for the panel.
function renderMarkdown(raw) {
  spent = 0;
  return coloured.parse(raw);
}

// Close to Light+, Dark+ and the two high contrast themes of VS Code. Its own Markdown preview also picks colours
// by the kind of theme: a webview isn't told a theme's own code colours. VS Code changes these classes on
// <body> when the theme changes, so an open sheet follows by itself.
const PALETTES = {
  'body': ['#7ca668', '#569cd6', '#ce9178', '#b5cea8', '#dcdcaa', '#9cdcfe', '#4ec9b0', '#b5cea8', '#ce9178'],
  'body.vscode-light': ['#007000', '#0000ff', '#a31515', '#096d48', '#795e26', '#001080', '#1f6f87', '#096d48', '#a31515'],
  'body.vscode-high-contrast': ['#7ca668', '#569cd6', '#ce9178', '#b5cea8', '#dcdcaa', '#9cdcfe', '#4ec9b0', '#b5cea8', '#ce9178'],
  'body.vscode-high-contrast-light': ['#515151', '#0f4a85', '#a31515', '#096d48', '#5e2cbc', '#001080', '#185e73', '#096d48', '#a31515']
};
const NAMES = ['comment', 'keyword', 'string', 'number', 'function', 'variable', 'type', 'inserted', 'deleted'];
const HIGHLIGHT_CSS = Object.entries(PALETTES)
  .map(([where, colours]) => `  ${where} { ${colours.map((c, i) => `--tok-${NAMES[i]}: ${c};`).join(' ')} }`)
  .concat(NAMES.map(name => `  .tok-${name} { color: var(--tok-${name}); }`)).join('\n');

module.exports = { highlight, renderMarkdown, HIGHLIGHT_CSS };
