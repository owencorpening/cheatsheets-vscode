// The cheatsheets folder, wherever it is. LocalStore reads this computer with Node, and answers at once.
// RemoteStore reads the machine a remote window is connected to through VS Code, and answers with promises.
// Both have the same methods, and when() lets one piece of code use either.

const fs = require('fs');
const os = require('os');
const path = require('path');
const vscode = require('vscode');
const { MAX_IMAGE } = require('./links');
const { MAX_DEPTH, canMatter, isInside, isSheet, isSkipped, listSheets } = require('./files');

const isPromise = value => !!value && typeof value.then === 'function';
// Go on with a value now, or once it arrives.
const when = (value, next) => (isPromise(value) ? value.then(next) : next(value));
const whenAll = (values, next) => (values.some(isPromise) ? Promise.all(values).then(next) : next(values));

// Why a new sheet couldn't be made, as an error's code.
const CLASH = 'CLASH';
const NO_FOLDER = 'NO_FOLDER';
// A name as Windows and macOS compare names: without capitals, and with one way to write an accent.
const fold = name => name.normalize('NFC').toLowerCase();
const coded = code => Object.assign(new Error(code), { code });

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

  // The bytes of an image inside the folder: { bytes }, { tooBig: true }, or null.
  readImage(file) {
    const target = path.join(this.folder, file);
    try {
      if (!this.isInside(file)) return null;
      const stat = fs.statSync(target);
      if (!stat.isFile()) return null;
      return stat.size > MAX_IMAGE ? { tooBig: true } : { bytes: fs.readFileSync(target) };
    } catch {
      return null;
    }
  }

  canMatter(uri) {
    return canMatter(path.relative(this.folder, uri.fsPath).split(path.sep));
  }

  at(name) {
    return vscode.Uri.file(path.join(this.folder, name));
  }

  // The name a file would have as a sheet here. It may not be one: look for it in the list.
  nameOf(uri) {
    return uri.scheme === 'file' ? path.relative(this.folder, uri.fsPath).split(path.sep).join('/') : null;
  }

  exists(name) {
    return fs.existsSync(path.join(this.folder, name));
  }

  // The listed sheet that is the same file as `name`, for a name written with other capitals. Undefined if none is.
  // Whether the two are one file is for the system to say: Git.md and git.md can also be two.
  sameAs(files, name) {
    const target = path.join(this.folder, name);
    return files.find(file => {
      const listed = path.join(this.folder, file);
      if (fold(listed) !== fold(target)) return false;
      try {
        const [a, b] = [listed, target].map(p => fs.statSync(p, { bigint: true }));
        return a.ino === b.ino && a.dev === b.dev;
      } catch {
        return false;
      }
    });
  }

  // Write a new file and never replace one: "wx" fails if anything has the name. On Windows it doesn't for a broken
  // link, and would make the file the link names, so that is looked for first.
  // Throws CLASH then, and NO_FOLDER if the folder isn't there or has become a link to somewhere else.
  create(dir, name, text) {
    if (dir ? !this.isInside(dir) : !this.exists('')) throw coded(NO_FOLDER);
    const target = path.join(this.folder, dir, name);
    if (fs.lstatSync(target, { throwIfNoEntry: false })) throw coded(CLASH);
    try {
      fs.writeFileSync(target, text, { flag: 'wx' });
    } catch (e) {
      throw e.code === 'EEXIST' ? coded(CLASH) : e;
    }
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
        const own = await vscode.workspace.fs.readDirectory(this.at(dir)).then(e => e, () => []);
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
      const stats = await Promise.all(names.map((_, i) => vscode.workspace.fs.stat(this.at(names.slice(0, i + 1).join('/')))));
      return stats.every(({ type }) => !(type & vscode.FileType.SymbolicLink));
    } catch {
      return false;
    }
  }

  async read(file, known) {
    const target = this.at(file);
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

  async readImage(file) {
    try {
      if (!await this.isInside(file)) return null;
      const { type, size } = await vscode.workspace.fs.stat(this.at(file));
      if (type !== vscode.FileType.File) return null;
      return size > MAX_IMAGE ? { tooBig: true } : { bytes: Buffer.from(await vscode.workspace.fs.readFile(this.at(file))) };
    } catch {
      return null;
    }
  }

  canMatter(uri) {
    return canMatter(path.posix.relative(this.uri.path, uri.path).split('/'));
  }

  at(name) {
    return vscode.Uri.joinPath(this.uri, name);
  }

  nameOf(uri) {
    const { scheme, authority } = this.uri;
    return uri.scheme === scheme && uri.authority === authority ? path.posix.relative(this.uri.path, uri.path) : null;
  }

  async exists(name) {
    try {
      await vscode.workspace.fs.stat(this.at(name));
      return true;
    } catch (e) {
      if (e && e.code === 'FileNotFound') return false;
      throw e;
    }
  }

  // As in LocalStore. A name that isn't listed, yet is a file and no link, is a listed one in other capitals.
  async sameAs(files, name) {
    const file = files.find(f => fold(f) === fold(name));
    return file && await this.isInside(name) ? file : undefined;
  }

  // VS Code's writeFile replaces files and makes missing folders, and has no option not to, so look first.
  async create(dir, name, text) {
    if (!(dir ? await this.isInside(dir) : await this.exists(''))) throw coded(NO_FOLDER);
    const file = dir ? `${dir}/${name}` : name;
    if (await this.exists(file)) throw coded(CLASH);
    await vscode.workspace.fs.writeFile(this.at(file), new Uint8Array(Buffer.from(text)));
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

module.exports = { CLASH, LocalStore, NO_FOLDER, RemoteStore, findStore, when, whenAll };
