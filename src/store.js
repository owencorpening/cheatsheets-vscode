// The cheatsheets folder, wherever it is. LocalStore reads this computer with Node, and answers at once.
// RemoteStore reads the machine a remote window is connected to through VS Code, and answers with promises.
// Both have the same methods, and when() lets one piece of code use either.

const fs = require('fs');
const os = require('os');
const path = require('path');
const vscode = require('vscode');
const { MAX_DEPTH, canMatter, isInside, isSheet, isSkipped, listSheets } = require('./files');

const isPromise = value => !!value && typeof value.then === 'function';
// Go on with a value now, or once it arrives.
const when = (value, next) => (isPromise(value) ? value.then(next) : next(value));
const whenAll = (values, next) => (values.some(isPromise) ? Promise.all(values).then(next) : next(values));

class LocalStore {
  constructor(folder) {
    this.folder = folder;
    this.key = `local:${folder}`;
    this.label = folder;
    this.uri = vscode.Uri.file(folder);
  }

  list() {
    return listSheets(this.folder);
  }

  // Only a file that really is inside the folder, once every link is followed.
  isInside(file) {
    return isInside(this.folder, path.join(this.folder, file));
  }

  // The text of a sheet, or null. With the stamp of a copy already held, an unchanged sheet isn't read again.
  read(file, known) {
    const target = path.join(this.folder, file);
    try {
      const { mtimeMs, size } = fs.statSync(target);
      const stamp = `${mtimeMs}:${size}`;
      if (stamp === known) return { stamp };
      return this.isInside(file) ? { stamp, raw: fs.readFileSync(target, 'utf8') } : null;
    } catch {
      return null;
    }
  }

  canMatter(uri) {
    return canMatter(path.relative(this.folder, uri.fsPath).split(path.sep));
  }
}

class RemoteStore {
  // alsoLocal: the folder setting names a path that isn't on this computer, so this is the second place to look.
  constructor(uri, alsoLocal = false) {
    this.uri = uri;
    this.key = `remote:${uri.toString()}`;
    this.label = uri.path;
    this.alsoLocal = alsoLocal;
    this._last = [];
  }

  async list() {
    const { File, Directory } = vscode.FileType;
    // The same order and limits as listSheets. A link has its own bit in the type, and VS Code can't say where
    // it leads, so no link is listed: that is what keeps files outside the folder closed.
    const walk = async (prefix, entries, depth) => {
      const names = type => entries.filter(e => e[1] === type).map(e => e[0]).sort();
      const inner = await Promise.all(names(Directory).filter(name => depth < MAX_DEPTH && !isSkipped(name)).map(async name => {
        const dir = `${prefix}${name}/`;
        const own = await vscode.workspace.fs.readDirectory(this._at(dir)).then(e => e, () => []);
        return walk(dir, own, depth + 1);
      }));
      return names(File).filter(isSheet).map(name => prefix + name).concat(...inner);
    };
    try {
      this._last = await walk('', await vscode.workspace.fs.readDirectory(this.uri), 0);
    } catch (e) {
      // A connection that drops isn't an empty folder: keep the list until the folder can be read again.
      if (e && e.code === 'FileNotFound') this._last = [];
    }
    return this._last;
  }

  // Whether neither the sheet nor a folder on the way to it is a link.
  async isInside(file) {
    const names = file.split('/');
    if (names.some(name => name === '' || name === '.' || name === '..')) return false;
    try {
      const stats = await Promise.all(names.map((_, i) => vscode.workspace.fs.stat(this._at(names.slice(0, i + 1).join('/')))));
      return stats.every(({ type }) => !(type & vscode.FileType.SymbolicLink));
    } catch {
      return false;
    }
  }

  async read(file, known) {
    const target = this._at(file);
    try {
      const { mtime, size } = await vscode.workspace.fs.stat(target);
      const stamp = `${mtime}:${size}`;
      if (stamp === known) return { stamp };
      if (!await this.isInside(file)) return null;
      return { stamp, raw: Buffer.from(await vscode.workspace.fs.readFile(target)).toString('utf8') };
    } catch {
      return null;
    }
  }

  canMatter(uri) {
    return canMatter(path.posix.relative(this.uri.path, uri.path).split('/'));
  }

  _at(name) {
    return vscode.Uri.joinPath(this.uri, name);
  }
}

// "~" and "~/sheets" are in the home folder of this computer.
const expandHome = folder => (/^~(?=$|[\\/])/.test(folder) ? path.join(os.homedir(), folder.slice(1)) : folder);

// Which folder to use. The setting wins, and names a folder on this computer; in a remote window, a path that
// isn't on this computer is looked for on the remote machine. With no setting it is the open workspace folder.
function findStore(setting, workspaceFolders) {
  const first = workspaceFolders && workspaceFolders[0];
  if (!setting) {
    if (!first) return null;
    return first.uri.scheme === 'file' ? new LocalStore(first.uri.fsPath) : new RemoteStore(first.uri);
  }
  const folder = expandHome(setting);
  const remote = (workspaceFolders || []).find(({ uri }) => uri.scheme === 'vscode-remote');
  if (remote && folder === setting && /^(\/|[a-z]:[\\/])/i.test(folder) && !fs.existsSync(folder)) {
    const target = folder.replace(/\\/g, '/');
    return new RemoteStore(remote.uri.with({ path: target.startsWith('/') ? target : `/${target}` }), true);
  }
  return new LocalStore(folder);
}

module.exports = { LocalStore, RemoteStore, findStore, when, whenAll };
