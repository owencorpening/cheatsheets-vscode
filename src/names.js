// A sheet's name as shown in search results: its path inside the folder, without the file ending.
function displayName(file) {
  return file.replace(/\.(md|html)$/, '');
}

// Its name without the folder, as shown in the list.
function shortName(file) {
  return displayName(file.slice(file.lastIndexOf('/') + 1));
}

module.exports = { displayName, shortName };
