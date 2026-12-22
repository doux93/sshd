// Runs the Windows executable from a verified artifact or published release. The Linux endpoint is an
// isolated WSL2 Ubuntu OpenSSH server, with its own temporary user and keys.
// It does not connect to user infrastructure or use real user credentials.
const assert = require('node:assert/strict');
const { spawn, spawnSync, execFileSync } = require('node:child_process');
const { createHash, randomBytes } = require('node:crypto');
const fs = require('node:fs');
const net = require('node:net');
const { tmpdir } = require('node:os');
const { resolve, join } = require('node:path');
const { StringDecoder } = require('node:string_decoder');
const { chromium, expect } = require('../web/node_modules/@playwright/test');

assert.equal(process.platform, 'win32', 'This acceptance must run natively on Windows');
assert.equal(process.env.GITHUB_ACTIONS, 'true', 'Disposable GitHub runner required; do not run this fixture against a personal WSL distribution');
const distribution = process.env.WSL_DISTRO || 'Ubuntu-24.04';
assert.ok(['Ubuntu-22.04', 'Ubuntu-24.04'].includes(distribution), 'Unsupported acceptance distribution');
const root = resolve(__dirname, '..');
const packageVersion = fs.readFileSync(join(root, '.acceptance-download/unpacked/VERSION'), 'utf8').trim();
assert.match(packageVersion, /^\d+\.\d+\.\d+(?:-[a-z0-9.]+)?$/);
const output = join(root, 'acceptance-results');
fs.mkdirSync(output, { recursive: true });
const local = fs.mkdtempSync(join(tmpdir(), 'sshx 中文 验收 '));
const runID = randomBytes(6).toString('hex');
const user = 'sx_' + runID;
const remote = '/tmp/sshx-acceptance-' + runID;
const password = randomBytes(24).toString('hex');
const envValue = 'keep_' + runID;
const evidence = { release: 'v' + packageVersion, packageSource: process.env.PACKAGE_SOURCE || 'published release', distribution, scope: 'Native Windows executable -> WSL2 Ubuntu OpenSSH/tmux', checks: [], success: false };
evidence.packageSHA256 = createHash('sha256').update(fs.readFileSync(join(root, '.acceptance-download/sshx-Windows-amd64.zip'))).digest('hex');
const wsClients = new Set();
const proxySockets = new Set();
let app, url, browser, page, terminal, proxy, fixtureStarted = false;
const binary = join(local, 'sshx 工作台.exe');
const database = join(local, '工作台 数据.db');
const keyPath = join(local, '连接 私钥');
fs.copyFileSync(join(root, '.acceptance-download/unpacked/sshx.exe'), binary);
const version = execFileSync(binary, ['--version'], { encoding: 'utf8' }).trim();
assert.ok(version.startsWith('sshx ' + evidence.release.slice(1) + ' ('), 'Unexpected executable version');
evidence.executable = version;

function check(name, details) {
  evidence.checks.push({ name, ...(details ? { details } : {}) });
  console.log('PASS: ' + name);
}
function wsl(args, options = {}) {
  return spawnSync('C:\\Windows\\System32\\wsl.exe', ['-d', distribution, '-u', 'root', '--', ...args], { encoding: 'utf8', timeout: 30000, ...options });
}
function wslOK(args, options) {
  const r = wsl(args, options);
  if (r.error || r.status !== 0) throw Error('WSL fixture command failed: ' + (r.error?.message || r.stderr));
  return r.stdout.trim();
}
async function until(predicate, message, timeout = 15000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    if (await predicate()) return;
    await new Promise(r => setTimeout(r, 50));
  }
  throw Error(message);
}
async function startApp() {
  app = spawn(binary, ['--addr', '127.0.0.1:0', '--data', database, '--open-browser=false'], { stdio: ['ignore', 'pipe', 'pipe'] });
  url = await new Promise((resolveURL, reject) => {
    let data = '';
    const timer = setTimeout(() => reject(Error('sshx startup timed out')), 15000);
    const read = chunk => {
      data = (data + chunk.toString()).slice(-16000);
      const match = data.match(/http:\/\/127\.0\.0\.1:\d+\/\?token=[^\s]+/);
      if (match) { clearTimeout(timer); resolveURL(new URL(match[0])); }
    };
    app.stdout.on('data', read); app.stderr.on('data', read);
    app.once('error', err => { clearTimeout(timer); reject(err); });
    app.once('exit', code => { clearTimeout(timer); reject(Error('sshx exited during startup: ' + code)); });
  });
}
async function stopApp() {
  if (!app || app.exitCode !== null || app.signalCode !== null) return;
  const child = app;
  await new Promise((resolveExit, reject) => {
    const timer = setTimeout(() => reject(Error('sshx did not exit')), 10000);
    child.once('exit', () => { clearTimeout(timer); resolveExit(); });
    // On Windows this forcibly terminates the process, exercising crash recovery.
    child.kill('SIGKILL');
  });
}
async function api(path, { method = 'GET', data, body, token } = {}) {
  return fetch(url.origin + '/api' + path, {
    method, body: body ?? (data === undefined ? undefined : JSON.stringify(data)),
    headers: { 'X-Auth-Token': token ?? url.searchParams.get('token'), 'Content-Type': data === undefined ? 'application/octet-stream' : 'application/json' },
    signal: AbortSignal.timeout(35000),
  });
}
async function json(path, options, status = 200) {
  const r = await api(path, options);
  assert.equal(r.status, status, path + ': ' + await r.clone().text());
  return r.json();
}
async function ok(path, options, status = 204) {
  const r = await api(path, options);
  assert.equal(r.status, status, path + ': ' + await r.text());
}
async function attach(id) {
  const target = new URL('/ws', url); target.protocol = 'ws:';
  target.searchParams.set('token', url.searchParams.get('token'));
  const ws = new WebSocket(target); ws.binaryType = 'arraybuffer'; wsClients.add(ws);
  const state = { ws, output: '', attached: false, error: null };
  const decoder = new StringDecoder('utf8');
  ws.addEventListener('error', () => { state.error = 'WebSocket error'; });
  ws.addEventListener('message', event => {
    if (typeof event.data === 'string') {
      const message = JSON.parse(event.data);
      if (message.type === 'attached' && message.channelId === 1) state.attached = true;
      if (message.type === 'error') state.error = message.message;
    } else {
      const bytes = Buffer.from(event.data);
      if (bytes[0] === 1) state.output = (state.output + decoder.write(bytes.subarray(1))).slice(-100000);
    }
  });
  await until(() => ws.readyState === WebSocket.OPEN || state.error, 'WebSocket open timed out');
  assert.equal(state.error, null);
  ws.send(JSON.stringify({ type: 'attach', sessionId: id, channelId: 1, cols: 140, rows: 32, sizeMode: 'negotiate' }));
  await until(() => state.attached || state.error, 'Terminal attach timed out');
  assert.equal(state.error, null);
  state.send = command => { state.output = ''; ws.send(Buffer.concat([Buffer.from([1]), Buffer.from(command + '\r')])); };
  return state;
}
async function measure(terminal, tag, initialize = false) {
  const setup = initialize ? `export SSHX_ACCEPTANCE=${envValue}; cd "$HOME"; sleep 300 & export SSHX_JOB=$!; ` : '';
  terminal.send(setup + `kill -0 "$SSHX_JOB" && printf '\\n${tag}:%s:%s:%s:%s\\n' "$$" "$SSHX_ACCEPTANCE" "$PWD" "$SSHX_JOB"`);
  const pattern = new RegExp(tag + ':([0-9]+):' + envValue + ':/home/' + user + ':([0-9]+)');
  await until(() => pattern.test(terminal.output), 'Original shell/job marker missing: ' + tag);
  const match = terminal.output.match(pattern);
  return { shellPID: match[1], jobPID: match[2] };
}

(async () => {
  try {
    fixtureStarted = true;
    const linuxPort = Number(wslOK(['bash', '-s'], { input: `set -euo pipefail
mkdir -p '${remote}' /run/sshd
chmod 700 '${remote}'
useradd -m -s /bin/bash '${user}'
printf '%s:%s\\n' '${user}' '${password}' | chpasswd
ssh-keygen -q -t ed25519 -N '' -f '${remote}/host'
ssh-keygen -q -t ed25519 -N '' -f '${remote}/identity'
install -d -m 700 -o '${user}' -g '${user}' '/home/${user}/.ssh'
install -m 600 -o '${user}' -g '${user}' '${remote}/identity.pub' '/home/${user}/.ssh/authorized_keys'
port=$(python3 -c 'import socket; s=socket.socket(); s.bind(("127.0.0.1",0)); print(s.getsockname()[1]); s.close()')
cat > '${remote}/sshd_config' <<EOF
ListenAddress 127.0.0.1
Port $port
HostKey ${remote}/host
PidFile ${remote}/sshd.pid
AuthorizedKeysFile .ssh/authorized_keys
PasswordAuthentication yes
KbdInteractiveAuthentication no
UsePAM no
PermitRootLogin no
AllowUsers ${user}
Subsystem sftp internal-sftp
LogLevel ERROR
EOF
/usr/sbin/sshd -f '${remote}/sshd_config' -E '${remote}/sshd.log'
printf '%s' "$port"
` }));
    assert.ok(Number.isInteger(linuxPort) && linuxPort > 0);
    fs.writeFileSync(keyPath, wslOK(['cat', remote + '/identity']) + '\n');
    evidence.linux = wslOK(['uname', '-sr']);
    const osRelease = wslOK(['bash', '-s'], { input: '. /etc/os-release\nprintf "%s|%s" "$ID" "$VERSION_ID"\n' });
    assert.equal(osRelease, 'ubuntu|' + distribution.slice('Ubuntu-'.length), 'Actual Linux distribution differs from matrix target');
    evidence.osRelease = osRelease;
    evidence.openssh = wslOK(['dpkg-query', '-W', 'openssh-server']);
    evidence.tmux = wslOK(['tmux', '-V']);
    check('Isolated Ubuntu OpenSSH server and disposable login created', { distribution, osRelease, openssh: evidence.openssh, tmux: evidence.tmux });
    await until(() => new Promise(resolveReady => {
      const socket = net.connect(linuxPort, '127.0.0.1');
      let banner = '';
      const finish = ready => { socket.destroy(); resolveReady(ready); };
      socket.setTimeout(1000);
      socket.once('error', () => finish(false));
      socket.once('close', () => resolveReady(false));
      socket.once('timeout', () => finish(false));
      socket.on('data', chunk => { banner += chunk; if (banner.startsWith('SSH-')) finish(true); });
    }), 'WSL OpenSSH endpoint not reachable from Windows', 40000);

    proxy = net.createServer(client => {
      const upstream = net.connect(linuxPort, '127.0.0.1');
      proxySockets.add(client); proxySockets.add(upstream);
      const close = () => { client.destroy(); upstream.destroy(); proxySockets.delete(client); proxySockets.delete(upstream); };
      client.on('error', close); upstream.on('error', close);
      client.on('close', close); upstream.on('close', close);
      client.pipe(upstream); upstream.pipe(client);
    });
    await new Promise(r => proxy.listen(0, '127.0.0.1', r));
    const config = { host: '127.0.0.1', port: proxy.address().port, user, authType: 'password', persistentTerminal: true };
    await startApp();
    assert.equal((await fetch(url.origin + '/api/nodes')).status, 401);
    let result = await api('/connections/test', { method: 'POST', data: { config, password } });
    assert.equal(result.status, 409, 'First connection must request host-key trust');
    const prompt = (await result.json()).hostKey;
    assert.ok(prompt.fingerprint && prompt.host);
    await json('/connections/test', { method: 'POST', data: { config, password, accepts: { [prompt.host]: prompt.fingerprint } } });
    assert.equal((await json('/nodes')).length, 0);
    assert.equal((await json('/sessions')).length, 0);
    result = await api('/connections/test', { method: 'POST', data: { config, password: 'incorrect-disposable-password' } });
    assert.ok(result.status >= 400);
    assert.equal((await result.json()).code, 'authentication');
    check('Real host-key confirmation and wrong-password rejection; draft test creates no host/session');

    const node = await json('/nodes', { method: 'POST', data: { kind: 'connection', name: 'Linux 验收主机', config, password } }, 201);
    assert.equal(node.config.hasPassword, true);
    assert.equal(JSON.stringify(node).includes(password), false);
    // Re-test published betas with the same checks as the candidate package.
    // Releases through v0.3.2 predate the tray, editor and automatic recovery.
    const [major, minor, patch] = packageVersion.split('-')[0].split('.').map(Number);
    const dailyFeatures = !process.env.RELEASE_TAG || major > 0 || minor > 3 || (minor === 3 && patch >= 3);
    const workspaceFeatures = dailyFeatures && packageVersion !== '0.3.3-beta.1';
    const beta3 = workspaceFeatures && packageVersion !== '0.3.3-beta.2';
    const beta4 = beta3 && packageVersion !== '0.3.3-beta.3';
    const beta5 = beta4 && packageVersion !== '0.3.3-beta.4';
    const beta7 = beta5 && !['0.3.3-beta.5', '0.3.3-beta.6'].includes(packageVersion);
    const beta9 = beta7 && !['0.3.3-beta.7', '0.3.3-beta.8'].includes(packageVersion);
    if (dailyFeatures) {
      // The isolated sshd is both the gateway and the endpoint on its own loopback.
      const draft = { name: '目标', config: { ...config, port: linuxPort, jumpNodeId: node.id }, password };
      const challenge = await json('/connections/test', { method: 'POST', data: draft }, 409);
      assert.equal(challenge.hostKey.fingerprint, prompt.fingerprint);
      const route = await json('/connections/test', { method: 'POST', data: { ...draft, accepts: { [challenge.hostKey.host]: challenge.hostKey.fingerprint } } });
      assert.deepEqual(route.hops.map(h => h.name), [node.name, draft.name]);
      assert.ok(route.hops.every(h => h.elapsedMs >= 0));
      const child = await json('/nodes', { method: 'POST', data: { ...draft, kind: 'connection' } }, 201);
      await ok('/nodes/' + node.id, { method: 'DELETE' }, 409);
      await ok('/nodes/' + child.id, { method: 'DELETE' });
      check('Two-hop SSH timings, separate host confirmation and jump deletion guard');
    }
    let session = await json('/nodes/' + node.id + '/connect', { method: 'POST', data: {} }, 201);
    assert.ok(session.recoveryId);
    terminal = await attach(session.id);
    const original = await measure(terminal, 'INITIAL', true);
    check('Windows saved credential opens real Linux tmux shell and background job', original);

    browser = await chromium.launch();
    page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    const browserInput = { attached: 0, receivedBytes: 0, sentBytes: 0, lineBreaks: 0, input: '', events: [] };
    const browserStart = Date.now();
    evidence.browserInput = browserInput;
    page.on('websocket', socket => {
      socket.on('framereceived', ({ payload }) => {
        if (typeof payload === 'string') {
          const message = JSON.parse(payload);
          if (message.type === 'attached') {
            browserInput.attached++;
            browserInput.events.push({ event: 'attached', ms: Date.now() - browserStart });
          }
        } else browserInput.receivedBytes += payload.length;
      });
      socket.on('framesent', ({ payload }) => {
        if (typeof payload !== 'string') {
          browserInput.sentBytes += payload.length;
          if (/[\r\n]/.test(payload.subarray(1).toString())) browserInput.lineBreaks++;
          browserInput.input = (browserInput.input + payload.subarray(1).toString()).slice(-4000);
        }
      });
    });
    await page.goto(url.href);
    await expect(page.getByRole('tab', { name: node.name, exact: true })).toBeVisible();
    await page.locator('.xterm-screen').click();
    browserInput.events.push({ event: 'keyboard-start', ms: Date.now() - browserStart });
    browserInput.focusBefore = await page.evaluate(() => document.activeElement?.className);
    // Exercise Bash readline itself: Ctrl+K must reach Linux, not open the AI UI.
    await page.keyboard.type("echo SHOULD_NOT_EXECUTE");
    await page.keyboard.press('Home');
    await page.keyboard.press('Control+k');
    await page.keyboard.type("printf '\\nUI_SUM:%s\\n' \"$((17+25))\"");
    await page.keyboard.press('Enter');
    await until(() => terminal.output.includes('UI_SUM:42'), 'Browser keyboard did not reach Linux shell');
    assert.doesNotMatch(browserInput.input, /\x1b\[[?>=][0-9;]*c/, 'Replayed device query generated a late terminal reply');
    assert.ok(browserInput.input.includes('\x0b'), 'Ctrl+K did not reach the remote shell');
    check('Native Windows Chromium terminal keyboard and Ctrl+K reach Linux shell');

    if (beta4) {
      // Select two words, so a lost selection cannot pass via single-word fallback.
      await page.context().grantPermissions(['clipboard-read', 'clipboard-write'], { origin: url.origin });
      terminal.send("printf '\\033[2J\\033[H%s%s MARKER\\n' SSHX_ COPY && tmux set-option mouse on");
      await until(() => terminal.output.includes('SSHX_COPY'), 'Copy marker missing in tmux');
      await expect(page.locator('.xterm.enable-mouse-events')).toBeVisible();
      const grid = await page.locator('.xterm-screen').boundingBox();
      const inputBefore = browserInput.sentBytes;
      await page.keyboard.down('Shift');
      await page.mouse.move(grid.x + 1, grid.y + 7);
      await page.mouse.down();
      await page.mouse.move(grid.x + 230, grid.y + 7, { steps: 10 });
      await page.mouse.up();
      await page.keyboard.up('Shift');
      await page.mouse.click(grid.x + 20, grid.y + 7, { button: 'right' });
      await page.getByRole('menuitem', { name: '复制选中内容', exact: true }).click();
      await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe('SSHX_COPY MARKER');
      assert.equal(browserInput.sentBytes, inputBefore, 'Local copy sent input to tmux');
      terminal.send('tmux set-option mouse off');
      await expect(page.locator('.xterm.enable-mouse-events')).toHaveCount(0);
      check('Windows Chromium copies a Shift-drag selection from mouse-enabled Linux tmux without sending the click');
    }

    const payload = randomBytes(2 * 1024 * 1024);
    const localFile = join(local, '中文 空格 文件.bin'); fs.writeFileSync(localFile, payload);
    const originalPath = '/home/' + user + '/中文 空格 文件.bin';
    const renamedPath = '/home/' + user + '/已重命名 文件.bin';
    const digest = createHash('sha256').update(payload).digest('hex');
    await page.getByRole('button', { name: '文件', exact: true }).click();
    await expect(page.getByLabel('远端目录')).toHaveValue('/home/' + user);
    await page.locator('input[type=file]').setInputFiles(localFile);
    await expect(page.getByRole('complementary', { name: '上传队列' }).getByText('已完成', { exact: true })).toBeVisible({ timeout: 30000 });
    const query = path => '?session=' + session.id + '&path=' + encodeURIComponent(path);
    let downloaded = await api('/files/download' + query(originalPath));
    assert.equal(downloaded.status, 200);
    assert.equal(createHash('sha256').update(Buffer.from(await downloaded.arrayBuffer())).digest('hex'), digest);
    assert.equal(wslOK(['sha256sum', '--', originalPath]).split(/\s+/)[0], digest);
    await ok('/files/rename?session=' + session.id, { method: 'POST', data: { path: originalPath, newPath: renamedPath } });
    downloaded = await api('/files/download' + query(renamedPath));
    assert.equal(downloaded.status, 200);
    assert.equal(createHash('sha256').update(Buffer.from(await downloaded.arrayBuffer())).digest('hex'), digest);
    check('2 MiB SFTP browser upload, Linux-side hash, download and rename with Chinese/spaced filenames', { bytes: payload.length, sha256: digest });

    if (dailyFeatures) {
      const name = '测试 配置.txt';
      const textPath = '/home/' + user + '/' + name;
      await page.locator('input[type=file]').setInputFiles({ name, mimeType: 'text/plain', buffer: Buffer.from('first\r\n') });
      await page.getByRole('button', { name: '收起上传队列' }).click();
      await page.getByRole('button', { name: '编辑 ' + name, exact: true }).click();
      const editor = page.getByRole('dialog', { name: /编辑远端文件/ });
      const input = editor.getByLabel('文件内容');
      await expect(input).toHaveValue('first\n');
      await editor.getByLabel('保存前在同目录备份').check();
      await input.fill('第二版\n');
      await input.press('Control+s');
      await expect(editor.getByRole('status')).toContainText('已保存');
      const backup = (await editor.getByRole('status').innerText()).split('备份到 ')[1];
      assert.ok(backup.startsWith(textPath + '.sshx-'));
      assert.equal(await (await api('/files/download' + query(backup))).text(), 'first\r\n');
      assert.equal(await (await api('/files/download' + query(textPath))).text(), '第二版\r\n');
      await ok('/files/upload' + query(textPath), { method: 'POST', body: 'external' }, 200);
      await input.fill('unsaved');
      await input.press('Control+s');
      await expect(editor.getByRole('alert')).toContainText('未覆盖');
      await expect(input).toHaveValue('unsaved');
      if (workspaceFeatures) {
        await expect(editor.getByLabel('远端当前内容')).toHaveValue('external');
        const draft = page.waitForEvent('download');
        await editor.getByRole('button', { name: '下载草稿' }).click();
        assert.equal(fs.readFileSync(await (await draft).path(), 'utf8'), 'unsaved');
        check('Conflict comparison displays the external version and exports the original draft');
      }
      assert.equal(await (await api('/files/download' + query(textPath))).text(), 'external');
      page.once('dialog', dialog => dialog.accept());
      await editor.getByRole('button', { name: '关闭', exact: true }).click();
      if (workspaceFeatures) {
        const folder = join(local, '文件夹 样本');
        fs.mkdirSync(join(folder, '子目录'), { recursive: true });
        fs.writeFileSync(join(folder, '子目录', '配置.txt'), 'nested');
        const picker = page.waitForEvent('filechooser');
        await page.getByRole('button', { name: '上传文件夹', exact: true }).click();
        await (await picker).setFiles(folder);
        const form = page.getByRole('dialog', { name: '上传文件夹' });
        await expect(form.getByLabel('新目录名称')).toHaveValue('文件夹 样本');
        await form.getByRole('button', { name: '开始上传' }).click();
        const row = page.getByRole('article').filter({ hasText: '子目录/配置.txt' });
        await expect(row.getByText('已完成', { exact: true })).toBeVisible();
        const nested = '/home/' + user + '/文件夹 样本/子目录/配置.txt';
        await ok('/files/upload' + query(nested) + '&createOnly=1', { method: 'POST', body: 'duplicate' }, 409);
        assert.equal(await (await api('/files/download' + query(nested))).text(), 'nested');
        await page.getByRole('button', { name: '收起上传队列' }).click();
        check('Windows folder selection preserves nested Chinese paths and refuses duplicate files');
        if (beta3) {
          const revision = (await json('/files/revision' + query(nested))).revision;
          const replacement = content => fetch(url.origin + '/api/files/upload' + query(nested), {
            method: 'POST', headers: { 'X-Auth-Token': url.searchParams.get('token'), 'If-Match': '"' + revision + '"' }, body: content,
          });
          await ok('/files/upload' + query(nested) + '&checked=1', { method: 'POST', body: 'missing revision' }, 400);
          assert.equal((await replacement('second')).status, 200);
          assert.equal((await replacement('repeat')).status, 409);
          assert.equal(await (await api('/files/download' + query(nested))).text(), 'second');
          check('Queued SFTP replacement rejects a stale revision even for same-length contents');
          const zip = await api('/files/archive?session=' + session.id, { method: 'POST', data: {
            directory: '/home/' + user, names: [name, '已重命名 文件.bin']
          } });
          assert.equal(zip.status, 200);
          const archive = Buffer.from(await zip.arrayBuffer());
          assert.equal(archive.readUInt32LE(0), 0x04034b50);
          assert.ok(archive.includes(payload) && archive.includes(Buffer.from('external')) && archive.includes(Buffer.from(name)));
          check('Selected file ZIP contains the original 2 MiB payload and Chinese text filename');
        }
      }
      await page.getByRole('button', { name: '会话库', exact: true }).click();
      await page.getByLabel('断线后自动恢复保活终端').check();
      await page.getByRole('button', { name: '收起会话库' }).click();
      check('Browser UTF-8 edit, CRLF, remote backup, conflict and unsaved draft retention');
    }

    const keyNode = await json('/nodes', { method: 'POST', data: { kind: 'connection', name: 'Windows 私钥路径', config: { ...config, authType: 'key', keyPath, persistentTerminal: false } } }, 201);
    const keySession = await json('/nodes/' + keyNode.id + '/connect', { method: 'POST', data: {} }, 201);
    const keyTerminal = await attach(keySession.id);
    keyTerminal.send("printf '\\nKEY_SYSTEM:%s\\n' \"$(uname -s)\"");
    await until(() => keyTerminal.output.includes('KEY_SYSTEM:Linux'), 'Private-key authentication failed');
    await ok('/sessions/' + keySession.id, { method: 'DELETE' });
    await ok('/nodes/' + keyNode.id, { method: 'DELETE' });
    check('Windows private-key path with Chinese characters/spaces authenticates to Linux');

    if (beta5) {
      await page.locator('.xterm-screen').click();
      await expect(page.locator('.xterm-helper-textarea')).toBeFocused();
    }
    for (const socket of proxySockets) socket.destroy();
    await until(async () => (await json('/sessions')).find(s => s.id === session.id)?.state === 'closed', 'Broken SSH connection not detected');
    if (dailyFeatures) {
      const previous = session;
      await until(async () => {
        const next = (await json('/sessions')).find(s => s.recoveryId === previous.recoveryId && s.state === 'active' && s.id !== previous.id);
        if (!next) return false;
        session = next;
        return true;
      }, 'Automatic tmux recovery did not reconnect', 45000);
      await expect(page.getByRole('tab', { name: node.name, exact: true })).toHaveAttribute('aria-selected', 'true');
      check('Automatic tmux resume replaces the disconnected browser tab');
    } else {
      session = await json('/recovery/' + session.recoveryId + '/resume', { method: 'POST', data: {} }, 201);
    }
    terminal = await attach(session.id);
    assert.deepEqual(await measure(terminal, 'NETWORK'), original);
    check('Actual SSH TCP interruption and resume preserve shell PID, background job PID, environment and directory');

    if (beta5) {
      // Inspect the UTF-8 bytes read by the resumed shell, independent of its
      // locale and fonts. CDP drives Chromium IME events, not the OS switcher.
      const input = page.locator('.xterm-helper-textarea');
      await expect(input).toBeEditable();
      await expect(input).toBeFocused();
      terminal.send("printf '\\nIME_%s\\n' READY; IFS= read -r line && printf '\\nIME_HEX:%s\\n' \"$(printf '%s' \"$line\" | od -An -tx1 | tr -d ' \\n')\"; unset line");
      await until(() => terminal.output.includes('IME_READY'), 'Linux input receiver did not start');
      const cdp = await page.context().newCDPSession(page);
      const text = '中文输入';
      const before = browserInput.sentBytes;
      await cdp.send('Input.imeSetComposition', { text: 'zhongwen', selectionStart: 8, selectionEnd: 8 });
      await expect(page.locator('.composition-view.active')).toHaveText('zhongwen');
      if (beta7) {
        // Candidate navigation can have a normal keyCode and isComposing=true.
        await input.dispatchEvent('keydown', { key: 'ArrowDown', code: 'ArrowDown', keyCode: 40, isComposing: true });
        await expect(page.locator('.composition-view.active')).toHaveText('zhongwen');
      }
      if (beta9) {
        await input.dispatchEvent('keydown', { key: 'ArrowRight', code: 'ArrowRight', keyCode: 39, isComposing: false });
        await expect(page.locator('.composition-view.active')).toHaveText('zhongwen');
      }
      assert.equal(browserInput.sentBytes, before, 'Uncommitted composition reached SSH');
      await cdp.send('Input.insertText', { text });
      await until(() => browserInput.input.endsWith(text), 'Chromium did not commit Chinese text');
      await page.keyboard.press('Enter');
      await until(() => terminal.output.includes('IME_HEX:' + Buffer.from(text).toString('hex')), 'Incorrect UTF-8 after tmux recovery');
      check('Windows Chromium IME composition after SSH recovery delivers Chinese text to the resumed Linux shell');
      if (beta7) {
        terminal.send("printf '\\nLOCAL_%s\\n' READY; IFS= read -r line && printf '\\nLOCAL_HEX:%s\\n' \"$(printf '%s' \"$line\" | od -An -tx1 | tr -d ' \\n')\"; unset line");
        await until(() => terminal.output.includes('LOCAL_READY'), 'Local input receiver did not start');
        await page.getByRole('button', { name: '中文输入', exact: true }).click();
        const draft = page.getByLabel('待插入文本');
        await expect(draft).toBeFocused();
        const local = '你好 Codex';
        await cdp.send('Input.imeSetComposition', { text: 'nihao', selectionStart: 5, selectionEnd: 5 });
        await cdp.send('Input.insertText', { text: local });
        await expect(draft).toHaveValue(local);
        const breaksBeforeInsert = browserInput.lineBreaks;
        await page.getByRole('button', { name: '插入终端' }).click();
        await expect(input).toBeFocused();
        await until(() => browserInput.input.includes(local), 'Missing local text');
        assert.equal(browserInput.lineBreaks, breaksBeforeInsert, 'Insertion submitted the line');
        await page.keyboard.press('Enter');
        await until(() => terminal.output.includes('LOCAL_HEX:' + Buffer.from(local).toString('hex')), 'Incorrect local UTF-8');
        check('Candidate navigation keeps preedit local and explicit insertion reaches Linux once without Enter');
      }
      await cdp.detach();
    }

    const previousToken = url.searchParams.get('token');
    await stopApp();
    await startApp();
    assert.equal((await api('/nodes', { token: previousToken })).status, 401);
    const saved = (await json('/nodes')).find(n => n.id === node.id);
    assert.equal(saved.config.hasPassword, true);
    assert.equal((await json('/recovery')).length, 1);
    if (workspaceFeatures) {
      const recoveryId = session.recoveryId;
      await page.goto(url.href);
      await page.getByRole('button', { name: '恢复工作区', exact: true }).click();
      const restore = page.getByRole('dialog', { name: '恢复工作区' });
      await restore.getByRole('checkbox', { name: '恢复 ' + node.name }).check();
      await restore.getByRole('button', { name: /恢复所选/ }).click();
      await expect(restore).toBeHidden({ timeout: 30000 });
      await expect(page.getByRole('tab', { name: node.name, exact: true })).toBeVisible();
      session = (await json('/sessions')).find(s => s.state === 'active' && s.recoveryId === recoveryId);
      assert.ok(session);
      check('Workspace selection in the restarted Windows browser recovers the expected terminal');
    } else {
      session = await json('/recovery/' + session.recoveryId + '/resume', { method: 'POST', data: {} }, 201);
    }
    terminal = await attach(session.id);
    assert.deepEqual(await measure(terminal, 'RESTART'), original);
    check('Force-killed Windows executable restarts on same database and retrieves saved credential; original Linux shell/job survive');

    await page.goto(url.href);
    await page.getByRole('button', { name: '会话库', exact: true }).click();
    const card = page.getByRole('article', { name: '保活终端 ' + node.name });
    await expect(card).toBeInViewport();
    await card.getByRole('button', { name: '打开保活终端' }).click();
    await expect(page.getByRole('tab', { name: node.name, exact: true })).toBeVisible();
    await page.getByRole('button', { name: '会话库', exact: true }).click();
    await expect(card).toContainText('已接入工作台');
    await page.screenshot({ path: join(output, 'windows-linux-recovery.png'), fullPage: true, animations: 'disabled' });
    check('Browser finds recovered terminal after executable restart');

    if (beta3) {
      for (const factor of [1.25, 1.5, 1.75]) {
        const sample = await browser.newPage({ viewport: { width: Math.round(1280 / factor), height: Math.round(900 / factor) }, deviceScaleFactor: factor });
        await sample.goto(url.href);
        await expect(sample.getByRole('tab', { name: node.name, exact: true })).toBeVisible();
        await expect(sample.locator('.xterm-helper-textarea')).toHaveCount(1);
        assert.equal(await sample.evaluate(() => devicePixelRatio), factor);
        await sample.getByRole('button', { name: '工作台诊断与显示设置' }).click();
        const diagnostics = sample.getByRole('dialog', { name: '工作台诊断与显示设置' });
        await expect(diagnostics).toContainText(packageVersion + ' / ' + packageVersion);
        assert.equal(await sample.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), true);
        await sample.screenshot({ path: join(output, 'scale-' + factor + '.png') });
        await sample.close();
      }
      check('Native Windows Chromium at simulated 125%, 150% and 175% retains desktop controls and matching program/UI versions');
    }
    await ok('/files/delete?session=' + session.id, { method: 'POST', data: { path: renamedPath } });
    await ok('/recovery/' + session.recoveryId + '/terminate', { method: 'POST', data: {} }, 400);
    assert.deepEqual(await measure(terminal, 'CONFIRMATION'), original);
    await ok('/recovery/' + session.recoveryId + '/terminate', { method: 'POST', data: { confirmed: true } });
    assert.equal((await json('/recovery')).length, 0);
    assert.notEqual(wsl(['runuser', '-u', user, '--', 'tmux', '-L', 'sshx-' + session.recoveryId, 'has-session', '-t', '=terminal']).status, 0);
    await ok('/nodes/' + node.id, { method: 'DELETE' });
    assert.equal((await json('/nodes')).length, 0);
    check('Remote termination requires confirmation, ends actual tmux session, and saved-host cleanup succeeds');
    evidence.success = true;
  } catch (error) {
    evidence.error = error.message;
    if (terminal) evidence.terminalTail = terminal.output.slice(-12000);
    if (page) {
      evidence.focusAfter = await page.evaluate(() => document.activeElement?.className).catch(() => null);
      await page.screenshot({ path: join(output, 'failure.png'), fullPage: true, timeout: 5000 }).catch(() => {});
    }
    process.exitCode = 1;
    console.error('FAIL: ' + error.message);
  } finally {
    if (browser) await browser.close().catch(() => {});
    for (const ws of wsClients) ws.close();
    // Best-effort removal of only this disposable app database's credentials.
    if (app && app.exitCode === null && app.signalCode === null && url) {
      try {
        for (const rec of await json('/recovery')) await api('/recovery/' + rec.id + '/terminate', { method: 'POST', data: { confirmed: true } });
        for (const s of await json('/sessions')) await api('/sessions/' + s.id, { method: 'DELETE' });
        for (const n of await json('/nodes')) await api('/nodes/' + n.id, { method: 'DELETE' });
      } catch { /* runner is disposable; record normal assertion failure above */ }
    }
    await stopApp().catch(() => {});
    for (const socket of proxySockets) socket.destroy();
    if (proxy) await new Promise(r => proxy.close(r));
    if (fixtureStarted) wsl(['bash', '-s'], { input: `if [ -f '${remote}/sshd.pid' ]; then kill "$(cat '${remote}/sshd.pid')" 2>/dev/null || true; fi\npkill -KILL -u '${user}' 2>/dev/null || true\nuserdel -r '${user}' 2>/dev/null || true\nrm -rf -- '${remote}'\n` });
    fs.rmSync(local, { recursive: true, force: true, maxRetries: 5 });
    fs.writeFileSync(join(output, 'results.json'), JSON.stringify(evidence, null, 2) + '\n');
  }
})().catch(error => { console.error(error.message); process.exitCode = 1; });
