// The panel in a dev container, opened by Microsoft's Dev Containers extension in a real VS Code.
// Run: npm run test:vscode. It needs Linux with Docker, and is skipped without. The tests share one window and
// run in order. The image, container and volume are its own, and it removes them.
const assert = require('node:assert/strict');
const { spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const { after, afterEach, before, describe, test } = require('node:test');
const { openWindow } = require('./window');

const NAME = `cheatsheets-test-${process.pid}`;
const INSIDE = '/home/dev/My shéets';
const PIXEL = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

function docker(args, input) {
  const { error, status, stdout, stderr } = spawnSync('docker', args, { encoding: 'utf8', input, timeout: 180000 });
  if (error || status !== 0) throw new Error(`docker ${args[0]}: ${error ? error.message : stderr.trim()}`);
  return stdout.trim();
}

function whyNot() {
  if (process.platform !== 'linux') return 'the dev container test runs on Linux only';
  // A user without the right to use Docker gets an error here too.
  try { docker(['version', '--format', '{{.Server.Version}}']); } catch (e) { return `no Docker to use: ${e.message.split('\n')[0]}`; }
  return false;
}
const skip = whyNot();
if (skip) console.log(`Dev container test skipped: ${skip}`);

// The user has this computer's user number, so files made in the project can be removed again. The sheets in
// the user's home folder are in the image only: this computer doesn't have them.
const IMAGE = `FROM debian:13-slim
RUN useradd -m -o -u ${skip ? 0 : process.getuid()} dev
USER dev
RUN mkdir -p '${INSIDE}/k8s' \\
 && printf '# Inside\\n\\nOnly in the container. [Pods](k8s/pods.md)\\n\\n![Dot](k8s/dot.png)\\n' > '${INSIDE}/inside.md' \\
 && printf '# Pods\\n\\nA zebrafish lives here.\\n' > '${INSIDE}/k8s/pods.md' \\
 && echo ${PIXEL} | base64 -d > '${INSIDE}/k8s/dot.png' \\
 && ln -s /etc/hostname '${INSIDE}/link.md'
`;

describe('in a dev container', { skip }, () => {
  let win;

  before(async () => {
    // Also when the run is stopped halfway.
    process.on('exit', cleanUp);
    docker(['build', '-q', '-t', NAME, '-'], IMAGE);
    win = await openWindow({ 'mine.md': '# Mine\n\nOn this computer.\n' }, {
      container: true,
      project: {
        'notes.md': '# Notes\n\nIn the project.\n',
        '.devcontainer/devcontainer.json': JSON.stringify({
          name: NAME, image: NAME, updateRemoteUserUID: false, runArgs: ['--name', NAME, '--memory', '1g']
        })
      },
      // Without these it makes a volume that all dev containers share, and copies the user's Git settings.
      settings: { 'dev.containers.cacheVolume': false, 'dev.containers.copyGitConfig': false }
    });
    await win.until('the window is in the container', async () =>
      (await win.page.locator('.statusbar').innerText()).includes(`Dev Container: ${NAME}`), 180000);
    await win.command('Cheatsheets: Toggle Panel');
    await win.panel();
    await win.widen(300);
  }, { timeout: 400000 });

  // Nothing here may be there yet, if it stopped early. The extension gives each container a volume of its own.
  function cleanUp() {
    const run = (...args) => spawnSync('docker', args, { encoding: 'utf8', timeout: 60000 }).stdout || '';
    const volumes = run('inspect', '--type', 'container', '--format', '{{range .Mounts}}{{if eq .Type "volume"}}{{println .Name}}{{end}}{{end}}', NAME).split('\n').filter(Boolean);
    run('rm', '-f', NAME);
    if (volumes.length) run('volume', 'rm', ...volumes);
    run('rmi', NAME);
  }
  after(async () => {
    try { if (win) await win.close(); } finally { cleanUp(); process.off('exit', cleanUp); }
    assert.equal(docker(['ps', '-aq', '--filter', `name=${NAME}`]) + docker(['images', '-q', NAME]), '', 'the container and image are removed');
  });

  afterEach(async t => {
    if (t.passed !== false || !win) return;
    console.log(win.report());
    const dir = path.join(__dirname, 'failures');
    fs.mkdirSync(dir, { recursive: true });
    await win.page.screenshot({ path: path.join(dir, `container-${t.name.replace(/\W+/g, '-')}.png`) }).catch(() => {});
  });

  const check = (name, run) => test(name, { timeout: 90000 }, run);
  const inContainer = (...command) => docker(['exec', NAME, ...command]);
  const shell = script => inContainer('sh', '-c', script);
  const listed = () => win.inPanel('the list', () => [...document.querySelectorAll('#files .file-item')].map(item => item.dataset.file));
  const shows = (file, text) => win.inPanel(`${file} is open and shows "${text}"`, ([file, text]) =>
    document.querySelector('#files .file-item.active')?.dataset.file === file && document.getElementById('content').innerText.includes(text), [file, text]);
  const tab = name => win.page.locator(`.tabs-container .tab.active[data-resource-name="${name}"]`);

  function setFolder(folder) {
    const settings = JSON.parse(fs.readFileSync(win.settings, 'utf8'));
    fs.writeFileSync(win.settings, JSON.stringify({ ...settings, 'cheatsheets.folder': folder }));
  }

  async function edit(file, typed, read) {
    await win.command('Cheatsheets: Edit Open Sheet');
    await tab(path.basename(file)).waitFor();
    await win.page.locator('.editor-instance .monaco-editor.focused').waitFor();
    await win.page.keyboard.press('Control+End');
    await win.page.keyboard.type(typed);
    await win.page.keyboard.press('Control+S');
    await win.until('the file is saved', () => read().trimEnd().endsWith(typed));
    await shows(file, typed);
  }

  async function newSheet(name) {
    await win.command('Cheatsheets: New Sheet');
    const box = win.page.locator('.quick-input-widget input');
    await win.until('it asks for a name', async () => (await box.first().getAttribute('placeholder')).startsWith('Name, for example'));
    await win.page.keyboard.type(name);
    await win.page.keyboard.press('Enter');
    await tab(`${name}.md`).waitFor();
    await shows(`${name}.md`, name);
  }

  check('a folder on this computer in the setting: its sheets show, and Edit and New work on this computer', async () => {
    await shows('mine.md', 'On this computer.');
    assert.deepEqual(await listed(), ['mine.md']);
    await edit('mine.md', 'Typed from the container window', () => fs.readFileSync(path.join(win.folder, 'mine.md'), 'utf8'));
    await newSheet('fresh');
    assert.equal(fs.readFileSync(path.join(win.folder, 'fresh.md'), 'utf8'), '# fresh\n\n');
    assert.equal(shell('find / -name fresh.md 2>/dev/null || true'), '');
  });

  check('no folder set: the sheets of the project in the container show, and Edit and New work there', async () => {
    // The project has this path in the container only, so what shows was read there.
    assert.ok(!fs.existsSync('/workspaces/project'));
    setFolder('');
    await shows('notes.md', 'In the project.');
    assert.deepEqual(await listed(), ['notes.md']);
    await edit('notes.md', 'Typed in the project', () => inContainer('cat', '/workspaces/project/notes.md'));
    await newSheet('plan');
    assert.equal(inContainer('cat', '/workspaces/project/plan.md'), '# plan');
  });

  check('a folder that is only in the container: sheets, a link and an image show, and a symlink is not listed', async () => {
    setFolder(INSIDE);
    await shows('inside.md', 'Only in the container.');
    assert.deepEqual(await listed(), ['inside.md', 'k8s/pods.md']);
    await win.inPanel('the image shows', () => document.querySelector('#content img')?.naturalWidth === 1);
    await win.click('#content a');
    await shows('k8s/pods.md', 'A zebrafish lives here.');
  });

  check('a folder that is only in the container: Edit and New work', async () => {
    await win.click('#files [data-file="inside.md"]');
    await shows('inside.md', 'Only in the container.');
    await edit('inside.md', 'Typed in the container', () => inContainer('cat', `${INSIDE}/inside.md`));
    await newSheet('made');
    assert.equal(inContainer('cat', `${INSIDE}/made.md`), '# made');
  });

  check('a sheet that is changed, added or deleted in the container shows up without Refresh', async () => {
    await win.click('#files [data-file="k8s/pods.md"]');
    await shows('k8s/pods.md', 'zebrafish');
    shell(`printf '# Pods\\n\\nA walrus lives here now.\\n' > '${INSIDE}/k8s/pods.md'`);
    await shows('k8s/pods.md', 'A walrus lives here now.');
    shell(`echo '# Added' > '${INSIDE}/k8s/added.md'`);
    await win.until('the new sheet is listed', async () => (await listed()).includes('k8s/added.md'));
    shell(`rm '${INSIDE}/k8s/added.md'`);
    await win.until('the deleted sheet is gone', async () => !(await listed()).includes('k8s/added.md'));
  });

  const setting = () => JSON.parse(fs.readFileSync(win.settings, 'utf8'))['cheatsheets.folder'];

  check('Choose folder shows this computer: a folder in the container is refused, and Escape changes nothing', async () => {
    setFolder(INSIDE);
    await win.click('#files [data-file="inside.md"]');
    await shows('inside.md', 'Only in the container.');
    const picker = await win.chooseFolder();
    assert.equal(picker.title, 'Choose your cheatsheets folder, on your own computer');
    // The test window's own home folder on this computer. The container's is /home/dev.
    assert.equal(picker.start, path.join(path.dirname(win.folder), 'home/'));
    await picker.refuses(INSIDE, 'Please enter a path that exists.');
    await picker.cancel();
    assert.equal(setting(), INSIDE);
    await shows('inside.md', 'Only in the container.');
  });

  check('Choose folder: one on this computer is used, and one without sheets says so', async () => {
    const empty = path.join(path.dirname(win.folder), 'empty');
    fs.mkdirSync(empty);
    await (await win.chooseFolder()).use(empty);
    const text = await win.inPanel('it says there are no sheets there', () => document.body.innerText.includes('No .md or .html files found in') && document.body.innerText);
    assert.ok(text.includes(empty), text);
    assert.doesNotMatch(text, /remote machine/);
    assert.equal(setting(), empty);

    const picker = await win.chooseFolder();
    assert.equal(picker.start, `${empty}/`);
    await picker.use(win.folder);
    await win.inPanel('the sheets of this computer', () => !!document.querySelector('#files [data-file="mine.md"]'));
    assert.equal(setting(), win.folder);
    assert.ok(!(await listed()).includes('inside.md'));
  });

  check('Choose folder, with a folder set for this container only: that setting is the one that changes', async () => {
    // What the Remote tab of Settings writes. It wins over the user's own setting.
    const remote = '~/.vscode-server/data/Machine/settings.json';
    const read = () => JSON.parse(shell(`cat ${remote}`))['cheatsheets.folder'];
    shell(`mkdir -p ~/.vscode-server/data/Machine && echo '${JSON.stringify({ 'cheatsheets.folder': INSIDE })}' > ${remote}`);
    await win.inPanel('the sheets in the container', () => !!document.querySelector('#files [data-file="inside.md"]'));
    assert.equal(setting(), win.folder);
    await (await win.chooseFolder()).use(win.folder);
    await win.inPanel('the sheets of this computer', () => !!document.querySelector('#files [data-file="mine.md"]'));
    assert.deepEqual([read(), setting()], [win.folder, win.folder]);
  });
});
