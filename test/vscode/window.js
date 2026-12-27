// A real VS Code window with this extension, for the tests here. It gets its own profile, extensions folder, home
// folder and sheets, all in one temporary folder, so it never touches yours. On Linux it needs no screen.
const { spawn, spawnSync } = require('child_process');
const fs = require('fs');
const net = require('net');
const os = require('os');
const path = require('path');
const { downloadAndUnzipVSCode, resolveCliArgsFromVSCodeExecutablePath } = require('@vscode/test-electron');
const { chromium } = require('playwright-core');

const EXTENSION = path.resolve(__dirname, '../..');
const onWindows = process.platform === 'win32';
// The oldest VS Code the extension supports. VSCODE_VERSION=stable runs the newest.
const VERSION = process.env.VSCODE_VERSION || require('../../package.json').engines.vscode.replace('^', '');

const pause = ms => new Promise(done => setTimeout(done, ms));

// Asks again until the answer is truthy. While the panel redraws, asking can fail, so that counts as "not yet".
async function until(what, ask, ms = 20000) {
  const end = Date.now() + ms;
  let last;
  for (;;) {
    try {
      last = await ask();
      if (last) return last;
    } catch (e) {
      last = e.message.split('\n')[0];
    }
    if (Date.now() > end) throw new Error(`Waited ${ms / 1000} seconds for this: ${what}. The last answer: ${last}`);
    await pause(100);
  }
}

const freePort = () => new Promise(done => {
  const server = net.createServer().listen(0, '127.0.0.1', () => {
    const { port } = server.address();
    server.close(() => done(port));
  });
});

// Linux gives each user a number of file watchers. When few are left, VS Code can start without one, often without
// an error, and then no change on disk reaches the panel. One VS Code takes about 15.
function watchersLeft() {
  if (process.platform !== 'linux') return '';
  const limit = Number(fs.readFileSync('/proc/sys/fs/inotify/max_user_instances', 'utf8'));
  let used = 0;
  for (const pid of fs.readdirSync('/proc').filter(name => /^\d+$/.test(name))) {
    try {
      for (const fd of fs.readdirSync(`/proc/${pid}/fd`)) {
        try { if (fs.readlinkSync(`/proc/${pid}/fd/${fd}`) === 'anon_inode:inotify') used++; } catch { /* closed */ }
      }
    } catch { /* ended, or another user's */ }
  }
  if (limit - used > 30) return '';
  return `\nThis computer had ${used} of ${limit} file watchers in use, so changes on disk may be missed. For more: sudo sysctl fs.inotify.max_user_instances=512`;
}

// Whether VS Code's own list of extensions in this folder has it, and its files are there.
function installed(extensions, id) {
  try {
    const entry = JSON.parse(fs.readFileSync(path.join(extensions, 'extensions.json'), 'utf8')).find(e => e.identifier.id.toLowerCase() === id);
    return !!entry && fs.existsSync(path.join(extensions, entry.relativeLocation, 'package.json'));
  } catch {
    return false;
  }
}

// project: files for the folder the window opens. settings: more settings, or others.
// container: opens that folder in the dev container its .devcontainer describes, with the Dev Containers extension.
async function openWindow(sheets, { project = {}, settings = {}, container = false } = {}) {
  const watchers = watchersLeft();
  const code = await downloadAndUnzipVSCode({ version: VERSION, cachePath: path.join(__dirname, '.vscode-test') });

  // A short path: VS Code makes a socket in its profile, and a socket's path can't be long.
  const root = fs.mkdtempSync(path.join(!onWindows && fs.existsSync('/tmp') ? '/tmp' : fs.realpathSync.native(os.tmpdir()), 'cheats-'));
  const at = name => path.join(root, name);
  // Spaces and an accent, as in many people's folders. On GitHub's Windows machine it is on another drive too.
  const home = onWindows && process.env.RUNNER_TEMP ? fs.mkdtempSync(path.join(process.env.RUNNER_TEMP, 'cheats-')) : root;
  const folder = path.join(home, 'My shéets');
  for (const dir of ['user/User', 'extensions', 'home', 'project']) fs.mkdirSync(at(dir), { recursive: true });
  for (const [into, files] of [[folder, sheets], [at('project'), project]]) {
    for (const [file, text] of Object.entries(files)) {
      fs.mkdirSync(path.dirname(path.join(into, file)), { recursive: true });
      fs.writeFileSync(path.join(into, file), text);
    }
  }
  fs.writeFileSync(at('user/User/settings.json'), JSON.stringify({
    'cheatsheets.folder': folder,
    'chat.disableAIFeatures': true,
    'editor.quickSuggestions': { other: 'off', comments: 'off', strings: 'off' },
    'extensions.autoUpdate': false,
    // VS Code's own picker for files and folders. A test can't work the system's, and the headless window has none.
    'files.simpleDialog.enable': true,
    'security.workspace.trust.enabled': false,
    'telemetry.telemetryLevel': 'off',
    'update.mode': 'none',
    'workbench.enableExperiments': false,
    'workbench.startupEditor': 'none',
    ...settings
  }));

  // Without what a VS Code terminal sets, which would make this one start as plain Node or join that window.
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^(VSCODE_|ELECTRON_|XDG_)/.test(name)));
  env.HOME = env.USERPROFILE = at('home');
  if (container) {
    // The Dev Containers extension leaves files in the system's temporary folder. This way they go with the rest.
    fs.mkdirSync(at('tmp'));
    env.TMPDIR = at('tmp');
    const [cli, ...args] = resolveCliArgsFromVSCodeExecutablePath(code, { reuseMachineInstall: true });
    const { stdout, stderr } = spawnSync(cli, [
      ...args, '--user-data-dir', at('user'), '--extensions-dir', at('extensions'), '--install-extension', 'ms-vscode-remote.remote-containers'
    ], { env, encoding: 'utf8', timeout: 120000 });
    // Not its exit code: this command can crash on its way out, after the extension is in. This list is written last.
    if (!installed(at('extensions'), 'ms-vscode-remote.remote-containers')) {
      fs.rmSync(root, { recursive: true, force: true });
      throw new Error(`The Dev Containers extension wasn't installed:\n${stdout}${stderr}`);
    }
  }
  const port = await freePort();
  const child = spawn(code, [
    '--user-data-dir', at('user'), '--extensions-dir', at('extensions'), `--extensionDevelopmentPath=${EXTENSION}`,
    `--remote-debugging-port=${port}`, '--disable-gpu', '--no-sandbox', '--skip-welcome', '--skip-release-notes', '--new-window',
    ...(process.platform === 'linux' ? ['--ozone-platform=headless'] : []),
    // The temporary home folder has no keychain. macOS would ask about that in front of the window, and all would wait.
    ...(process.platform === 'darwin' ? ['--use-mock-keychain'] : []),
    // The address the Dev Containers extension gives a folder: its path on this computer in hex, then its path in the container.
    container ? `--folder-uri=vscode-remote://dev-container+${Buffer.from(at('project')).toString('hex')}/workspaces/project` : at('project')
  ], { env, detached: true, stdio: ['ignore', 'pipe', 'pipe'] });
  let log = '';
  for (const stream of [child.stdout, child.stderr]) stream.on('data', data => { log += data; });

  // For a failure: whether VS Code itself is still there, and what it printed about errors.
  const report = () => {
    const ended = child.signalCode || (child.exitCode !== null && `exit code ${child.exitCode}`);
    // Its log files too: when the computer has no file watchers left, VS Code only says so there.
    const logs = fs.existsSync(at('user/logs')) ? fs.readdirSync(at('user/logs'), { recursive: true }).filter(file => file.endsWith('.log')) : [];
    const lines = [log, ...logs.map(file => fs.readFileSync(at(path.join('user/logs', file)), 'utf8'))].join('\n').split('\n');
    const errors = [...new Set(lines)].filter(line => /\[error\]|fatal|inotify|EMFILE|ENOSPC|too many|watcher/i.test(line));
    return `VS Code ${ended ? `ended by itself: ${ended}` : 'is still running'}. ${errors.length ? `It printed:\n${errors.slice(-15).join('\n')}` : 'It printed no errors.'}${watchers}`;
  };

  let browser;
  const close = async () => {
    process.off('exit', stop);
    await browser?.close().catch(() => {});
    kill();
    // Everything VS Code started has this folder in its command line.
    const left = () => {
      const [program, ...args] = onWindows
        ? ['powershell', '-NoProfile', '-Command', `Get-CimInstance Win32_Process | Where-Object { $_.ProcessId -ne $PID -and $_.CommandLine -like '*${path.basename(root)}*' } | ForEach-Object { $_.ProcessId }`]
        : ['pgrep', '-f', root];
      const { error, stdout } = spawnSync(program, args, { encoding: 'utf8' });
      if (error) throw error;
      return stdout.trim();
    };
    try {
      await until('every process of the test window has ended', () => !left(), 20000);
    } finally {
      for (const dir of new Set([root, home])) fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
    }
  };
  // The whole group: VS Code is many processes.
  function kill() {
    if (onWindows) return void spawnSync('taskkill', ['/T', '/F', '/PID', String(child.pid)]);
    try { process.kill(-child.pid, 'SIGKILL'); } catch { /* it has ended */ }
    // The Dev Containers extension starts a helper outside the group.
    if (container) spawnSync('pkill', ['-KILL', '-f', root]);
  }
  // Also when the run is stopped halfway.
  function stop() {
    kill();
    // VS Code's processes take a moment to end, and may still write here until then.
    for (let i = 0; i < 20 && (fs.existsSync(root) || fs.existsSync(home)); i++) {
      try { for (const dir of new Set([root, home])) fs.rmSync(dir, { recursive: true, force: true }); } catch { /* again */ }
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 100);
    }
  }
  process.on('exit', stop);
  ['SIGINT', 'SIGTERM'].forEach(signal => process.once(signal, () => process.exit(1)));

  try {
    browser = await until('VS Code answers', async () => {
      if (child.exitCode !== null) return null;
      return chromium.connectOverCDP(`http://127.0.0.1:${port}`);
    }, 60000);
    const page = await until('a window opens', () => browser.contexts()[0].pages()[0], 30000);
    await page.waitForSelector('.monaco-workbench .statusbar', { timeout: 60000 });
    // Without a screen, VS Code makes a tiny window with no room for a sheet.
    await page.setViewportSize({ width: 1400, height: 900 });
    return { report, page, folder, settings: at('user/User/settings.json'), close, ...actions(page) };
  } catch (e) {
    const story = report();
    await close().catch(() => {});
    throw new Error(`${e.message}\n${story}`);
  }
}

// What a person does in the window.
function actions(page) {
  const picker = '.quick-input-widget:not([style*="display: none"])';

  // Runs a command from the Command Palette by its full title.
  async function command(title) {
    const input = page.locator(`${picker} input`).first();
    const first = page.locator(`${picker} .monaco-list-row`).first();
    await until(`the Command Palette offers "${title}"`, async () => {
      // Opened again each time: just after the start it may not know the command yet, and it doesn't look twice.
      if (await input.isVisible()) await page.keyboard.press('Escape');
      await page.keyboard.press('F1');
      await input.fill(`>${title}`, { timeout: 2000 });
      return until(title, async () => (await first.innerText({ timeout: 500 })).includes(title), 3000);
    }, 60000);
    await page.keyboard.press('Enter');
  }

  // Runs a function in the panel's own page, until its answer is truthy.
  const inPanel = (what, ask, arg) => until(what, async () => {
    let answer;
    for (const frame of page.frames()) {
      // A frame that is going away can't answer; the next one can.
      const found = await frame.evaluate(() => !!document.getElementById('content') && !!document.getElementById('notice')).catch(() => false);
      if (found) answer = await frame.evaluate(ask, arg);
      if (answer) return answer;
    }
    return answer;
  });

  // The frame the panel is in now, for clicks and typing.
  const panel = () => until('the panel is there', async () => {
    for (const frame of page.frames()) {
      if (await frame.locator('#content').isVisible().catch(() => false)) return frame;
    }
    return null;
  });

  // Drags the panel's left edge, as the list takes most of the width it starts with.
  async function widen(by) {
    const bar = page.locator('.part.auxiliarybar');
    const before = await until('the panel has a place', () => bar.boundingBox());
    // The handle beside that edge: on it in older versions, in a gap before it in newer ones.
    const x = await until('the edge has a handle', () => page.evaluate(edge => [...document.querySelectorAll('.monaco-sash.vertical:not(.disabled)')]
      .map(sash => sash.getBoundingClientRect()).filter(at => at.height > 0).map(at => at.x + at.width / 2)
      .find(x => Math.abs(x - edge) < 8), before.x));
    await page.mouse.move(x, before.y + 300);
    await page.mouse.down();
    await page.mouse.move(x - by, before.y + 300, { steps: 5 });
    await page.mouse.up();
    await until('the panel is wider', async () => (await bar.boundingBox()).width >= before.width + by - 20);
  }

  // Clicks in the panel. A redraw can take the page away in the middle of a click, so it tries again.
  const click = selector => until(`${selector} can be clicked`, async () => {
    await (await panel()).locator(selector).click({ timeout: 3000 });
    return true;
  });

  // Runs Choose Folder. Answers what the picker shows, and what a person can do in it.
  async function chooseFolder() {
    await command('Cheatsheets: Choose Folder');
    const input = page.locator(`${picker} input`).first();
    const title = await until('the folder picker opens', async () => {
      const text = await page.locator(`${picker} .quick-input-title`).innerText({ timeout: 500 });
      return text.startsWith('Choose your cheatsheets folder') && await input.inputValue() && text;
    });
    const closed = () => until('the picker closes', async () => !await input.isVisible());
    return {
      title, start: await input.inputValue(),
      // From the box: with the keyboard on the button, VS Code doesn't close the picker.
      async cancel() { await input.press('Escape'); await closed(); },
      // Types a folder and presses the button. It can take a moment to look the folder up, so it is pressed again.
      async use(folder) {
        await input.fill(folder);
        await until(`${folder} is taken`, async () => {
          await page.locator(`${picker} .monaco-button`, { hasText: 'Use This Folder' }).first().click({ timeout: 1000 }).catch(() => {});
          await pause(300);
          return !await input.isVisible();
        });
      },
      async refuses(folder, words) {
        await input.fill(folder);
        await until(`it says "${words}"`, async () => {
          await page.locator(`${picker} .monaco-button`, { hasText: 'Use This Folder' }).first().click({ timeout: 1000 });
          return (await page.locator(picker).innerText()).includes(words);
        });
      }
    };
  }

  return { chooseFolder, click, command, inPanel, panel, until, widen };
}

module.exports = { openWindow, VERSION };
