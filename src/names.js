// A sheet's name as shown in the panel.
function displayName(file) {
  return file.replace(/\.(md|html)$/, '');
}

module.exports = { displayName };
