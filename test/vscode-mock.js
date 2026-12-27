// Minimal stand-in for the `vscode` module so the extension can be tested with plain Node.
const Module = require('module');
const fs = require('fs');
const path = require('path');

const state = {
  config: { folder: '' },
  workspaceFolders: null,
  commands: {},
  executed: [],
  watchers: [],
  configListeners: [],
  provider: null,
  clipboard: '',
  external: [],
  editor: null,
  terminal: null,
  newTerminals: [],
  warnings: [],
  answer: undefined,
  editorListeners: [],
  // What the user types, picks and is told, and the files opened in an editor.
  typed: undefined,
  inputs: [],
  picked: undefined,
  pickers: [],
  errors: [],
  infos: [],
  opened: [],
  saved: [],
  workspaceValue: undefined,
  // The remote machine of a remote window: this folder on disk stands for its "/". Reads are counted.
  remoteRoot: null,
  remoteDown: false,
  remoteReads: 0
};

class Uri {
  constructor(scheme, authority, p) { Object.assign(this, { scheme, authority, path: p }); }
  static parse(text) { const [, scheme, rest] = /^([^:]+):(.*)$/.exec(text); return new Uri(scheme, '', rest); }
  static file(p) {
    const slashed = p.replace(/\\/g, '/');
    const uri = new Uri('file', '', slashed.startsWith('/') ? slashed : `/${slashed}`);
    uri.local = p;
    return uri;
  }
  static joinPath(uri, ...names) { return uri.with({ path: path.posix.join(uri.path, ...names) }); }
  static remote(p) { return new Uri('vscode-remote', 'ssh-remote+box', p); }
  get fsPath() { return this.local || this.path; }
  with({ path: p }) { return new Uri(this.scheme, this.authority, p); }
  toString() { return `${this.scheme}://${this.authority}${this.path}`; }
}

const FileType = { Unknown: 0, File: 1, Directory: 2, SymbolicLink: 64 };
const kind = s => (s.isDirectory() ? 2 : s.isFile() ? 1 : 0);

// As VS Code reports files: a link has its own bit, next to the kind of file it leads to.
async function onRemote(uri, read) {
  if (uri.scheme !== 'vscode-remote') throw new Error(`not a remote file: ${uri}`);
  state.remoteReads++;
  await new Promise(done => setImmediate(done));
  if (state.remoteDown) throw Object.assign(new Error('disconnected'), { code: 'Unavailable' });
  try {
    return read(path.join(state.remoteRoot, uri.path));
  } catch (e) {
    throw Object.assign(new Error(e.message), { code: e.code === 'ENOENT' ? 'FileNotFound' : 'Unknown' });
  }
}
function typeOf(target) {
  const link = fs.lstatSync(target).isSymbolicLink();
  try { return kind(fs.statSync(target)) | (link ? 64 : 0); } catch { return 64; }
}
const remoteFs = {
  readDirectory: uri => onRemote(uri, p => fs.readdirSync(p).map(name => [name, typeOf(path.join(p, name))])),
  stat: uri => onRemote(uri, p => { const s = fs.statSync(p); return { type: typeOf(p), mtime: s.mtimeMs, size: s.size }; }),
  // As VS Code does it: missing folders are made, and an existing file is replaced.
  writeFile: (uri, bytes) => onRemote(uri, p => { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, bytes); }),
  readFile: uri => onRemote(uri, p => new Uint8Array(fs.readFileSync(p)))
};

function emitter() {
  const fns = [];
  const ev = fn => { fns.push(fn); return { dispose() {} }; };
  ev.fire = (...a) => fns.forEach(f => f(...a));
  return ev;
}

// A text editor holding `text`, with [start, end] offsets for each selection.
function fakeEditor(text, ...ranges) {
  const editor = {
    text,
    selections: ranges.map(([start, end]) => ({ start, end })),
    writable: true,
    edit(callback) {
      if (!editor.writable) return Promise.resolve(false);
      const edits = [];
      callback({ replace: (range, value) => edits.push({ range, value }) });
      let shift = 0;
      editor.selections = edits.sort((a, b) => a.range.start - b.range.start).map(({ range, value }) => {
        const start = range.start + shift;
        editor.text = editor.text.slice(0, start) + value + editor.text.slice(range.end + shift);
        shift += value.length - (range.end - range.start);
        return { start, end: start + value.length };
      });
      return Promise.resolve(true);
    }
  };
  return editor;
}

function fakeTerminal() {
  return { sent: [], shown: 0, exitStatus: undefined, show() { this.shown++; }, sendText(...args) { this.sent.push(args); } };
}

const vscode = {
  Range: class { constructor(...at) { this.at = at; } },
  Selection: class { constructor(start, end) { this.start = start; this.end = end; } },
  ExtensionKind: { UI: 1, Workspace: 2 },
  ConfigurationTarget: { Global: 1, Workspace: 2, WorkspaceFolder: 3 },
  env: { get remoteName() { return state.remoteRoot ? 'ssh-remote' : undefined; }, openExternal(uri) { state.external.push(`${uri.scheme}:${uri.path}`); return Promise.resolve(true); }, clipboard: { writeText(text) { state.clipboard = text; return Promise.resolve(); } } },
  Uri,
  FileType,
  RelativePattern: class { constructor(base, pattern) { this.base = base; this.pattern = pattern; } },
  languages: {
    // Enough of VS Code's glob matching for the tests: ** crosses folders, * doesn't.
    match({ pattern }, document) {
      const source = pattern.replace(/[.+^$()|[\]\\]/g, '\\$&')
        .replace(/\*\*\/|\*/g, m => (m === '*' ? '[^/]*' : '(?:.*/)?'));
      return new RegExp(`^${source}$`).test(document.uri.fsPath) ? 10 : 0;
    }
  },
  window: {
    onDidChangeActiveTextEditor(fn) { state.editorListeners.push(fn); return { dispose() {} }; },
    get activeTextEditor() { return state.editor || undefined; },
    get activeTerminal() { return state.terminal || undefined; },
    createTerminal() { const t = fakeTerminal(); state.newTerminals.push(t); return t; },
    showWarningMessage(...args) { state.warnings.push(args); return Promise.resolve(state.answer); },
    showErrorMessage(text) { state.errors.push(text); return Promise.resolve(); },
    showInformationMessage(text) { state.infos.push(text); return Promise.resolve(); },
    // state.typed is the name, or a function that is given the box's options.
    async showInputBox(options) { state.inputs.push(options); return typeof state.typed === 'function' ? state.typed(options) : state.typed; },
    showOpenDialog(options) { state.pickers.push(options); return Promise.resolve(state.picked && [state.picked]); },
    // Opening a file makes its editor the active one, which the extension hears about.
    async showTextDocument(uri, options) {
      state.opened.push([uri.toString(), options]);
      state.editor = { document: { uri, languageId: uri.path.endsWith('.md') ? 'markdown' : 'html' } };
      state.editorListeners.forEach(fn => fn(state.editor));
      return state.editor;
    },
    registerWebviewViewProvider(id, provider) { state.provider = provider; return { dispose() {} }; }
  },
  commands: {
    registerCommand(id, fn) { state.commands[id] = fn; return { dispose() {} }; },
    executeCommand(id, ...args) { state.executed.push([id, ...args]); return Promise.resolve(); }
  },
  workspace: {
    fs: remoteFs,
    get workspaceFolders() { return state.workspaceFolders; },
    getConfiguration() {
      return {
        get: (k, d) => (k in state.config ? state.config[k] : d),
        inspect: () => ({ workspaceValue: state.workspaceValue }),
        async update(k, value, target) {
          state.config[k] = value;
          state.saved.push([k, value, target]);
          state.configListeners.forEach(fn => fn({ affectsConfiguration: name => name === `cheatsheets.${k}` }));
        }
      };
    },
    onDidChangeConfiguration(fn) { state.configListeners.push(fn); return { dispose() {} }; },
    createFileSystemWatcher(pattern) {
      const w = {
        pattern, disposed: false,
        onDidCreate: emitter(), onDidChange: emitter(), onDidDelete: emitter(),
        dispose() { this.disposed = true; }
      };
      state.watchers.push(w);
      return w;
    }
  }
};

const origLoad = Module._load;
Module._load = function (request, ...rest) {
  if (request === 'vscode') return vscode;
  return origLoad.call(this, request, ...rest);
};

// A fake webview view, as VS Code would pass to resolveWebviewView.
function fakeView() {
  const listeners = [];
  const view = {
    visible: true,
    posted: [],
    webview: {
      options: {},
      html: '',
      onDidReceiveMessage(fn) { listeners.push(fn); return { dispose() {} }; },
      postMessage(m) { view.posted.push(m); return Promise.resolve(true); }
    },
    send(msg) { listeners.forEach(fn => fn(msg)); }
  };
  return view;
}

module.exports = { vscode, state, fakeView, fakeEditor, fakeTerminal };
