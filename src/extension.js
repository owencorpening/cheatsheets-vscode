const fs = require('fs');
const os = require('os');
const vscode = require('vscode');
const { marked } = require('../media/marked.cjs');
const { SEPARATOR, INLINE_TAGS, findAll, htmlToText, markdownPieces, searchSheets } = require('./search');
const { renderMarkdown, HIGHLIGHT_CSS } = require('./highlight');
const { sheetFor } = require('./follow');
const { groupSheets, isSheet } = require('./files');
const { readPage, reveal } = require('./find');
const { findTarget, imageType, isRelative, resolve } = require('./links');
const { CLASH, LocalStore, NO_FOLDER, findStore, when, whenAll } = require('./store');
const { displayName, newSheetName, shortName } = require('./names');

let panel = null;

const MAX_BACK = 50;
const LOOK_AGAIN = 2000; // ms

// Reading many sheets for a search is done in slices, with a break after each: VS Code runs all extensions in one
// process, so they would all wait. By the amount of text, and each sheet counts as a little text more.
const SLICE = 200000; // characters
const PER_SHEET = 2000;
const SAY_READING = 300; // ms before the panel says that sheets are being read

// Runs a generator that yields how much it has done. The answer at once if that's under one slice, or else a promise.
function inSlices(steps) {
  const slice = () => {
    for (let done = 0; done < SLICE;) {
      const step = steps.next();
      if (step.done) return step;
      done += step.value;
    }
    return null;
  };
  const first = slice();
  if (first) return first.value;
  return new Promise((resolve, reject) => {
    const next = () => {
      try {
        const last = slice();
        if (last) resolve(last.value);
        else setImmediate(next);
      } catch (e) {
        reject(e);
      }
    };
    setImmediate(next);
  });
}

function activate(context) {
  const provider = new CheatsheetViewProvider(context.extensionUri, context.workspaceState, context.extension && context.extension.extensionKind);
  context.subscriptions.push(provider);

  context.subscriptions.push(
    vscode.window.registerWebviewViewProvider('cheatsheets.panel', provider, {
      webviewOptions: { retainContextWhenHidden: true }
    })
  );

  context.subscriptions.push(
    vscode.commands.registerCommand('cheatsheets.refresh', () => provider.refresh())
  );

  context.subscriptions.push(
    vscode.commands.registerCommand('cheatsheets.search', () => provider.focusBox('focusSearch'))
  );

  context.subscriptions.push(
    vscode.commands.registerCommand('cheatsheets.find', () => provider.focusBox('openFind'))
  );

  context.subscriptions.push(
    vscode.commands.registerCommand('cheatsheets.togglePin', () => provider.togglePin())
  );

  context.subscriptions.push(
    vscode.commands.registerCommand('cheatsheets.back', () => provider.goBack())
  );

  context.subscriptions.push(
    vscode.commands.registerCommand('cheatsheets.edit', () => provider.editSheet()),
    vscode.commands.registerCommand('cheatsheets.new', () => provider.newSheet()),
    vscode.commands.registerCommand('cheatsheets.chooseFolder', () => provider.chooseFolder())
  );

  context.subscriptions.push(
    vscode.window.onDidChangeActiveTextEditor(editor => provider.follow(editor))
  );

  // Show the Cheatsheets panel, or hide the secondary sidebar if it is already showing.
  context.subscriptions.push(
    vscode.commands.registerCommand('cheatsheets.toggle', () => {
      if (provider.isVisible()) {
        vscode.commands.executeCommand('workbench.action.closeAuxiliaryBar');
      } else {
        provider.show();
      }
    })
  );

  context.subscriptions.push(
    vscode.workspace.onDidChangeConfiguration(e => {
      if (e.affectsConfiguration('cheatsheets.followEditor') || e.affectsConfiguration('cheatsheets.sheetMap')) {
        provider.follow(vscode.window.activeTextEditor);
      }
      if (e.affectsConfiguration('cheatsheets.folder') || e.affectsConfiguration('cheatsheets.followEditor')) {
        provider.refresh();
      }
    })
  );
}

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

// The list is a tree, as in VS Code's Explorer: one Tab stop, and arrow keys inside. The page's script moves the stop.
function treeItem(level, index, count, selected) {
  return `role="treeitem" tabindex="-1" aria-level="${level}" aria-posinset="${index + 1}" aria-setsize="${count}"${selected === undefined ? '' : ` aria-selected="${selected}"`}`;
}

class CheatsheetViewProvider {
  constructor(extensionUri, storage, kind) {
    this._extensionUri = extensionUri;
    // It runs on the remote machine only if there's no computer of the user's to run on, as in Codespaces in a browser.
    this._onRemote = !!vscode.env.remoteName && kind === vscode.ExtensionKind.Workspace;
    this._storage = storage;
    this._view = null;
    // The pinned sheet stays open until it's released, also after VS Code restarts.
    this._pinned = storage.get('pinnedSheet', null);
    this._active = this._pinned;
    // The sheets shown before this one, the latest last.
    this._back = [];
    this._watcher = null;
    this._watchedKey = null;
    // Answers from a remote folder can arrive late. Each kind of request has a number, and only the newest counts.
    this._turns = { follow: 0, load: 0, render: 0 };
    this._refreshTimer = null;
    this._returnTimer = null;
    this._query = '';
    this._texts = new Map();
    this._reading = null;
    // The sheets found by the last look through the folder, and the groups the user has closed.
    this._store = null;
    this._files = null;
    this._collapsed = new Set(storage.get('collapsedFolders', []));
    this._pendingFocus = null;
  }

  // Show the panel, with the keyboard in it. Now and then VS Code shows a hidden panel without giving it the keyboard,
  // so the page is asked to say so, and then it's given once more.
  async show() {
    await vscode.commands.executeCommand('cheatsheets.panel.focus');
    if (this._view) this._view.webview.postMessage({ command: 'checkFocus' });
  }

  isVisible() {
    return !!(this._view && this._view.visible);
  }

  dispose() {
    if (this._watcher) this._watcher.dispose();
    clearTimeout(this._refreshTimer);
    clearTimeout(this._imageTimer);
    clearTimeout(this._readingTimer);
    this._awaitFolder(null);
  }

  // Watch the cheatsheets folder so added, renamed, or edited files show up without a manual Refresh.
  _watch(store) {
    const key = store && store.key;
    if (key === this._watchedKey) return;
    if (this._watcher) this._watcher.dispose();
    this._watcher = null;
    this._watchedKey = key;
    if (!store) return;
    // Everything, not only sheets: a subfolder that is renamed or deleted is reported by its own name alone.
    const pattern = new vscode.RelativePattern(store.uri, '**');
    this._watcher = vscode.workspace.createFileSystemWatcher(pattern);
    let sheetChanged = false;
    const images = uri => {
      if (!uri || !imageType(uri.path)) return;
      clearTimeout(this._imageTimer);
      this._imageTimer = setTimeout(() => this._view && this._view.webview.postMessage({ command: 'imagesChanged' }), 300);
    };
    const later = uri => {
      if (uri && !store.canMatter(uri)) return;
      if (!uri || isSheet(uri.path)) sheetChanged = true;
      clearTimeout(this._refreshTimer);
      this._refreshTimer = setTimeout(() => {
        // The panel is only redrawn when there is something new to show.
        const changed = sheetChanged;
        sheetChanged = false;
        if (changed) return this.refresh();
        when(this._getFiles(store), old => {
          const before = old.join('\n');
          return when(this._getFiles(store, true), files => { if (files.join('\n') !== before) this.refresh(); });
        });
      }, 300);
    };
    this._watcher.onDidCreate(uri => { images(uri); later(uri); });
    this._watcher.onDidDelete(uri => { images(uri); later(uri); });
    this._watcher.onDidChange(uri => { images(uri); if (!uri || isSheet(uri.path)) later(uri); });
  }

  // A folder that isn't there, because it was removed or its drive isn't connected, may come back. VS Code can't
  // always report that: on Windows its watcher stops with an error when the folder goes. So look now and then, until
  // there are sheets and they stay the same.
  _awaitFolder(store, found = '') {
    clearTimeout(this._returnTimer);
    this._returnTimer = null;
    if (!store) return;
    const timer = this._returnTimer = setTimeout(() => {
      // Not the direct way to ask: a network drive can take long to answer, and VS Code would wait too.
      fs.access(store.folder, missing => {
        if (timer !== this._returnTimer || store !== this._getStore()) return;
        const files = missing ? '' : store.list().join('\n');
        if (files && files === found) return this._awaitFolder(null);
        this._awaitFolder(store, files);
        if (files === found) return;
        // A new watcher, as the old one may have stopped.
        this._watchedKey = null;
        this.refresh();
      });
    }, LOOK_AGAIN);
    // Not a reason for the program to keep running.
    timer.unref();
  }

  resolveWebviewView(webviewView) {
    this._view = webviewView;
    // The page gets no files by address, not even the open project's. Images are read here and sent to it.
    webviewView.webview.options = { enableScripts: true, localResourceRoots: [] };
    when(this.follow(vscode.window.activeTextEditor, false), () => this._render());

    webviewView.webview.onDidReceiveMessage(msg => {
      if (msg.command === 'load') this._load(msg.file);
      if (msg.command === 'openLink') this._openLink(String(msg.href));
      if (msg.command === 'openWeb') this._openWeb(String(msg.url));
      if (msg.command === 'back') this.goBack();
      if (msg.command === 'image') this._sendImage(String(msg.file), String(msg.src));
      if (msg.command === 'toggleGroup') this._setCollapsed(String(msg.dir), msg.collapsed === true);
      if (msg.command === 'togglePin') this.togglePin();
      if (msg.command === 'search') {
        this._query = String(msg.query || '');
        this._postResults();
      }
      // The panel's script has started, so it can take the focus a command asked for.
      if (msg.command === 'ready' && this._pendingFocus) {
        webviewView.webview.postMessage({ command: this._pendingFocus });
        this._pendingFocus = null;
      }
      if (msg.command === 'noFocus' && this.isVisible()) vscode.commands.executeCommand('cheatsheets.panel.focus');
      if (msg.command === 'copyCode') this._copyCode(String(msg.text));
      if (msg.command === 'insertCode') this._insertCode(String(msg.text));
      if (msg.command === 'sendCode') this._sendCode(String(msg.text));
      if (msg.command === 'newSheet') this.newSheet();
      if (msg.command === 'chooseFolder') this.chooseFolder();
    });
  }

  // Open the current sheet in an editor. Saving it there changes the file, and the watcher does the rest.
  async editSheet() {
    const store = this._getStore();
    if (!store) return this._offerFolder('No cheatsheets folder is set.');
    const file = this._active;
    if (!file) {
      await vscode.commands.executeCommand('cheatsheets.panel.focus');
      return vscode.window.showInformationMessage('Open a cheatsheet in the panel first, then edit it.');
    }
    if (!await this._canOpen(file)) {
      this.refresh();
      return vscode.window.showErrorMessage(`${file} is no longer in your cheatsheets folder.`);
    }
    return this._openEditor(store, file);
  }

  async _openEditor(store, file, options = {}) {
    try {
      await vscode.window.showTextDocument(store.at(file), { preview: false, ...options });
    } catch (e) {
      vscode.window.showErrorMessage(`Could not open ${file}: ${e.message}`);
    }
  }

  // Ask for a name, make a Markdown sheet next to the open one, and show it in the panel and in an editor.
  async newSheet() {
    let store = this._getStore();
    if (!store) {
      if (!await this._offerFolder('Choose a folder for your cheatsheets first.')) return;
      store = this._getStore();
      if (!store) return;
    }
    const open = (await this._getFiles(store)).includes(this._active) ? this._active : '';
    const dir = open.slice(0, Math.max(open.lastIndexOf('/'), 0));
    const place = store instanceof LocalStore ? store.at(dir).fsPath : store.at(dir).path;
    const pathOf = name => (dir ? `${dir}/${name}.md` : `${name}.md`);
    const clash = name => `There is already a sheet called ${pathOf(name)}.`;
    const typed = await vscode.window.showInputBox({
      title: 'New Cheatsheet',
      prompt: `A Markdown sheet in ${place}`,
      placeHolder: 'Name, for example docker',
      validateInput: async value => {
        const { name, problem } = newSheetName(value);
        // Nothing typed yet isn't a mistake to point out.
        if (problem) return value.trim() ? problem : undefined;
        try {
          return await store.exists(pathOf(name)) ? clash(name) : undefined;
        } catch {
          // It can't be looked up now, for example with the connection down. Making the sheet will say why.
          return undefined;
        }
      }
    });
    if (typed === undefined) return;
    const { name, problem } = newSheetName(typed);
    if (problem) return vscode.window.showErrorMessage(problem);
    try {
      await store.create(dir, `${name}.md`, `# ${name}\n\n`);
    } catch (e) {
      if (e.code === CLASH) return vscode.window.showErrorMessage(clash(name));
      if (e.code === NO_FOLDER) return this._offerFolder(`This folder can't be found: ${place}`);
      return vscode.window.showErrorMessage(`Could not make ${pathOf(name)}: ${e.message}`);
    }
    // The folder setting may have changed while the name was typed.
    if (store === this._getStore()) await this._select(store, pathOf(name));
    // Ready to type, below the heading.
    return this._openEditor(store, pathOf(name), { selection: new vscode.Range(2, 0, 2, 0) });
  }

  // Show the panel with a sheet that was just made: in the list, not in search results, and in open groups.
  async _select(store, file) {
    this._turns.load++;
    this._setActive(file);
    if (this._pinned) this._setPinned(file);
    this._query = '';
    file.split('/').slice(0, -1).forEach((_, i, names) => {
      const dir = names.slice(0, i + 1).join('/');
      if (this._collapsed.has(dir)) this._setCollapsed(dir, false);
    });
    await this._getFiles(store, true);
    if (this._view) await this._render();
    // The cursor is for the editor that opens next.
    await vscode.commands.executeCommand('cheatsheets.panel.focus', { preserveFocus: true });
  }

  // Say what's missing, with a button to choose the folder. True once one is chosen.
  async _offerFolder(text) {
    const choose = 'Choose Folder';
    return await vscode.window.showWarningMessage(text, choose) === choose && this.chooseFolder();
  }

  // Pick the cheatsheets folder and save it as the setting. True once it's saved.
  async chooseFolder() {
    const config = vscode.workspace.getConfiguration('cheatsheets');
    const store = this._getStore();
    const start = config.get('folder', '').trim() && store instanceof LocalStore && store.exists('') ? store.uri : vscode.Uri.file(os.homedir());
    // Starting at a file: address makes this the picker for the computer Cheatsheets runs on: the user's own, also in
    // a remote window. In Codespaces in a browser that is the remote one.
    const where = this._onRemote ? ', on the remote machine' : vscode.env.remoteName ? ', on your own computer' : '';
    const picked = await vscode.window.showOpenDialog({
      title: `Choose your cheatsheets folder${where}`,
      openLabel: 'Use This Folder',
      canSelectFiles: false,
      canSelectFolders: true,
      canSelectMany: false,
      defaultUri: start
    });
    if (!picked || !picked[0]) return false;
    if (picked[0].scheme !== 'file') {
      vscode.window.showErrorMessage('That folder isn\'t on your own computer. To use it, type its full path in the "Cheatsheets: Folder" setting.');
      return false;
    }
    // A workspace's own setting wins over the user's, so change the one in use.
    const { workspaceValue } = config.inspect('folder') || {};
    const target = workspaceValue === undefined ? vscode.ConfigurationTarget.Global : vscode.ConfigurationTarget.Workspace;
    try {
      await config.update('folder', picked[0].fsPath, target);
    } catch (e) {
      vscode.window.showErrorMessage(`Could not save the folder: ${e.message}`);
      return false;
    }
    await vscode.commands.executeCommand('cheatsheets.panel.focus');
    return true;
  }

  // Change which sheet is open, and remember the one before.
  _setActive(file) {
    if (this._active && this._active !== file) this._back = [...this._back, this._active].slice(-MAX_BACK);
    this._active = file;
  }

  // Open the sheet picked in the list, or the one a link leads to, at a heading if the link names one.
  _load(file, fragment = '', missing = null) {
    const turn = ++this._turns.load;
    return when(this._canOpen(file), ok => {
      if (turn !== this._turns.load) return;
      if (!ok) return missing && this._notify(missing);
      this._setActive(file);
      // With a pin on, it moves to the sheet picked by hand.
      if (this._pinned) this._setPinned(file);
      return this._renderFile(file, fragment ? { fragment } : {});
    });
  }

  // A relative link in the open sheet was clicked.
  _openLink(href) {
    if (!this._active || !isRelative(href)) return;
    const to = resolve(this._active, href);
    if (!to) return this._notify(`That link leads outside your cheatsheets folder: ${href}`);
    if (!isSheet(to.file)) return this._notify(`Only .md and .html sheets open here, not ${to.file}`);
    const turn = ++this._turns.load;
    return when(this._listedAs(to.file), file => {
      if (turn !== this._turns.load) return;
      if (file === this._active) return this._view.webview.postMessage({ command: 'goTo', fragment: to.fragment });
      return this._load(file, to.fragment, `There is no sheet called ${to.file}`);
    });
  }

  // A web link in an HTML sheet. VS Code opens those in Markdown sheets by itself, but doesn't see these.
  _openWeb(url) {
    if (/^(https?|mailto):/i.test(url)) return vscode.env.openExternal(vscode.Uri.parse(url));
  }

  // Go back to the sheet that was open before this one, skipping any that are gone.
  async goBack() {
    const turn = ++this._turns.load;
    let file = null;
    while (!file && this._back.length) {
      const last = this._back.pop();
      const ok = last !== this._active && await this._canOpen(last);
      // Another sheet was opened while a remote folder was asked.
      if (turn !== this._turns.load) return;
      if (ok) file = last;
    }
    if (!file) return this._view && this._notify('There is no earlier sheet');
    this._active = file;
    if (this._pinned) this._setPinned(file);
    if (this._view) return this._renderFile(file, { back: true });
  }

  // Send the page an image that the sheet `file` shows. Only images inside the cheatsheets folder are read.
  _sendImage(file, src) {
    const store = this._getStore();
    const to = store && isRelative(src) ? resolve(file, src) : null;
    const type = to && imageType(to.file);
    return when(type ? store.readImage(to.file) : null, found => {
      const answer = { command: 'image', file, src };
      if (found && found.bytes) answer.url = `data:${type};base64,${found.bytes.toString('base64')}`;
      else if (found) answer.problem = `This image is over 20 MB: ${to.file}`;
      else if (!to) answer.problem = `This image is outside your cheatsheets folder: ${src}`;
      else answer.problem = type ? `Image not found in your cheatsheets folder: ${to.file}` : `Not an image that can be shown: ${to.file}`;
      this._view.webview.postMessage(answer);
    });
  }

  // Show the panel and put the cursor in the search box or the find bar.
  async focusBox(command) {
    const loaded = !!this._view;
    if (!loaded) this._pendingFocus = command;
    await vscode.commands.executeCommand('cheatsheets.panel.focus');
    if (loaded) this._view.webview.postMessage({ command });
  }

  _isFollowing() {
    return vscode.workspace.getConfiguration('cheatsheets').get('followEditor', false) === true;
  }

  // Open the sheet that matches the file in `editor`. This only changes what the panel holds: it never shows
  // a hidden panel or takes the focus.
  follow(editor, show = true) {
    const turn = ++this._turns.follow;
    if (!editor || this._pinned || !this._isFollowing()) return;
    const store = this._getStore();
    if (!store) return;
    const loads = this._turns.load;
    return when(this._getFiles(store), files => {
      // The user may have moved on, pinned a sheet or picked one by hand while a remote folder was read.
      if (turn !== this._turns.follow || loads !== this._turns.load || this._pinned) return;
      const { document } = editor;
      const map = vscode.workspace.getConfiguration('cheatsheets').get('sheetMap', {});
      // A sheet open for editing matches itself, not the sheet about Markdown or HTML.
      const own = document.uri && store.nameOf(document.uri);
      return when(!own || files.includes(own) ? own : store.sameAs(files, own), sheet => {
        if (turn !== this._turns.follow || loads !== this._turns.load || this._pinned) return;
        const file = files.includes(sheet) ? sheet : sheetFor(files, document.languageId, map,
          pattern => vscode.languages.match({ pattern }, document) > 0);
        if (!file || file === this._active) return;
        this._setActive(file);
        if (this._view && show) return this._renderFile(file);
      });
    });
  }

  // Hold the open sheet, or release it and go back to following the editor.
  togglePin() {
    if (!this._isFollowing() || !(this._pinned || this._active)) return;
    this._setPinned(this._pinned ? null : this._active);
    this.follow(vscode.window.activeTextEditor);
  }

  _setPinned(file) {
    this._pinned = file;
    this._storage.update('pinnedSheet', file || undefined);
    if (this._view) this._view.webview.postMessage({ command: 'pinned', pinned: !!file });
  }

  // A short message at the bottom of the panel.
  _notify(text) {
    this._view.webview.postMessage({ command: 'notice', text });
  }

  async _copyCode(text) {
    await vscode.env.clipboard.writeText(text);
    this._notify('Copied');
  }

  // Write at the cursor of the active editor, or at each cursor when there are several.
  async _insertCode(text) {
    const editor = vscode.window.activeTextEditor;
    if (!editor) return this._notify('No editor is open to insert into');
    const done = await editor.edit(edit => editor.selections.forEach(s => edit.replace(s, text)));
    if (!done) return this._notify('Could not insert into this editor');
    // Leave the cursor after the new text, ready to type.
    editor.selections = editor.selections.map(s => new vscode.Selection(s.end, s.end));
    await vscode.commands.executeCommand('workbench.action.focusActiveEditorGroup');
    this._notify('Inserted');
  }

  // Put the text at the terminal's prompt. Pressing Enter is left to the user.
  async _sendCode(text) {
    // Blank lines around the text would run it, and so can some control characters.
    const lines = text.replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '').replace(/^\n+|\s+$/g, '');
    if (!lines) return;
    const count = lines.split('\n').length;
    if (count > 1) {
      const send = 'Send to Terminal';
      const choice = await vscode.window.showWarningMessage(`Send ${count} lines to the terminal?`, {
        modal: true,
        detail: 'The terminal may run each line as it arrives. The last line waits for you to press Enter.'
      }, send);
      if (choice !== send) return;
    }
    const active = vscode.window.activeTerminal;
    const terminal = active && active.exitStatus === undefined ? active : vscode.window.createTerminal();
    terminal.show();
    terminal.sendText(lines, false);
    this._notify('Sent to the terminal');
  }

  refresh() {
    if (this._view) this._render();
  }

  // The folder in use, or null. The same one is kept while the setting and the window's folders lead to it.
  _getStore() {
    const setting = vscode.workspace.getConfiguration('cheatsheets').get('folder', '').trim();
    const store = findStore(setting, vscode.workspace.workspaceFolders);
    if (!store || !this._store || store.key !== this._store.key) {
      this._store = store;
      this._back = [];
      this._files = null;
      this._texts = new Map();
      this._reading = null;
    }
    return this._store;
  }

  // The sheets in the folder. They are looked up again on every refresh, and the watcher causes one when they
  // change, so typing a search or switching files doesn't read the whole folder each time.
  _getFiles(store, again = false) {
    if (store !== this._store) return store.list();
    if (again || !this._files) this._files = store.list();
    return this._files;
  }

  // Only files that are listed can be opened, and only while they really are inside the cheatsheets folder.
  _canOpen(file) {
    const store = this._getStore();
    if (!store || typeof file !== 'string') return false;
    const listed = when(this._getFiles(store), files => files.includes(file) ||
      when(this._getFiles(store, true), fresh => fresh.includes(file)));
    return when(listed, ok => ok && store.isInside(file));
  }

  // The name in the list of the sheet that a link calls `file`. Windows and macOS don't mind other capitals, so a link
  // to Git.md opens git.md there, as it does in other programs. If nothing in the list is that file, the name as it is.
  _listedAs(file) {
    const store = this._getStore();
    if (!store || file === this._active) return file;
    return when(this._getFiles(store), files => (files.includes(file) ? file
      : when(this._getFiles(store, true), fresh => (fresh.includes(file) ? file : when(store.sameAs(fresh, file), same => same || file)))));
  }

  // Remember a closed group, also after VS Code restarts.
  _setCollapsed(dir, collapsed) {
    if (collapsed) this._collapsed.add(dir);
    else this._collapsed.delete(dir);
    this._storage.update('collapsedFolders', this._collapsed.size ? [...this._collapsed] : undefined);
  }

  _render() {
    const turn = ++this._turns.render;
    const store = this._getStore();
    this._watch(store);
    if (!this._returnTimer && store instanceof LocalStore && !store.exists('')) this._awaitFolder(store);
    return when(store ? this._getFiles(store, true) : [], files => {
      if (turn !== this._turns.render) return;
      // Keep the open cheatsheet across refreshes; fall back to the first file.
      const active = files.includes(this._active) ? this._active : (files[0] || '');
      this._active = active || null;
      // A pinned sheet that was deleted or renamed can't be held any longer.
      if (this._pinned && files.length > 0 && !files.includes(this._pinned)) this._setPinned(null);
      return when(active ? this._readSheet(store, active) : '', content => {
        if (turn !== this._turns.render) return;
        // Another sheet was opened while this one was read from a remote folder.
        if (this._active !== (active || null)) return this._render();
        this._view.webview.html = this._getHtml(store, files, active, content, active.endsWith('.html'));
      });
    });
  }

  // more: where to show it, { fragment } or { back: true }. The start if neither.
  _renderFile(file, more = {}) {
    const store = this._getStore();
    return when(this._canOpen(file), ok => ok && when(this._readSheet(store, file), content => {
      if (this._active !== file) return;
      this._view.webview.postMessage({ command: 'content', html: content, file, isHtml: file.endsWith('.html'), ...more });
    }));
  }

  _postResults() {
    const query = this._query;
    clearTimeout(this._readingTimer);
    if (!query.trim()) return;
    const store = this._getStore();
    const reading = store ? this._getSheets(store) : [];
    if (typeof reading.then === 'function') {
      this._readingTimer = setTimeout(() => this._view.webview.postMessage({ command: 'reading' }), SAY_READING);
    }
    return when(reading, sheets => {
      if (query !== this._query || store !== this._store) return;
      clearTimeout(this._readingTimer);
      const results = searchSheets(sheets, query);
      this._view.webview.postMessage({ command: 'results', query, html: this._getResultsHtml(results) });
    });
  }

  // The visible text of every sheet. A sheet is only read again after it changes on disk.
  _getSheets(store) {
    // Typing a search asks for this at every key. While the folder is being read, they all wait for that.
    if (this._reading) return this._reading;
    const list = this._getFiles(store);
    const read = file => store.read(file, this._texts.get(file)?.stamp);
    const sheets = when(when(list, files => {
      if (store instanceof LocalStore) return inSlices(this._readTexts(store, files, read));
      return whenAll(files.map(read), found => inSlices(this._readTexts(store, files, (file, i) => found[i])));
    }), texts => {
      if (store !== this._store) return [];
      this._texts = texts;
      // The folder changed meanwhile, so look again. Only what is new is read.
      if (this._files !== list) {
        this._reading = null;
        return this._getSheets(store);
      }
      return [...texts].map(([file, { text }]) => ({ file, name: displayName(file), text }));
    });
    if (typeof sheets.then !== 'function') return sheets;
    const reading = this._reading = sheets.finally(() => { if (this._reading === reading) this._reading = null; });
    return reading;
  }

  // The text of each file, for inSlices. It stops when another folder is chosen.
  * _readTexts(store, files, read) {
    const texts = new Map();
    for (const [i, file] of files.entries()) {
      if (store !== this._store) break;
      const found = read(file, i);
      // An unreadable sheet can still be found by its name.
      let entry = { stamp: null, text: '' };
      if (found && found.raw === undefined) entry = this._texts.get(file) || entry;
      else if (found) {
        entry.stamp = found.stamp;
        for (const piece of file.endsWith('.html') ? [found.raw] : markdownPieces(found.raw)) {
          entry.text += htmlToText(this._toHtml(file, piece, true));
          yield piece.length;
        }
        yield PER_SHEET;
      }
      texts.set(file, entry);
    }
    return texts;
  }

  _getResultsHtml(results) {
    if (!results.length) return '<li class="no-results">No matches</li>';
    return results.map(({ file, name, count, snippet }, i) => `
      <li role="none"><button class="file-item result ${file === this._active ? 'active' : ''}" data-file="${escapeHtml(file)}" data-count="${count}" title="${escapeHtml(file)}" ${treeItem(1, i, results.length, file === this._active)}>
        <span class="result-name">${escapeHtml(name)}</span>${count > 1 ? `<span class="result-count">${count}</span><span class="spoken"> matches</span>` : ''}
        ${snippet ? `<span class="result-text">${escapeHtml(snippet.before)}<mark>${escapeHtml(snippet.match)}</mark>${escapeHtml(snippet.after)}</span>` : ''}
      </button></li>`).join('');
  }

  // For search only the text counts, so colouring the code is skipped: it takes longer than the rest.
  _toHtml(file, raw, forSearch = false) {
    if (file.endsWith('.html')) return raw;
    if (!forSearch) return renderMarkdown(raw);
    // GFM: tables, task lists (- [ ] / - [x]), strikethrough, autolinks.
    return marked.parse(raw, { gfm: true });
  }

  _readSheet(store, file) {
    return when(store.read(file), found => (found
      ? this._toHtml(file, found.raw)
      : '<p style="color:var(--vscode-errorForeground)">Could not read file.</p>'));
  }

  _getHtml(store, files, activeFile, initialContent, initialIsHtml = false) {
    const listItems = ({ files: own, groups }, level = 1) => own.map((f, i) => `
      <li role="none"><button class="file-item ${f === activeFile ? 'active' : ''}" data-file="${escapeHtml(f)}" title="${escapeHtml(f)}" ${treeItem(level, i, own.length + groups.length, f === activeFile)}>
        ${escapeHtml(shortName(f))}
      </button></li>`).join('') + groups.map((group, i) => {
      const open = !this._collapsed.has(group.dir);
      return `
      <li class="group" role="none">
        <button class="group-name" aria-expanded="${open}" data-dir="${escapeHtml(group.dir)}" title="${escapeHtml(group.dir)}" ${treeItem(level, own.length + i, own.length + groups.length)}><svg viewBox="0 0 16 16" aria-hidden="true"><path d="M6 4l4 4-4 4"/></svg><span>${escapeHtml(group.name)}</span></button>
        <ul role="group"${open ? '' : ' hidden'}>${listItems(group, level + 1)}
        </ul>
      </li>`;
    }).join('');
    const fileListItems = listItems(groupSheets(files));

    const where = !store || !store.alsoLocal ? '' : '<br>This path isn\'t on your computer, so it was looked for on the remote machine.';
    const noFolderMsg = !store
      ? `<div class="empty"><p>No cheatsheets folder set.</p><button onclick="ask('chooseFolder')">Choose folder</button></div>`
      : files.length === 0
      ? `<div class="empty"><p>No .md or .html files found in:<br><code>${escapeHtml(store.label)}</code>${where}</p><button onclick="ask('newSheet')">New sheet</button> <button onclick="ask('chooseFolder')">Choose folder</button></div>`
      : '';

    // srcdoc is decoded once before it is parsed, so & is escaped too (first):
    // otherwise a sheet's &lt;branch&gt; turns into a tag and disappears.
    const initialHtml = initialIsHtml
      ? `<iframe srcdoc="${initialContent.replace(/&/g, '&amp;').replace(/"/g, '&quot;')}" title="${escapeHtml(displayName(activeFile))}" style="width:100%;height:100%;border:none;"></iframe>`
      : initialContent;

    return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body {
    font-family: var(--vscode-font-family);
    font-size: var(--vscode-font-size);
    color: var(--vscode-foreground);
    background: var(--vscode-sideBar-background);
    height: 100vh;
    display: flex;
    overflow: hidden;
  }
  #sidebar {
    width: 160px;
    min-width: 120px;
    max-width: 200px;
    background: var(--vscode-sideBar-background);
    border-right: 1px solid var(--vscode-sideBarSectionHeader-border, #444);
    overflow-y: auto;
    /* The search box stays at the top. Keep it off the item that has the focus. */
    scroll-padding-top: 40px;
    flex-shrink: 0;
  }
  [hidden] { display: none !important; }
  /* For screen readers only. */
  .spoken { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
  :focus-visible { outline: 1px solid var(--vscode-focusBorder); outline-offset: -1px; }
  #search-box {
    position: sticky;
    top: 0;
    padding: 6px;
    background: var(--vscode-sideBar-background);
    display: flex;
    gap: 4px;
  }
  #pin {
    display: flex;
    flex-shrink: 0;
    padding: 3px;
    color: var(--vscode-icon-foreground, var(--vscode-foreground));
    background: none;
    border: 1px solid transparent;
    border-radius: 3px;
    cursor: pointer;
  }
  #pin:hover { background: var(--vscode-toolbar-hoverBackground, var(--vscode-list-hoverBackground)); }
  #pin[aria-pressed="true"] {
    color: var(--vscode-inputOption-activeForeground, var(--vscode-foreground));
    background: var(--vscode-inputOption-activeBackground);
    border-color: var(--vscode-inputOption-activeBorder, var(--vscode-focusBorder));
  }
  #pin svg { width: 16px; height: 16px; fill: none; stroke: currentColor; stroke-width: 1.2; }
  #pin[aria-pressed="true"] svg { fill: currentColor; }
  input[type="text"] {
    width: 100%;
    min-width: 0;
    padding: 3px 6px;
    font-family: inherit;
    font-size: 12px;
    color: var(--vscode-input-foreground);
    background: var(--vscode-input-background);
    border: 1px solid var(--vscode-input-border, transparent);
    border-radius: 2px;
  }
  input[type="text"]::placeholder { color: color-mix(in srgb, var(--vscode-input-foreground) 75%, var(--vscode-input-background)); opacity: 1; }
  input[type="text"]:focus { outline: 1px solid var(--vscode-focusBorder); outline-offset: -1px; }
  #sidebar ul { list-style: none; padding: 4px 0; }
  .file-item {
    display: block;
    width: 100%;
    padding: 6px 10px;
    font-family: inherit;
    text-align: left;
    background: none;
    border: none;
    cursor: pointer;
    font-size: 12px;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    border-left: 2px solid transparent;
    color: var(--vscode-foreground);
  }
  .file-item:hover { background: var(--vscode-list-hoverBackground); }
  .file-item.active {
    background: var(--vscode-list-activeSelectionBackground);
    color: var(--vscode-list-activeSelectionForeground);
    border-left-color: var(--vscode-focusBorder);
  }
  #sidebar .group ul { padding: 0 0 0 10px; }
  .group-name {
    display: flex;
    align-items: center;
    gap: 2px;
    width: 100%;
    padding: 6px 10px 6px 4px;
    font-family: inherit;
    font-size: 12px;
    font-weight: 600;
    text-align: left;
    color: var(--vscode-foreground);
    background: none;
    border: none;
    cursor: pointer;
  }
  .group-name:hover { background: var(--vscode-list-hoverBackground); }
  .group-name span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .group-name svg { width: 14px; height: 14px; flex-shrink: 0; fill: none; stroke: currentColor; stroke-width: 1.4; }
  .group-name[aria-expanded="true"] svg { transform: rotate(90deg); }
  .file-item.result { white-space: normal; }
  /* The full name of the item the keyboard is on, as there's no pointing at it for a tooltip. */
  .file-item:focus-visible, .group-name:focus-visible span { white-space: normal; overflow-wrap: anywhere; }
  .file-item.active:focus-visible { outline-color: var(--vscode-list-activeSelectionForeground, var(--vscode-focusBorder)); }
  .result-name { font-weight: 600; overflow-wrap: anywhere; }
  .result-count { float: right; margin-left: 6px; font-size: 11px; }
  .result-text { display: block; font-size: 11px; line-height: 1.4; overflow-wrap: anywhere; }
  .no-results { padding: 6px 10px; font-size: 12px; color: var(--vscode-descriptionForeground); }
  /* One text colour in every match: a link's or a code colour can be hard to read on the match's background. */
  mark { color: var(--vscode-foreground); background: var(--vscode-editor-findMatchHighlightBackground, rgba(234, 92, 0, 0.33)); }
  mark.current {
    /* As in an HTML sheet. The theme's own colour for this suits an editor's text, not all of a sheet's. */
    color: #000;
    background: #ff9632;
    outline: 1px solid var(--vscode-focusBorder);
  }
  /* The high contrast themes mark matches with lines, not colours. */
  body.vscode-high-contrast mark { color: var(--vscode-foreground); background: var(--vscode-sideBar-background); outline: 1px dashed var(--vscode-contrastActiveBorder, var(--vscode-focusBorder)); }
  body.vscode-high-contrast mark.current { outline: 2px solid var(--vscode-contrastActiveBorder, var(--vscode-focusBorder)); }
  #main { flex: 1; min-width: 0; display: flex; flex-direction: column; }
  #find-bar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 4px;
    padding: 6px;
    background: var(--vscode-editorWidget-background, var(--vscode-sideBar-background));
    border-bottom: 1px solid var(--vscode-widget-border, #444);
  }
  #find-bar #find-input { flex: 1 1 110px; width: auto; }
  #find-status { font-size: 11px; white-space: nowrap; color: var(--vscode-descriptionForeground); }
  #find-bar button {
    min-width: 24px;
    min-height: 24px;
    padding: 2px 6px;
    font-size: 12px;
    color: var(--vscode-foreground);
    background: none;
    border: none;
    border-radius: 3px;
    cursor: pointer;
  }
  #find-bar button:hover { background: var(--vscode-toolbar-hoverBackground, var(--vscode-list-hoverBackground)); }
  #content {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    padding: 12px 16px;
    line-height: 1.6;
  }
  #content h1 { font-size: 1.3em; margin: 0.8em 0 0.4em; }
  #content h2 { font-size: 1.1em; margin: 0.8em 0 0.4em; border-bottom: 1px solid var(--vscode-widget-border); padding-bottom: 2px; }
  #content h3 { font-size: 1em; margin: 0.6em 0 0.3em; }
  #content p { margin: 0.4em 0; }
  #content ul, #content ol { padding-left: 1.4em; margin: 0.4em 0; }
  #content li { margin: 0.2em 0; }
  #content code {
    font-family: var(--vscode-editor-font-family);
    font-size: 0.88em;
    background: var(--vscode-textCodeBlock-background);
    padding: 1px 5px;
    border-radius: 3px;
  }
  #content pre {
    background: var(--vscode-textCodeBlock-background);
    padding: 10px 12px;
    border-radius: 4px;
    overflow-x: auto;
    margin: 0.6em 0;
  }
  #content pre:focus-visible { outline-color: var(--vscode-foreground); }
  #content pre code { background: none; padding: 0; color: var(--vscode-foreground); }
  /* A high contrast theme's colour for inline code is only readable on its own background. */
  body.vscode-high-contrast #content :not(pre) > code { background: var(--vscode-textPreformat-background, var(--vscode-textCodeBlock-background)); }
${HIGHLIGHT_CSS}
  .code-block { position: relative; margin: 0.6em 0; }
  #content .code-block pre { margin: 0; }
  .code-actions {
    /* On the block's top edge, clear of its first line, which a narrow panel would otherwise hide. */
    position: absolute;
    top: -17px;
    right: 4px;
    display: flex;
    opacity: 0;
    background: var(--vscode-editorWidget-background, var(--vscode-sideBar-background));
    border: 1px solid var(--vscode-widget-border, #444);
    border-radius: 4px;
  }
  #content > .code-block:first-child .code-actions { top: 0; }
  .code-block:hover .code-actions, .code-actions:focus-within { opacity: 1; }
  .code-actions button {
    display: flex;
    padding: 4px;
    color: var(--vscode-icon-foreground, var(--vscode-foreground));
    background: none;
    border: none;
    border-radius: 3px;
    cursor: pointer;
  }
  .code-actions button:hover { background: var(--vscode-toolbar-hoverBackground, var(--vscode-list-hoverBackground)); }
  .code-actions svg { width: 16px; height: 16px; fill: none; stroke: currentColor; stroke-width: 1.2; }
  #notice {
    position: fixed;
    right: 12px;
    bottom: 12px;
    padding: 4px 10px;
    font-size: 12px;
    color: var(--vscode-notifications-foreground, var(--vscode-foreground));
    background: var(--vscode-notifications-background, var(--vscode-editorWidget-background));
    border: 1px solid var(--vscode-widget-border, #444);
    border-radius: 4px;
  }
  /* Kept in the page while empty: a screen reader may miss text in a box that appears together with it. */
  #notice:empty { padding: 0; border: none; }
  #content table {
    border-collapse: collapse;
    width: 100%;
    font-size: 0.9em;
    margin: 0.6em 0;
  }
  #content th, #content td {
    border: 1px solid var(--vscode-widget-border);
    padding: 4px 8px;
    text-align: left;
  }
  #content th { background: var(--vscode-textCodeBlock-background); font-weight: 600; }
  #content:focus:not(:focus-visible) { outline: none; }
  #content:focus-visible, #content.frame-focus { outline: 2px solid var(--vscode-focusBorder); outline-offset: -2px; }
  #content img { max-width: 100%; }
  #content img.no-image { padding: 2px 6px; border: 1px dashed var(--vscode-widget-border, #888); font-size: 0.9em; }
  #content a { color: var(--vscode-textLink-foreground); }
  #content blockquote {
    border-left: 3px solid var(--vscode-focusBorder);
    padding-left: 10px;
    margin: 0.5em 0;
  }
  #content hr { border: none; border-top: 1px solid var(--vscode-widget-border); margin: 0.8em 0; }
  .empty {
    padding: 20px;
    text-align: center;
    color: var(--vscode-descriptionForeground);
    font-size: 12px;
    line-height: 1.8;
  }
  .empty button {
    margin-top: 10px;
    padding: 4px 10px;
    background: var(--vscode-button-background);
    color: var(--vscode-button-foreground);
    border: none;
    border-radius: 3px;
    cursor: pointer;
    font-size: 11px;
  }
  .empty code { font-size: 11px; word-break: break-all; }
  /* Too narrow for both side by side, also when zoomed in: the list goes above the sheet. */
  @media (max-width: 339px) {
    body { flex-direction: column; }
    #sidebar {
      width: 100%;
      max-width: none;
      max-height: 40%;
      border-right: none;
      border-bottom: 1px solid var(--vscode-sideBarSectionHeader-border, #444);
    }
    #main { min-height: 0; }
  }
</style>
</head>
<body>
  ${files.length > 0 ? `<div id="sidebar" role="navigation" aria-label="Cheatsheets">
    <div id="search-box"><input id="search" type="text" placeholder="Search all sheets" aria-label="Search all sheets" spellcheck="false" value="${escapeHtml(this._query)}">${this._isFollowing() ? `
      <button id="pin" aria-label="Pin this sheet" aria-pressed="${!!this._pinned}"><svg viewBox="0 0 16 16" aria-hidden="true"><path d="M5.5 2.5h5M6.5 2.5v4l-2 3h7l-2-3v-4M8 9.5v4.5"/></svg></button>` : ''}</div>
    <ul id="files" role="tree" aria-label="Sheets">${fileListItems}</ul>
    <ul id="results" role="tree" aria-label="Search results" hidden></ul>
  </div>` : ''}
  <div id="main">
    <div id="find-bar" role="search" aria-label="Find in this sheet" hidden>
      <input id="find-input" type="text" placeholder="Find in this sheet" aria-label="Find in this sheet" spellcheck="false">
      <span id="find-status" role="status"></span>
      <button id="find-prev" title="Previous match (Shift+Enter)" aria-label="Previous match">&#8593;</button>
      <button id="find-next" title="Next match (Enter)" aria-label="Next match">&#8595;</button>
      <button id="find-close" title="Close (Esc)" aria-label="Close find">&#10005;</button>
    </div>
    <div id="content" lang=""${activeFile ? ` role="region" aria-label="${escapeHtml(displayName(activeFile))}"` : ''} tabindex="${activeFile && !initialIsHtml ? 0 : -1}">${noFolderMsg || initialHtml}</div>
  </div>
  <div id="notice" role="status"></div>
  <div id="spoken" class="spoken" role="status"></div>
<script>
  const vscode = acquireVsCodeApi();
  let active = ${JSON.stringify(activeFile).replace(/</g, '\\u003c')};

  let activeIsHtml = ${initialIsHtml};
  const byId = id => document.getElementById(id);

  // ---- Opening a sheet from the list or from a search result ----

  let findAfterLoad = null;

  function setActive(file) {
    active = file;
    document.querySelectorAll('.file-item').forEach(x => {
      x.classList.toggle('active', x.dataset.file === active);
      x.setAttribute('aria-selected', x.dataset.file === active);
    });
    setTabStops();
  }

  const sheetName = file => file.replace(/\\.(md|html)$/, '');

  // ---- The list by keyboard: one Tab stop, and arrow keys inside, as in the Explorer ----

  const trees = ['files', 'results'].map(byId).filter(Boolean);
  const itemsOf = tree => Array.from(tree.querySelectorAll('[role="treeitem"]')).filter(x => !x.parentElement.closest('ul[hidden]') || tree.hidden);

  function setTabStop(tree, item) {
    tree.querySelectorAll('[role="treeitem"][tabindex="0"]').forEach(x => { if (x !== item) x.tabIndex = -1; });
    if (item) item.tabIndex = 0;
  }

  // On the item that has the focus, or else the open sheet, the closed group it's in, or the first item.
  function setTabStops() {
    trees.forEach(tree => {
      const items = itemsOf(tree);
      const open = tree.querySelector('.file-item.active');
      let stop = items.find(x => x === document.activeElement) || items.find(x => x === open);
      for (let up = open && open.closest('ul'); !stop && up && up !== tree; up = up.parentElement.closest('ul')) {
        stop = items.find(x => x === up.previousElementSibling);
      }
      setTabStop(tree, stop || items[0]);
    });
  }

  const tabStop = tree => tree && tree.querySelector('[role="treeitem"][tabindex="0"]');
  const shownTree = () => trees.find(tree => !tree.hidden);

  function treeKeys(e) {
    const item = e.target.closest('[role="treeitem"]');
    if (!item || e.ctrlKey || e.altKey || e.metaKey) return;
    const items = itemsOf(e.currentTarget);
    const at = items.indexOf(item);
    const open = item.getAttribute('aria-expanded');
    let to = null;
    if (e.key === 'ArrowDown') to = items[at + 1];
    else if (e.key === 'ArrowUp') to = items[at - 1];
    else if (e.key === 'Home') to = items[0];
    else if (e.key === 'End') to = items[items.length - 1];
    else if (e.key === 'ArrowRight') {
      if (open === 'false') toggleGroup(item);
      else if (open === 'true') to = item.nextElementSibling.querySelector('[role="treeitem"]');
    } else if (e.key === 'ArrowLeft') {
      if (open === 'true') toggleGroup(item);
      else if (item.closest('ul').getAttribute('role') === 'group') to = item.closest('ul').previousElementSibling;
    } else if (e.key.length === 1 && e.key !== ' ') {
      // The next item that starts with the letter.
      const starts = x => x.textContent.trim().toLowerCase().startsWith(e.key.toLowerCase());
      to = items.slice(at + 1).concat(items.slice(0, at)).find(starts);
    } else return;
    e.preventDefault();
    if (to) to.focus();
  }

  function openItem(item) {
    setActive(item.dataset.file);
    findAfterLoad = Number(item.dataset.count) > 0 ? { file: active, query: byId('search').value } : null;
    vscode.postMessage({ command: 'load', file: active });
  }

  // A heading is a button, so Enter and Space work too.
  function toggleGroup(heading) {
    const collapsed = heading.getAttribute('aria-expanded') === 'true';
    heading.setAttribute('aria-expanded', String(!collapsed));
    heading.nextElementSibling.hidden = collapsed;
    setTabStops();
    vscode.postMessage({ command: 'toggleGroup', dir: heading.dataset.dir, collapsed });
  }

  ['files', 'results'].forEach(id => {
    const list = byId(id);
    if (!list) return;
    list.addEventListener('click', e => {
      const heading = e.target.closest('.group-name');
      if (heading) return toggleGroup(heading);
      const item = e.target.closest('.file-item');
      if (item) openItem(item);
    });
    list.addEventListener('keydown', treeKeys);
    list.addEventListener('focusin', e => setTabStop(list, e.target.closest('[role="treeitem"]')));
  });

  // ---- Pin: hold this sheet while the panel follows the editor ----

  const pin = byId('pin');

  function showPin(pinned) {
    if (!pin) return;
    pin.setAttribute('aria-pressed', pinned);
    pin.title = pinned ? 'Pinned. Click to follow the editor again' : 'Pin this sheet, so it stays open when you switch files';
  }

  if (pin) {
    showPin(pin.getAttribute('aria-pressed') === 'true');
    pin.addEventListener('click', () => vscode.postMessage({ command: 'togglePin' }));
  }

  // ---- Search across all sheets ----

  const search = byId('search');
  let searchTimer = null;
  // The user typed a search, so its results are announced. A refresh brings them back without a word.
  let resultsWanted = false;

  function runSearch() {
    clearTimeout(searchTimer);
    if (search.value.trim()) {
      vscode.postMessage({ command: 'search', query: search.value });
    } else {
      showFileList();
    }
  }

  function showFileList() {
    vscode.postMessage({ command: 'search', query: '' });
    const focused = byId('results').contains(document.activeElement);
    byId('results').hidden = true;
    byId('results').innerHTML = '';
    byId('files').hidden = false;
    if (focused) search.focus();
  }

  function clearSearch() {
    clearTimeout(searchTimer);
    search.value = '';
    showFileList();
  }

  function showResults(msg) {
    // Skip results for a search that has since been changed or cleared.
    if (!search || msg.query !== search.value || !msg.query.trim()) return;
    const list = byId('results');
    list.innerHTML = msg.html;
    list.hidden = false;
    byId('files').hidden = true;
    const count = list.querySelectorAll('.file-item').length;
    // A tree without items isn't one.
    if (count) list.setAttribute('role', 'tree');
    else list.removeAttribute('role');
    setTabStops();
    if (resultsWanted) say(!count ? 'No matches' : count === 1 ? '1 sheet found' : count + ' sheets found', 400);
    resultsWanted = false;
    restoreFocus();
  }

  // The first search in a big or remote folder takes a while. Results that are already there stay.
  function showReading() {
    const list = byId('results');
    if (!search || !search.value.trim() || !list.hidden) return;
    list.innerHTML = '<li class="no-results">Reading your sheets…</li>';
    list.removeAttribute('role');
    list.hidden = false;
    byId('files').hidden = true;
    say('Reading your sheets', 0);
  }

  if (search) {
    search.addEventListener('input', () => {
      clearTimeout(searchTimer);
      clearTimeout(sayTimer);
      resultsWanted = true;
      searchTimer = setTimeout(runSearch, search.value.trim() ? 150 : 0);
    });
    search.addEventListener('keydown', e => {
      if (e.key === 'ArrowDown' && tabStop(shownTree())) {
        e.preventDefault();
        tabStop(shownTree()).focus();
      }
      if (e.key !== 'Enter') return;
      const first = byId('results').querySelector('.file-item');
      if (first && !byId('results').hidden) openItem(first);
    });
    // A refresh rebuilds the panel, so bring the search back.
    if (search.value) runSearch();
  }

  // ---- Find within the open sheet ----

  const SEPARATOR = ${JSON.stringify(SEPARATOR)};
  const INLINE_TAGS = ${JSON.stringify(INLINE_TAGS)};
  ${findAll.toString()}
  ${readPage.toString()}
  ${reveal.toString()}

  // One entry per match. In a Markdown sheet, its marks: a match that crosses tags, like bold text, has several.
  // In an HTML sheet, its range.
  let matches = [];
  let current = -1;

  function clearMarks() {
    document.querySelectorAll('#content mark.found').forEach(mark => {
      const parent = mark.parentNode;
      mark.replaceWith(...mark.childNodes);
      parent.normalize();
    });
    clearPaint();
    matches = [];
    current = -1;
  }

  // The sheet's text, with each text node's place in it.
  function readContent() {
    let text = '';
    const nodes = [];
    (function walk(parent) {
      parent.childNodes.forEach(node => {
        if (node.nodeType === Node.TEXT_NODE) {
          nodes.push({ node, start: text.length });
          text += node.data;
        } else if (node.nodeType === Node.ELEMENT_NODE) {
          const tag = node.localName;
          if (['script', 'style', 'noscript', 'template'].includes(tag)) return;
          const edge = INLINE_TAGS.includes(tag) ? '' : SEPARATOR;
          text += edge;
          walk(node);
          text += edge;
        }
      });
    })(byId('content'));
    return { text, nodes };
  }

  function markMatches(query) {
    clearMarks();
    const { text, nodes } = readContent();
    const found = findAll(text, query);
    matches = found.map(() => []);
    // Go backwards, so splitting a text node leaves the earlier places in it unchanged.
    for (let n = nodes.length - 1, m = found.length - 1; n >= 0; n--) {
      const { node, start } = nodes[n];
      const end = start + node.length;
      while (m >= 0 && found[m].start >= end) m--;
      for (let i = m; i >= 0 && found[i].end > start; i--) {
        const from = Math.max(found[i].start, start) - start;
        const to = Math.min(found[i].end, end) - start;
        const piece = node.splitText(from);
        piece.splitText(to - from);
        const mark = document.createElement('mark');
        mark.className = 'found';
        piece.replaceWith(mark);
        mark.append(piece);
        matches[i].unshift(mark);
      }
    }
  }

  // An HTML sheet's matches are painted over its text, and none of its elements change. The colours are fixed,
  // because the sheet brings its own and VS Code's may not show up on them.
  const PAINT = '::highlight(cheatsheets-found) { background-color: #ffe066; color: #000; -webkit-text-fill-color: #000; text-shadow: none; }'
    + ' ::highlight(cheatsheets-current) { background-color: #ff9632; color: #000; -webkit-text-fill-color: #000; text-shadow: none; text-decoration: underline; }';
  let painted = null;
  let moved = [];

  function putBack() {
    moved.forEach(({ box, left, top }) => box.scrollTo({ left, top, behavior: 'instant' }));
    moved = [];
  }

  function clearPaint() {
    putBack();
    // A sheet that has been replaced took its paint with it.
    if (painted && painted.page === sheetPage()) {
      const { page, css } = painted;
      ['cheatsheets-found', 'cheatsheets-current'].forEach(name => page.defaultView.CSS.highlights.delete(name));
      page.adoptedStyleSheets = page.adoptedStyleSheets.filter(sheet => sheet !== css);
    }
    painted = null;
  }

  function paintMatches(query) {
    clearMarks();
    const page = sheetPage();
    if (!page || !query.trim()) return;
    const view = page.defaultView;
    const { text, nodes } = readPage(page, SEPARATOR, INLINE_TAGS);
    let n = 0;
    const nodeAt = place => {
      while (nodes[n].start + nodes[n].node.length <= place) n++;
      return nodes[n];
    };
    matches = findAll(text, query).map(({ start, end }) => {
      const first = nodeAt(start);
      const last = nodeAt(end - 1);
      return new view.StaticRange({
        startContainer: first.node, startOffset: start - first.start, endContainer: last.node, endOffset: end - last.start
      });
    });
    if (!matches.length) return;
    const css = new view.CSSStyleSheet();
    css.replaceSync(PAINT);
    page.adoptedStyleSheets = [...page.adoptedStyleSheets, css];
    const all = new view.Highlight();
    matches.forEach(match => all.add(match));
    view.CSS.highlights.set('cheatsheets-found', all);
    painted = { page, css };
  }

  function showPainted() {
    const { page } = painted;
    const match = matches[current];
    const now = new page.defaultView.Highlight(match);
    now.priority = 1;
    page.defaultView.CSS.highlights.set('cheatsheets-current', now);
    const range = page.createRange();
    range.setStart(match.startContainer, match.startOffset);
    range.setEnd(match.endContainer, match.endOffset);
    putBack();
    moved = reveal(range);
  }

  // To the next or previous match. An HTML sheet's scripts may have changed it since, so it's read again.
  function step(by) {
    if (!activeIsHtml) return showMatch(current + by);
    const here = matches[current];
    const was = current;
    paintMatches(byId('find-input').value);
    const now = here ? matches.findIndex(m => m.startContainer === here.startContainer && m.startOffset === here.startOffset) : -1;
    // If this match is gone, the one after it has its number now.
    showMatch(now >= 0 ? now + by : by > 0 ? Math.max(was, 0) : was - 1);
  }

  function showMatch(index) {
    if (!activeIsHtml && matches[current]) matches[current].forEach(mark => mark.classList.remove('current'));
    current = matches.length ? (index + matches.length) % matches.length : -1;
    if (current >= 0 && activeIsHtml) {
      showPainted();
    } else if (current >= 0) {
      matches[current].forEach(mark => mark.classList.add('current'));
      matches[current][0].scrollIntoView({ block: 'center', inline: 'nearest' });
    }
    const typed = byId('find-input').value.trim();
    byId('find-status').textContent = !typed ? '' : matches.length ? (current + 1) + ' of ' + matches.length : 'No matches';
  }

  function runFind() {
    if (activeIsHtml) paintMatches(byId('find-input').value);
    else markMatches(byId('find-input').value);
    showMatch(0);
  }

  function openFind(query) {
    if (!active) return;
    byId('find-bar').hidden = false;
    if (query !== undefined) byId('find-input').value = query;
    runFind();
  }

  // What had the focus before the find box took it.
  let beforeFind = null;

  function closeFind() {
    const focused = byId('find-bar').contains(document.activeElement);
    byId('find-bar').hidden = true;
    clearMarks();
    if (focused && beforeFind && beforeFind.isConnected && beforeFind.getClientRects().length) beforeFind.focus({ preventScroll: true });
    else if (focused) focusSheet();
    beforeFind = null;
  }

  // The sheet itself, so the arrow keys scroll it. An HTML sheet scrolls inside its frame.
  function focusSheet() {
    (activeIsHtml && frame() ? frame() : byId('content')).focus({ preventScroll: true });
  }

  function focusFind() {
    let from = document.activeElement;
    // In an HTML sheet, the control inside it.
    if (activeIsHtml && from === frame()) from = sheetPage().activeElement && sheetPage().activeElement !== sheetPage().body ? sheetPage().activeElement : from;
    if (from !== document.body && !byId('find-bar').contains(from)) beforeFind = from;
    openFind();
    byId('find-input').focus();
    byId('find-input').select();
  }

  byId('find-input').addEventListener('input', runFind);
  byId('find-input').addEventListener('keydown', e => {
    if (e.key === 'Enter') step(e.shiftKey ? -1 : 1);
  });
  byId('find-prev').addEventListener('click', () => step(-1));
  byId('find-next').addEventListener('click', () => step(1));
  byId('find-close').addEventListener('click', closeFind);

  function findKeys(e) {
    if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'f') {
      focusFind();
    } else if (e.key === 'Escape' && !byId('find-bar').hidden && document.activeElement !== search) {
      closeFind();
    } else if (e.key === 'Escape' && search && search.value) {
      clearSearch();
    } else {
      return;
    }
    // Handled here, so VS Code doesn't act on the key as well.
    e.preventDefault();
    e.stopPropagation();
  }
  document.addEventListener('keydown', findKeys);

  // ---- Images and links in a sheet ----

  ${isRelative.toString()}
  ${findTarget.toString()}

  const frame = () => byId('content').querySelector('iframe');
  // The document the sheet is in: an HTML sheet has its own.
  const sheetPage = () => (activeIsHtml ? frame() && frame().contentDocument : document);
  const scroller = () => (activeIsHtml ? sheetPage() && sheetPage().scrollingElement : byId('content'));
  // How far down each sheet was when it was left, for going back.
  const places = {};
  // Puts the sheet where it was asked to be. Run again as images arrive and move the text, until the user scrolls.
  let place = null;
  const stopPlacing = () => { place = null; };
  ['wheel', 'mousedown', 'keydown', 'touchstart'].forEach(type => window.addEventListener(type, stopPlacing, { capture: true, passive: true }));

  function goTo(fragment) {
    const page = sheetPage();
    if (!page) return;
    const target = fragment && findTarget(activeIsHtml ? page : { getElementById: id => inContent(id), querySelectorAll: s => byId('content').querySelectorAll(s) }, fragment);
    if (!target && fragment && fragment.toLowerCase() !== 'top') return showNotice('There is no heading called ' + fragment + ' in this sheet');
    place = () => (target ? target.scrollIntoView() : scroller().scrollTo(0, 0));
    place();
    if (target && byId('content').contains(document.activeElement)) focusHeading(target);
  }

  // After a link was followed, Tab and a screen reader go on from where it leads.
  function focusHeading(target) {
    target.focus({ preventScroll: true });
    if (target.ownerDocument.activeElement === target) return;
    target.tabIndex = -1;
    target.focus({ preventScroll: true });
    target.addEventListener('blur', () => target.removeAttribute('tabindex'), { once: true });
  }

  // An element of the sheet by its id, not one of the panel's own.
  function inContent(id) {
    return Array.from(byId('content').querySelectorAll('[id]')).find(e => e.id === id) || null;
  }

  function setPlace(msg) {
    place = null;
    if (msg.fragment) return goTo(msg.fragment);
    if (!msg.back) return;
    const top = places[msg.file] || 0;
    place = () => { const box = scroller(); if (box) box.scrollTop = top; };
    place();
  }

  // Ask for the images that are in the cheatsheets folder. Web images are left to load by themselves.
  function takeImages(root) {
    const wanted = new Set();
    root.querySelectorAll('img[src]').forEach(img => {
      const src = img.getAttribute('src');
      if (!isRelative(src)) return;
      img.dataset.sheetSrc = src;
      img.removeAttribute('src');
      wanted.add(src);
    });
    return wanted;
  }

  function askForImages(wanted) {
    wanted.forEach(src => vscode.postMessage({ command: 'image', file: active, src }));
  }

  const sheetImages = () => (sheetPage() ? Array.from(sheetPage().querySelectorAll('img[data-sheet-src]')) : []);

  function showImage(msg) {
    if (msg.file !== active) return;
    sheetImages().filter(img => img.dataset.sheetSrc === msg.src).forEach(img => {
      img.classList.toggle('no-image', !msg.url);
      if (msg.url) {
        if (img.dataset.problem) { img.alt = img.dataset.alt; delete img.dataset.problem; }
        img.onload = () => { if (place) place(); };
        img.src = msg.url;
      } else {
        img.removeAttribute('src');
        // The reason is shown in the image's place, where everyone can read it.
        if (!img.dataset.problem) img.dataset.alt = img.alt;
        img.alt = (img.dataset.alt ? img.dataset.alt + '. ' : '') + msg.problem;
        img.dataset.problem = 'yes';
      }
    });
  }

  // A link inside the folder, or to a heading. Everything else in a Markdown sheet is left to VS Code.
  function clickLink(e) {
    if (e.defaultPrevented) return;
    const link = e.target.closest && e.target.closest('a[href]');
    if (!link) return;
    const href = link.getAttribute('href').trim();
    if (href.startsWith('#')) {
      goTo(safeDecode(href.slice(1)));
    } else if (isRelative(href)) {
      vscode.postMessage({ command: 'openLink', href });
    } else if (activeIsHtml && e.isTrusted) {
      vscode.postMessage({ command: 'openWeb', url: href.startsWith('//') ? 'https:' + href : href });
    } else if (!activeIsHtml) {
      return;
    }
    e.preventDefault();
    e.stopPropagation();
  }

  function safeDecode(text) {
    try { return decodeURIComponent(text); } catch { return text; }
  }

  byId('content').addEventListener('click', clickLink);

  // Alt+Left, or Control+- on a Mac, as VS Code's own Go Back. It's handled here because VS Code has no way to
  // give a shortcut to a webview only while it has the focus.
  function backKey(e) {
    const mac = navigator.platform.startsWith('Mac');
    const back = mac ? e.ctrlKey && !e.altKey && e.code === 'Minus' : e.altKey && !e.ctrlKey && e.key === 'ArrowLeft';
    if (!back || e.shiftKey || e.metaKey) return;
    e.preventDefault();
    e.stopPropagation();
    vscode.postMessage({ command: 'back' });
  }
  document.addEventListener('keydown', backKey);

  // VS Code hears keys in the panel's own page, not in a frame inside it. Without this, F1, F6 and every other
  // shortcut would do nothing in an HTML sheet, and one that uses Tab itself could not be left by keyboard.
  // Keys going up count too. Alt pressed and let go with nothing between moves the keyboard to VS Code's menu bar on
  // Windows and Linux, so it must hear that Alt+Left had another key.
  function passOn(e) {
    const { key, code, keyCode, location, repeat, ctrlKey, shiftKey, altKey, metaKey } = e;
    const copy = new KeyboardEvent(e.type, { key, code, keyCode, location, repeat, ctrlKey, shiftKey, altKey, metaKey, cancelable: true });
    if (!window.dispatchEvent(copy)) e.preventDefault();
  }

  // The outline that shows an HTML sheet has the keyboard, unless a control inside shows its own.
  let usedKeys = false;
  window.addEventListener('keydown', () => { usedKeys = true; }, true);
  window.addEventListener('mousedown', () => { usedKeys = false; }, true);

  function showFrameFocus(box) {
    const page = box.contentDocument;
    const update = () => {
      if (document.activeElement === box && page.hasFocus()) rememberFocus();
      const own = page.activeElement && page.activeElement !== page.body;
      byId('content').classList.toggle('frame-focus', usedKeys && document.activeElement === box && page.hasFocus() && !own);
    };
    page.addEventListener('mousedown', () => { usedKeys = false; update(); }, true);
    page.addEventListener('keydown', () => { usedKeys = true; }, true);
    ['focusin', 'focusout'].forEach(type => page.addEventListener(type, () => setTimeout(update)));
    ['focus', 'blur'].forEach(type => box.contentWindow.addEventListener(type, () => setTimeout(update)));
    update();
  }

  // An HTML sheet's page, once it's there: its images, its links, and the panel's keys unless it uses them itself.
  function setUpFrame(ready) {
    const box = frame();
    if (!box) return;
    box.addEventListener('load', () => {
      const page = box.contentDocument;
      if (!page || box !== frame()) return;
      askForImages(takeImages(page));
      page.addEventListener('click', clickLink);
      page.addEventListener('keydown', e => {
        if (!e.defaultPrevented) backKey(e);
        if (!e.defaultPrevented) findKeys(e);
        if (!e.defaultPrevented && e.isTrusted) passOn(e);
      });
      page.addEventListener('keyup', e => { if (e.isTrusted) passOn(e); });
      showFrameFocus(box);
      ['wheel', 'mousedown', 'keydown', 'touchstart'].forEach(type => page.addEventListener(type, stopPlacing, { capture: true, passive: true }));
      ready();
      // The find bar can be opened before the sheet is there.
      if (!byId('find-bar').hidden) runFind();
    }, { once: true });
  }

  if (activeIsHtml) setUpFrame(() => restoreFocus());
  else askForImages(takeImages(byId('content')));

  function enableCheckboxes(file) {
    const state = vscode.getState() || {};
    const checks = state[file] || {};
    document.querySelectorAll('#content input[type="checkbox"]').forEach((cb, i) => {
      cb.disabled = false;
      const name = cb.closest('li') && cb.closest('li').cloneNode(true);
      if (name) {
        // The item's own text, without the lists inside it.
        name.querySelectorAll('ul, ol').forEach(x => x.remove());
        cb.setAttribute('aria-label', name.textContent.trim().replace(/\\s+/g, ' ') || 'Item ' + (i + 1));
      }
      if (checks[i] !== undefined) cb.checked = checks[i];
      cb.addEventListener('change', () => {
        const s = vscode.getState() || {};
        const c = s[file] || {};
        c[i] = cb.checked;
        s[file] = c;
        vscode.setState(s);
      });
    });
  }

  // ---- Copy, insert and send buttons on Markdown code blocks ----

  const CODE_ACTIONS = [
    ['copyCode', 'Copy', '<rect x="5.5" y="5.5" width="8" height="8" rx="1"/><path d="M3.5 10.5h-1v-8h8v1"/>'],
    ['insertCode', 'Insert at cursor', '<path d="M2 8h7M6 5l3 3-3 3M11 2.5h3M11 13.5h3M12.5 2.5v11"/>'],
    ['sendCode', 'Send to terminal', '<rect x="1.5" y="2.5" width="13" height="11" rx="1"/><path d="M4 6l2.5 2L4 10M8 10.5h4"/>']
  ];

  function addCodeButtons() {
    document.querySelectorAll('#content pre').forEach(pre => {
      const block = document.createElement('div');
      block.className = 'code-block';
      const actions = document.createElement('div');
      actions.className = 'code-actions';
      CODE_ACTIONS.forEach(([command, label, icon]) => {
        const button = document.createElement('button');
        button.title = label;
        // Which block, as a sheet can have many.
        const first = pre.textContent.trim().split('\\n')[0];
        button.setAttribute('aria-label', label + ': ' + (first.length > 40 ? first.slice(0, 40) + '…' : first));
        button.innerHTML = '<svg viewBox="0 0 16 16" aria-hidden="true">' + icon + '</svg>';
        button.addEventListener('click', () => {
          // Markdown rendering ends every block with a line break that isn't part of the code.
          const text = pre.textContent;
          vscode.postMessage({ command, text: text.endsWith('\\n') ? text.slice(0, -1) : text });
        });
        actions.append(button);
      });
      pre.replaceWith(block);
      block.append(pre, actions);
    });
  }

  let noticeTimer = null;

  function showNotice(text) {
    clearTimeout(noticeTimer);
    clearTimeout(sayTimer);
    byId('notice').textContent = text;
    // Longer messages stay longer.
    noticeTimer = setTimeout(() => { byId('notice').textContent = ''; }, Math.max(2000, text.length * 70));
  }

  // For a screen reader only. Said once, and only if nothing newer comes first.
  let sayTimer = null;

  function say(text, wait) {
    clearTimeout(sayTimer);
    byId('spoken').textContent = '';
    sayTimer = setTimeout(() => { if (document.hasFocus()) byId('spoken').textContent = text; }, wait);
  }

  // ---- Keeping the keyboard's place ----

  // A refresh draws the whole panel again, and showing the panel gives the focus to its page but to nothing in it.
  // So what last had the focus is remembered, and gets it back. No sheet can have this name.
  const FOCUS = '/focus';
  const stops = () => Array.from(byId('content').querySelectorAll('a[href], button, input, [tabindex="0"]'));

  function rememberFocus() {
    const at = document.activeElement;
    let now = null;
    if (at.matches('[role="treeitem"]')) now = { list: at.closest('[role="tree"]').id, file: at.dataset.file, dir: at.dataset.dir };
    else if (byId('content').contains(at)) now = { sheet: active, stop: stops().indexOf(at), text: at.outerHTML.slice(0, 200) };
    else if (at.id) now = { id: at.id };
    if (now) vscode.setState({ ...vscode.getState(), [FOCUS]: now });
  }
  document.addEventListener('focusin', rememberFocus);

  function restoreFocus() {
    if (!document.hasFocus() || document.activeElement !== document.body) return;
    const last = (vscode.getState() || {})[FOCUS] || {};
    const same = x => x.dataset.file === last.file && x.dataset.dir === last.dir;
    let to = null;
    if (last.sheet && last.sheet === active) {
      to = stops()[last.stop];
      if (!to || to.outerHTML.slice(0, 200) !== last.text) return focusSheet();
    } else if (last.list) {
      // Search results come a moment after the panel, and this runs again then.
      if (last.list === 'results' && search && search.value.trim() && byId('results').hidden) return;
      to = shownTree() && itemsOf(shownTree()).find(same);
    } else if (last.id && byId(last.id) && !byId(last.id).closest('[hidden]')) {
      to = byId(last.id);
    }
    to = to || tabStop(shownTree()) || byId('content').querySelector('button');
    if (to) to.focus({ preventScroll: true });
  }

  setTabStops();

  // A new sheet may be far down the list.
  document.querySelectorAll('.file-item.active').forEach(x => x.scrollIntoView({ block: 'nearest' }));
  enableCheckboxes(active);
  if (!activeIsHtml) addCodeButtons();

  // A command asked for the cursor in this box. VS Code can give the panel the focus a second time just after that,
  // which takes the cursor out of the box again, so for a moment it's put back.
  let boxAsked = null;
  let boxTimer = null;

  function keepFocus(box) {
    clearTimeout(boxTimer);
    boxAsked = box;
    boxTimer = setTimeout(() => { boxAsked = null; }, 1000);
  }

  window.addEventListener('focus', () => {
    if (boxAsked && document.activeElement === document.body) boxAsked.focus();
    else restoreFocus();
  });
  window.addEventListener('mousedown', () => { boxAsked = null; }, true);

  window.addEventListener('message', e => {
    const msg = e.data;
    if (msg.command === 'results') showResults(msg);
    if (msg.command === 'reading') showReading();
    if (msg.command === 'focusSearch' && search) { search.focus(); search.select(); keepFocus(search); }
    if (msg.command === 'openFind') { focusFind(); keepFocus(byId('find-input')); }
    if (msg.command === 'checkFocus') setTimeout(() => { if (!document.hasFocus()) vscode.postMessage({ command: 'noFocus' }); }, 200);
    if (msg.command === 'notice') showNotice(msg.text);
    if (msg.command === 'pinned') showPin(msg.pinned);
    if (msg.command === 'goTo') goTo(msg.fragment);
    if (msg.command === 'image') showImage(msg);
    if (msg.command === 'imagesChanged') askForImages(new Set(sheetImages().map(img => img.dataset.sheetSrc)));
    if (msg.command === 'content') {
      byId('notice').textContent = '';
      const left = scroller();
      if (left && active) places[active] = left.scrollTop;
      // The sheet may have been opened by following the editor, not from the list.
      setActive(msg.file);
      document.querySelectorAll('.file-item.active').forEach(x => x.scrollIntoView({ block: 'nearest' }));
      const el = document.getElementById('content');
      // The link that was followed goes away with its sheet, so keep the keyboard here.
      const inSheet = el.contains(document.activeElement);
      el.classList.remove('frame-focus');
      el.setAttribute('aria-label', sheetName(msg.file));
      // An HTML sheet's frame is the place to stop at, not the box around it.
      el.tabIndex = msg.isHtml ? -1 : 0;
      if (inSheet && el !== document.activeElement) el.focus({ preventScroll: true });
      else say(sheetName(msg.file) + ' opened', 100);
      activeIsHtml = msg.isHtml;
      if (msg.isHtml) {
        el.innerHTML = '<iframe srcdoc="' + msg.html.replace(/&/g, '&amp;').replace(/"/g, '&quot;') + '" style="width:100%;height:100%;border:none;"></iframe>';
        frame().title = sheetName(msg.file);
        const wanted = findAfterLoad && findAfterLoad.file === msg.file ? findAfterLoad.query : null;
        setUpFrame(() => {
          if (document.activeElement === el) focusSheet();
          setPlace(msg);
          if (!wanted) return;
          byId('find-input').value = wanted;
          byId('find-bar').hidden = false;
          // Again as images arrive and move the text, until the user scrolls.
          place = () => { if (painted) showPainted(); };
        });
      } else {
        // Filled in a template first, so relative images aren't asked for from the wrong place.
        const sheet = document.createElement('template');
        sheet.innerHTML = msg.html;
        const wanted = takeImages(sheet.content);
        el.replaceChildren(sheet.content);
        askForImages(wanted);
        enableCheckboxes(msg.file);
        addCodeButtons();
      }
      el.scrollTop = 0;
      place = null;
      if (!msg.isHtml) setPlace(msg);
      const wanted = findAfterLoad && findAfterLoad.file === msg.file ? findAfterLoad.query : null;
      findAfterLoad = null;
      matches = [];
      current = -1;
      if (wanted && !msg.isHtml) openFind(wanted);
      else closeFind();
    }
  });

  // VS Code may have given the page the focus already.
  restoreFocus();
  vscode.postMessage({ command: 'ready' });

  // The buttons shown when there are no sheets.
  function ask(command) {
    vscode.postMessage({ command });
  }
</script>
</body>
</html>`;
  }
}

function deactivate() {}
module.exports = { activate, deactivate };
