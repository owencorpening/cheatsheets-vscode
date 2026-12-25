// Find in an HTML sheet. Both functions run in the panel, on the sheet's own page: they are written into the
// panel's script as text, so they must not use anything outside themselves.
//
// Matches in an HTML sheet are painted with the CSS Custom Highlight API, not wrapped in <mark> as in a Markdown
// sheet. The sheet's elements aren't touched, so its layout, scripts and event handlers can't be upset.

// The text the page shows, with each text node's place in it. Text that isn't shown is left out: scripts, styles,
// hidden elements and closed <details>. `separator` stands between blocks, so a match never runs across two.
function readPage(page, separator, inlineTags) {
  const view = page.defaultView;
  const skip = ['script', 'style', 'noscript', 'template', 'textarea', 'select', 'iframe', 'object', 'title', 'desc'];
  let text = '';
  const nodes = [];
  const walk = parent => {
    const style = view.getComputedStyle(parent);
    if (style.contentVisibility === 'hidden') return;
    const shown = style.visibility === 'visible' && !(parent.localName === 'details' && !parent.open);
    // The children of a flex or grid box are laid out apart, even <span>s.
    const apart = /flex|grid/.test(style.display);
    parent.childNodes.forEach(node => {
      if (node.nodeType === 3) {
        if (!shown) return;
        if (apart) text += separator;
        nodes.push({ node, start: text.length });
        text += node.data;
      } else if (node.nodeType === 1) {
        const tag = node.localName;
        if (skip.includes(tag)) return;
        const display = view.getComputedStyle(node).display;
        if (display === 'none' || (display !== 'contents' && !node.checkVisibility())) return;
        const edge = !apart && inlineTags.includes(tag) && /^(inline|contents)/.test(display) ? '' : separator;
        text += edge;
        walk(node);
        text += edge;
      }
    });
  };
  if (page.body) walk(page.body);
  return { text, nodes };
}

// Scrolls a piece of the sheet into view, in every box around it that scrolls. A range has no scrollIntoView, and
// the element it's in can be far taller than the panel. Boxes that cut their text off, as with "…", are scrolled too,
// and returned with where they were: the reader can't scroll those back.
function reveal(range) {
  const page = range.startContainer.ownerDocument;
  const view = page.defaultView;
  const place = () => range.getClientRects()[0] || range.getBoundingClientRect();
  const root = page.scrollingElement;
  const moved = [];
  for (let box = range.startContainer.parentElement; box && box !== root; box = box.parentElement) {
    const style = view.getComputedStyle(box);
    const scrolls = overflow => overflow === 'auto' || overflow === 'scroll' || overflow === 'hidden';
    if (style.overflowX === 'hidden' || style.overflowY === 'hidden') moved.push({ box, left: box.scrollLeft, top: box.scrollTop });
    const outer = box.getBoundingClientRect();
    if (scrolls(style.overflowY) && box.scrollHeight > box.clientHeight) {
      const at = place();
      box.scrollTo({ top: box.scrollTop + at.top - outer.top - (box.clientHeight - at.height) / 2, behavior: 'instant' });
    }
    if (scrolls(style.overflowX) && box.scrollWidth > box.clientWidth) {
      const at = place();
      if (at.left < outer.left || at.right > outer.left + box.clientWidth) {
        box.scrollTo({ left: box.scrollLeft + at.left - outer.left - Math.max(0, box.clientWidth - at.width) / 2, behavior: 'instant' });
      }
    }
  }
  const at = place();
  const aside = at.left < 0 || at.right > root.clientWidth ? at.left - Math.max(0, root.clientWidth - at.width) / 2 : 0;
  view.scrollBy({ top: at.top - (view.innerHeight - at.height) / 2, left: aside, behavior: 'instant' });
  return moved;
}

module.exports = { readPage, reveal };
