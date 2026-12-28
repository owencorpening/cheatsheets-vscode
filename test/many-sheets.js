// A made-up folder with many sheets, for test/many-sheets.test.js and scripts/measure-many-sheets.js.
const fs = require('fs');
const path = require('path');

const WORDS = ('commit branch merge rebase stash remote fetch deploy cluster service volume network container image build '
  + 'install update remove search replace select insert delete join index table column cursor window panel folder').split(' ');

// The same words in the same order each time.
function writer(seed) {
  let n = seed + 1;
  return count => Array.from({ length: count }, () => WORDS[(n = (n * 48271) % 2147483647) % WORDS.length]).join(' ');
}

function markdown(i, sections) {
  const words = writer(i);
  const parts = [`# ${words(2)} ${i}`];
  for (let s = 0; s < sections; s++) {
    parts.push(`## ${words(3)}`, `${words(18)} \`${words(2)}\` and **${words(1)}**.`,
      `| Key | What it does |\n|---|---|\n${Array.from({ length: 6 }, () => `| \`${words(2)}\` | ${words(6)} |`).join('\n')}`,
      `\`\`\`bash\ngit ${words(3)} --all\nfor f in *; do echo "$f"; done\n\`\`\``, `- ${words(6)}\n- [ ] ${words(5)}`);
  }
  return `${parts.join('\n\n')}\n`;
}

function html(i, sections) {
  const words = writer(i);
  const row = () => `<tr><td><kbd>Ctrl</kbd>+<kbd>${words(1)}</kbd></td><td>${words(6)}</td></tr>`;
  return `<!doctype html><html><head><style>body{color:#eee}</style></head><body><h1>${words(2)} ${i}</h1>${
    Array.from({ length: sections }, () => `<h2>${words(3)}</h2><p>${words(20)}</p><table>${Array.from({ length: 6 }, row).join('')}</table>`).join('\n')}</body></html>`;
}

// `count` sheets: a tenth at the top level, the rest in up to 4 levels of subfolders; one in ten is HTML and
// `big` of them are very big, about 2.7 MB. `other`: files in node_modules, and as many in .git.
function makeFolder(folder, { count = 1000, big = 5, other = 0, sections = 5 } = {}) {
  const write = (name, text) => {
    fs.mkdirSync(path.dirname(path.join(folder, name)), { recursive: true });
    fs.writeFileSync(path.join(folder, name), text);
  };
  const names = [];
  for (let i = 0; i < count; i++) {
    const dir = i % 10 === 0 ? '' : [`topic ${i % 9}`, `part ${i % 7}`, `more ${i % 3}`, `deep ${i % 2}`].slice(0, 1 + i % 4).join('/') + '/';
    const isHtml = i % 10 === 5;
    const isBig = i > 0 && i <= big;
    names.push(`${dir}sheet ${String(i).padStart(4, '0')}.${isHtml ? 'html' : 'md'}`);
    write(names[i], (isHtml ? html : markdown)(i, isBig ? 3500 : 1 + i % (2 * sections)));
  }
  for (let i = 0; i < other; i++) {
    write(`node_modules/package-${i % 500}/lib/file-${i}.md`, '# Not a sheet\n');
    write(`.git/objects/${(i % 256).toString(16).padStart(2, '0')}/${i}`, 'x');
  }
  return names;
}

module.exports = { WORDS, makeFolder };
