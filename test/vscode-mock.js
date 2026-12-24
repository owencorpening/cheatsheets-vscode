// Minimal stand-in for the `vscode` module so the extension can be tested with plain Node.
const Module = require('module');

const state = {
  config: { folder: '' },
  workspaceFolders: null,
  commands: {},
  executed: [],
  watchers: [],
  configListeners: [],
  provider: null,
  clipboard: '',
  editor: null,
  terminal: null,
  newTerminals: [],
  warnings: [],
  answer: undefined,
  editorListeners: []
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
  Selection: class { constructor(start, end) { this.start = start; this.end = end; } },
  env: { clipboard: { writeText(text) { state.clipboard = text; return Promise.resolve(); } } },
  Uri: { file: p => ({ fsPath: p, scheme: 'file' }) },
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
    registerWebviewViewProvider(id, provider) { state.provider = provider; return { dispose() {} }; }
  },
  commands: {
    registerCommand(id, fn) { state.commands[id] = fn; return { dispose() {} }; },
    executeCommand(id, ...args) { state.executed.push([id, ...args]); return Promise.resolve(); }
  },
  workspace: {
    get workspaceFolders() { return state.workspaceFolders; },
    getConfiguration() { return { get: (k, d) => (k in state.config ? state.config[k] : d) }; },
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
