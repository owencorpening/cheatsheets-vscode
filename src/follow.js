// Picks the sheet that goes with the file being edited.

const { displayName } = require('./names');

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

// "02-Python.md" is about "python".
function topic(file) {
  return displayName(file).replace(/^\d+[-_. ]+/, '').toLowerCase();
}

// A pattern without a folder matches the file name anywhere, as in VS Code's own files.associations.
function toGlob(pattern) {
  return /^(\/|\*\*|[a-z]:)/i.test(pattern) ? pattern : `**/${pattern}`;
}

// The sheet for a file, or null. `map` is the user's own choice of language ID or file pattern to sheet, and
// wins over sheet names. In it, a pattern wins over a language ID. `matchesGlob` tests the file's path.
function sheetFor(files, languageId, map, matchesGlob) {
  const entries = Object.entries(map || {}).filter(([, sheet]) => typeof sheet === 'string');
  const listed = sheet => files.find(f => f === sheet) || files.find(f => displayName(f) === sheet);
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
