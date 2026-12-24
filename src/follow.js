// Picks the sheet that goes with the file being edited.

const { displayName, shortName } = require('./names');

// Other names people give a sheet for a language, by VS Code language ID.
const ALIASES = {
  cpp: ['c++'],
  csharp: ['c#'],
  dockerfile: ['docker'],
  'git-commit': ['git'],
  'git-rebase': ['git'],
  go: ['golang'],
  javascript: ['js'],
  javascriptreact: ['react', 'jsx', 'javascript', 'js'],
  jsonc: ['json'],
  makefile: ['make'],
  markdown: ['md'],
  powershell: ['pwsh'],
  python: ['py'],
  ruby: ['rb'],
  rust: ['rs'],
  shellscript: ['shell', 'bash', 'sh', 'zsh'],
  typescript: ['ts'],
  typescriptreact: ['react', 'tsx', 'typescript', 'ts'],
  yaml: ['yml']
};

// "02-Python.md" is about "python", in any subfolder.
function topic(file) {
  return shortName(file).replace(/^\d+[-_. ]+/, '').toLowerCase();
}

// A pattern without a folder matches the file name anywhere, as in VS Code's own files.associations.
function toGlob(pattern) {
  return /^(\/|\*\*|[a-z]:)/i.test(pattern) ? pattern : `**/${pattern}`;
}

// The sheet for a file, or null. `map` is the user's own choice of language ID or file pattern to sheet, and
// wins over sheet names. In it, a pattern wins over a language ID. `matchesGlob` tests the file's path.
function sheetFor(files, languageId, map, matchesGlob) {
  const entries = Object.entries(map || {}).filter(([, sheet]) => typeof sheet === 'string');
  // A sheet is given by its path inside the folder, or by its file name alone; the file ending can be left out.
  const listed = given => {
    const sheet = files.includes(given) ? given : given.replace(/\\/g, '/').replace(/^\.\//, '');
    return files.find(f => f === sheet) || files.find(f => displayName(f) === sheet)
      || files.find(f => f.endsWith(`/${sheet}`)) || files.find(f => shortName(f) === sheet);
  };
  const isPattern = key => /[.*?/{[]/.test(key);
  const mapped = [
    ...entries.filter(([key]) => isPattern(key) && matchesGlob(toGlob(key))),
    ...entries.filter(([key]) => !isPattern(key) && key.toLowerCase() === languageId.toLowerCase())
  ];
  for (const [, sheet] of mapped) {
    if (listed(sheet)) return listed(sheet);
  }
  const aliases = Object.hasOwn(ALIASES, languageId) ? ALIASES[languageId] : [];
  for (const name of [languageId.toLowerCase(), ...aliases]) {
    const file = files.find(f => topic(f) === name);
    if (file) return file;
  }
  return null;
}

module.exports = { sheetFor };
