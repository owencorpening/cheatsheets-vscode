// Text search shared by the extension and the panel. findAll and SEPARATOR are also written into the
// panel's own script, so both sides match the same way: findAll must not use anything outside itself.

// Stands between blocks (paragraphs, table cells, list items) so a match never runs across two of them.
const SEPARATOR = '\u0000';

// Tags that sit inside a line of text. Every other tag starts a new block.
const INLINE_TAGS = [
  'a', 'abbr', 'b', 'bdi', 'bdo', 'cite', 'code', 'del', 'dfn', 'em', 'font', 'i', 'ins', 'kbd', 'mark',
  'q', 's', 'samp', 'small', 'span', 'strong', 'sub', 'sup', 'time', 'u', 'var', 'wbr'
];

// Every place `query` appears in `text`, ignoring case. A space in the query matches any whitespace.
function findAll(text, query) {
  const words = String(query).trim().split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  const pattern = words.map(w => w.replace(/[.*+?^${}()|[\]\\\/]/g, '\\$&')).join('\\s+');
  return Array.from(text.matchAll(new RegExp(pattern, 'giu')), m => ({ start: m.index, end: m.index + m[0].length }));
}

const ENTITIES = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: '\u00a0', copy: '©', reg: '®', trade: '™',
  hellip: '…', mdash: '—', ndash: '–', lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”', bull: '•', middot: '·',
  larr: '←', uarr: '↑', rarr: '→', darr: '↓', harr: '↔', times: '×', divide: '÷', plusmn: '±', deg: '°',
  le: '≤', ge: '≥', ne: '≠', infin: '∞', check: '✓', crarr: '↵'
};

function decodeEntities(str) {
  return str.replace(/&(?:#x([0-9a-f]{1,6})|#(\d{1,7})|([a-z]+));/gi, (whole, hex, dec, name) => {
    if (name) return Object.hasOwn(ENTITIES, name) ? ENTITIES[name] : whole;
    const code = hex ? parseInt(hex, 16) : Number(dec);
    return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole;
  });
}

// The text a reader sees in a piece of HTML: no tags, comments, styles or scripts.
function htmlToText(html) {
  const text = html
    .replace(/<!--[\s\S]*?(?:-->|$)/g, '')
    .replace(/<(script|style|noscript|template)\b[\s\S]*?(?:<\/\1\s*>|$)/gi, SEPARATOR)
    .replace(/<head\b[\s\S]*?<\/head\s*>/gi, '')
    // Styled sheets often lay out neighbouring spans as columns.
    .replace(/<\/span><span\b/gi, `</span>${SEPARATOR}<span`)
    .replace(/<\/?([a-z][a-z0-9-]*)(?:"[^"]*"|'[^']*'|[^'">])*>|<![^>]*>/gi, (tag, name) =>
      name && INLINE_TAGS.includes(name.toLowerCase()) ? '' : SEPARATOR);
  return decodeEntities(text);
}

// A very long Markdown sheet in pieces that each start at a heading, so it needn't be turned into HTML in one go.
// Not at a # inside a code block or a comment. The pieces together are the sheet.
const PIECE = 100000; // characters, at least
function markdownPieces(raw) {
  if (raw.length <= 2 * PIECE) return [raw];
  const pieces = [];
  let start = 0;
  let fence = null;
  for (const m of raw.matchAll(/^(?:#{1,6}[ \t]| {0,3}(`{3,}|~{3,})(.*))/gm)) {
    if (m[1]) {
      if (!fence) fence = m[1];
      else if (m[1].startsWith(fence) && !m[2].trim()) fence = null;
    } else if (!fence && m.index - start >= PIECE) {
      const piece = raw.slice(start, m.index);
      if (piece.lastIndexOf('<!--') > piece.lastIndexOf('-->')) continue;
      pieces.push(piece);
      start = m.index;
    }
  }
  return [...pieces, raw.slice(start)];
}

// A short piece of text around a match, split so the match can be highlighted.
function snippet(text, { start, end }, before = 24, after = 60) {
  const tidy = s => s.replace(/[\s\u0000]*\u0000[\s\u0000]*/g, ' · ').replace(/\s+/g, ' ');
  let from = Math.max(0, start - before);
  let to = Math.min(text.length, end + after);
  // Cut at a space or block edge where there is one, so words stay whole.
  if (from > 0) {
    const edge = text.slice(from, start).search(/[\s\u0000]/);
    if (edge >= 0) from += edge;
  }
  if (to < text.length) {
    const edge = text.slice(end, to).search(/[\s\u0000][^\s\u0000]*$/);
    if (edge >= 0) to = end + edge;
  }
  const lead = tidy(text.slice(from, start)).replace(/^[ ·]+/, '');
  const tail = tidy(text.slice(end, to)).replace(/[ ·]+$/, '');
  return {
    before: (/[^\s\u0000]/.test(text.slice(0, from)) ? '…' : '') + lead,
    match: tidy(text.slice(start, end)),
    after: tail + (/[^\s\u0000]/.test(text.slice(to)) ? '…' : '')
  };
}

// Search sheets of the form { file, name, text }. One result per sheet; sheets whose name matches come first.
function searchSheets(sheets, query) {
  if (!String(query).trim()) return [];
  const results = [];
  for (const { file, name, text } of sheets) {
    const inName = findAll(name, query).length > 0;
    const matches = findAll(text, query);
    if (!inName && !matches.length) continue;
    results.push({ file, name, inName, count: matches.length, snippet: matches.length ? snippet(text, matches[0]) : null });
  }
  return results.sort((a, b) => b.inName - a.inName);
}

module.exports = { SEPARATOR, INLINE_TAGS, findAll, htmlToText, markdownPieces, searchSheets };
