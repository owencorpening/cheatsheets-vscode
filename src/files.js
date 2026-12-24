// Finds the sheets in the cheatsheets folder. A sheet is named by its path inside the folder, always with
// forward slashes, so "git.md" and "work/git.md" are two different sheets on every system.

const fs = require('fs');
const path = require('path');

// How many levels of subfolders are listed: a/b/c/d/e/sheet.md is the deepest.
const MAX_DEPTH = 5;

const isSheet = name => name.endsWith('.md') || name.endsWith('.html');
const isSkipped = dir => dir.startsWith('.') || dir === 'node_modules';

// Whether `target` really is inside `folder`, once every link in both is followed.
function isInside(folder, target) {
  try {
    const relative = path.relative(fs.realpathSync(folder), fs.realpathSync(target));
    return relative !== '' && relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative);
  } catch {
    return false;
  }
}

// Every sheet: a folder's own files by name, then its subfolders by name. Linked folders aren't followed, so a
// loop of links can't hang this, and a linked file is listed only if it leads to a file inside the folder.
function listSheets(folder) {
  const sheets = [];
  (function walk(prefix, depth) {
    let entries;
    try {
      entries = fs.readdirSync(path.join(folder, prefix), { withFileTypes: true });
    } catch {
      return;
    }
    const files = [];
    const dirs = [];
    for (const entry of entries) {
      const { name } = entry;
      if (entry.isDirectory()) {
        if (depth < MAX_DEPTH && !isSkipped(name)) dirs.push(name);
      } else if (isSheet(name)) {
        if (!entry.isSymbolicLink() || isLinkedSheet(folder, path.join(folder, prefix, name))) files.push(name);
      }
    }
    files.sort().forEach(name => sheets.push(prefix + name));
    dirs.sort().forEach(name => walk(`${prefix}${name}/`, depth + 1));
  })('', 0);
  return sheets;
}

function isLinkedSheet(folder, target) {
  try {
    return isInside(folder, target) && fs.statSync(target).isFile();
  } catch {
    return false;
  }
}

// The sheets as nested groups: { files: [path], groups: [{ name, dir, files, groups }] }.
function groupSheets(sheets) {
  const root = { files: [], groups: [] };
  for (const sheet of sheets) {
    let group = root;
    const names = sheet.split('/').slice(0, -1);
    names.forEach((name, i) => {
      let next = group.groups.find(g => g.name === name);
      if (!next) {
        next = { name, dir: names.slice(0, i + 1).join('/'), files: [], groups: [] };
        group.groups.push(next);
      }
      group = next;
    });
    group.files.push(sheet);
  }
  return root;
}

// Whether something at `target` could change the list: not when it's in a folder that is never listed.
function canMatter(folder, target) {
  const names = path.relative(folder, target).split(path.sep);
  return names.length - 1 <= MAX_DEPTH && !names.slice(0, -1).some(isSkipped);
}

module.exports = { MAX_DEPTH, canMatter, groupSheets, isInside, isSheet, listSheets };
