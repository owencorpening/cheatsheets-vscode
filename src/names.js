// A sheet's name as shown in search results: its path inside the folder, without the file ending.
function displayName(file) {
  return file.replace(/\.(md|html)$/, '');
}

// Its name without the folder, as shown in the list.
function shortName(file) {
  return displayName(file.slice(file.lastIndexOf('/') + 1));
}

// Characters that Windows, or a path, gives a meaning to. Refused everywhere, so a folder can move between systems.
const BAD_CHARACTERS = /[\\/:*?"<>|\u0000-\u001f\u007f]/;
const RESERVED = /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i;

// What the user typed as the name of a new sheet: { name }, without .md, or { problem } if it can't be used.
// A name is never a path, so the new file can only land in the folder it's meant for.
function newSheetName(typed) {
  const name = typed.trim().replace(/\.md$/i, '').trim();
  if (!name) return { problem: 'Type a name for the sheet.' };
  if (/[\\/]/.test(name)) return { problem: 'A name can\'t contain / or \\.' };
  if (BAD_CHARACTERS.test(name)) return { problem: 'A name can\'t contain : * ? " < > or |.' };
  if (/^\.|\.$/.test(name)) return { problem: 'A name can\'t start or end with a dot.' };
  if (/\.html?$/i.test(name)) return { problem: 'New sheets are Markdown. Leave out the file ending.' };
  if (RESERVED.test(name)) return { problem: `Windows doesn't allow a file called ${name}.` };
  return { name };
}

module.exports = { displayName, newSheetName, shortName };
