// Where the links and images in a sheet lead. Sheets and images are named by their path inside the
// cheatsheets folder, with forward slashes, like everywhere else.

const path = require('path');

const IMAGE_TYPES = {
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp',
  '.svg': 'image/svg+xml', '.avif': 'image/avif', '.bmp': 'image/bmp', '.ico': 'image/x-icon'
};
const MAX_IMAGE = 20 * 1024 * 1024; // bytes

const imageType = file => IMAGE_TYPES[path.posix.extname(file).toLowerCase()] || null;

// "%20" as a space. Text that isn't valid that way is meant as it is.
function decode(text) {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
}

// The file a relative address in the sheet `from` leads to: { file, fragment }, or null if that is outside the
// folder. A leading slash means the top of the cheatsheets folder. This only works out the name: whether the
// file may be read is for the store to say, once every link on the way is followed.
function resolve(from, address) {
  const [, name, , fragment] = /^([^?#]*)(\?[^#]*)?(?:#(.*))?$/s.exec(address);
  const target = decode(name).replace(/\\/g, '/');
  if (target.includes('\0')) return null;
  const file = target === '' ? from
    : path.posix.normalize(target.startsWith('/') ? target.replace(/^\/+/, '') : path.posix.join(path.posix.dirname(from), target));
  if (file === '..' || file.startsWith('../') || path.posix.isAbsolute(file)) return null;
  return { file, fragment: decode(fragment || '') };
}

// ---- These two also run in the panel, so they use nothing from outside themselves ----

// Whether an address is relative to the sheet, and not one like https:, mailto: or //example.com.
function isRelative(address) {
  return address.trim() !== '' && !/^\s*([a-z][a-z0-9+.-]*:|\/\/|\\\\)/i.test(address);
}

// The element in a page that a #fragment means: an id, or a heading by its text, the way GitHub and VS Code name
// headings ("Pods & Services" is pods--services, and a second one is pods--services-1). Null if there is none.
function findTarget(page, fragment) {
  const byId = page.getElementById(fragment);
  if (byId) return byId;
  const used = {};
  const wanted = fragment.toLowerCase();
  return Array.from(page.querySelectorAll('h1, h2, h3, h4, h5, h6')).find(heading => {
    const slug = heading.textContent.trim().toLowerCase().replace(/[^\p{L}\p{M}\p{N}\p{Pc}\- ]/gu, '').replace(/ /g, '-');
    let name = slug;
    while (Object.hasOwn(used, name)) name = slug + '-' + (++used[slug]);
    used[name] = 0;
    return name === wanted;
  }) || null;
}

module.exports = { MAX_IMAGE, findTarget, imageType, isRelative, resolve };
