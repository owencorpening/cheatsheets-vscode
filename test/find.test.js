// Find in an HTML sheet: what counts as its text. Painting and scrolling need a browser, and were checked in VS Code.
const test = require('node:test');
const assert = require('node:assert');
const { readPage, reveal } = require('../src/find');
const { SEPARATOR, INLINE_TAGS, findAll } = require('../src/search');

// Just enough of a page. el('p', { display: 'none' }, 'text', el('b', {}, 'more'))
const el = (localName, style, ...children) => ({
  nodeType: 1, localName, open: style.open,
  style: { display: INLINE_TAGS.includes(localName) ? 'inline' : 'block', visibility: 'visible', contentVisibility: 'visible', ...style },
  checkVisibility: () => style.shown !== false,
  childNodes: children.map(c => (typeof c === 'string' ? { nodeType: 3, data: c, length: c.length } : c))
});
const read = (...children) => {
  const page = { body: el('body', {}, ...children), defaultView: { getComputedStyle: e => e.style } };
  return readPage(page, SEPARATOR, INLINE_TAGS);
};
const count = (query, ...children) => findAll(read(...children).text, query).length;

test('a match may cross tags inside a line, but not blocks', () => {
  assert.equal(count('git push', el('p', {}, 'git ', el('b', {}, 'pu'), 'sh')), 1);
  assert.equal(count('git push', el('p', {}, 'git '), el('p', {}, 'push')), 0);
  assert.equal(count('git push', el('p', {}, 'git ', el('span', { display: 'block' }, 'push'))), 0);
});

test('neighbours in a flex or grid row are not one text', () => {
  assert.equal(count('initrepo', el('div', { display: 'flex' }, el('span', {}, 'init'), el('span', {}, 'repo'))), 0);
  assert.equal(count('initrepo', el('div', { display: 'inline-grid' }, 'init', el('span', {}, 'repo'))), 0);
});

test('text that is not shown is left out', () => {
  for (const tag of ['script', 'style', 'noscript', 'template']) assert.equal(count('x', el(tag, {}, 'x')), 0, tag);
  assert.equal(count('x', el('p', { display: 'none' }, 'x')), 0);
  assert.equal(count('x', el('p', { shown: false }, 'x')), 0);
  assert.equal(count('x', el('p', { contentVisibility: 'hidden' }, 'x')), 0);
  // Something inside a hidden element can be made visible again.
  assert.equal(count('x', el('p', { visibility: 'hidden' }, 'x', el('b', {}, 'x'))), 1);
  assert.equal(count('x', el('details', { open: false }, 'x', el('summary', {}, 'x'))), 1);
  assert.equal(count('x', el('details', { open: true }, 'x', el('summary', {}, 'x'))), 2);
});

test('each text node knows its place, and an empty page is fine', () => {
  const { text, nodes } = read(el('p', {}, 'one ', el('b', {}, 'two')), el('p', {}, 'three'));
  nodes.forEach(({ node, start }) => assert.equal(text.slice(start, start + node.length), node.data));
  assert.equal(nodes.length, 3);
  assert.deepEqual(readPage({ body: null, defaultView: {} }, SEPARATOR, INLINE_TAGS), { text: '', nodes: [] });
});

test('both functions can be written into the panel as text', () => {
  for (const f of [readPage, reveal]) assert.doesNotMatch(f.toString(), /require\(|`|\$\{|<\/script/);
});
