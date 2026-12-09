import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const require = createRequire(import.meta.url);
const { startReport, finishReport, fingerprint, releaseArtifacts } = require('../build/release-reports.cjs');
const version = JSON.parse(await readFile(path.join(root, 'package.json'), 'utf8')).version;
const reportEvidence = startReport(root, 'package');
const artifactsSnapshot = releaseArtifacts(root, version);
const artifacts = path.join(root, 'artifacts');
await mkdir(artifacts, { recursive: true });
const temporary = await mkdtemp(path.join(tmpdir(), 'doubao-packaged-check-'));
const checks = [];
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
async function until(action, label, timeout = 45000, diagnostics) {
  const deadline = Date.now() + timeout;
  let last;
  while (Date.now() < deadline) {
    try { const value = await action(); if (value) return value; } catch (error) { last = error; }
    await wait(100);
  }
  const detail = diagnostics ? `\n${JSON.stringify(await diagnostics(), null, 2)}` : '';
  throw new Error(`Timeout: ${label}${last ? ` (${last.message})` : ''}${detail}`);
}
async function verify(executable, label) {
  const finder = net.createServer();
  await new Promise(resolve => finder.listen(0, '127.0.0.1', resolve));
  const port = finder.address().port;
  await new Promise(resolve => finder.close(resolve));
  const data = path.join(temporary, label);
  const executableFingerprint = fingerprint(executable);
  assert.deepEqual(executableFingerprint, artifactsSnapshot[label], `${label} executable changed after release inventory.`);
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  delete env.DOUBAO_DESK_SELF_TEST;
  const child = spawn(executable, [`--data-dir=${data}`, `--remote-debugging-port=${port}`, '--remote-debugging-address=127.0.0.1'], { cwd: path.dirname(executable), env, stdio: ['ignore', 'pipe', 'pipe'] });
  let log = '';
  child.stdout.on('data', chunk => { log += chunk; });
  child.stderr.on('data', chunk => { log += chunk; });
  const pending = new Map();
  let socket;
  let nextId = 0;
  let browserPid;
  const send = (method, params = {}) => new Promise((resolve, reject) => {
    const id = ++nextId;
    const timer = setTimeout(() => { pending.delete(id); reject(new Error(`${method} timed out`)); }, 12000);
    pending.set(id, { resolve, reject, timer, method });
    socket.send(JSON.stringify({ id, method, params }));
  });
  const evaluate = async expression => {
    const result = await send('Runtime.evaluate', { expression: `{\n${expression}\n}`, awaitPromise: true, returnByValue: true, userGesture: true });
    if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
    return result.result.value;
  };
  const reload = async () => {
    const previousDocument = await evaluate('performance.timeOrigin');
    await send('Page.reload');
    // Page.reload acknowledges the request before the navigation commits. Do not
    // accidentally pass assertions against the still-alive previous document.
    await until(() => evaluate(`performance.timeOrigin !== ${previousDocument} && document.readyState === 'complete'`), 'new packaged document loaded');
  };
  try {
    const page = await until(async () => {
      const response = await fetch(`http://127.0.0.1:${port}/json/list`, { signal: AbortSignal.timeout(2000) });
      const pages = await response.json();
      return pages.find(page => page.type === 'page' && page.url.includes('app.asar') && page.url.includes('index.html'));
    }, `${label} packaged window startup`);
    socket = new WebSocket(page.webSocketDebuggerUrl);
    await new Promise((resolve, reject) => { socket.addEventListener('open', resolve, { once: true }); socket.addEventListener('error', reject, { once: true }); });
    socket.addEventListener('message', event => {
      const result = JSON.parse(event.data);
      if (!result.id) return;
      const request = pending.get(result.id);
      if (!request) return;
      clearTimeout(request.timer); pending.delete(result.id);
      result.error ? request.reject(new Error(`${request.method}: ${result.error.message}`)) : request.resolve(result.result || {});
    });
    socket.addEventListener('close', () => {
      for (const request of pending.values()) { clearTimeout(request.timer); request.reject(new Error('Packaged window connection closed')); }
      pending.clear();
    });
    await send('Runtime.enable');
    await until(() => evaluate("Boolean(window.doubaoDesktop && document.body.classList.contains('desktop-mode'))"), 'packaged UI bridge');
    const snapshot = await evaluate('window.doubaoDesktop.getState()');
    assert.equal(snapshot.app.version, version);
    assert.equal(path.resolve(snapshot.app.dataPath).toLocaleLowerCase(), path.resolve(data).toLocaleLowerCase());
    assert.equal(snapshot.state.accounts.length, 0);
    assert.equal(await evaluate('typeof require'), 'undefined');
    assert.equal(await evaluate('typeof window.DeskMotion?.createMotion'), 'function');
    assert.ok(await evaluate("[...document.styleSheets].some(sheet => sheet.href?.endsWith('/motion.css'))"));
    assert.equal(snapshot.app.theme, 'cream');
    assert.equal(await evaluate('window.DeskThemes.THEMES.length'), 5);
    await evaluate("location.hash='settings'");
    await until(() => evaluate("!document.getElementById('page-settings').hidden && !document.getElementById('theme-picker').disabled"), 'packaged theme picker');
    const themes = await evaluate('window.DeskThemes.THEMES');
    for (const theme of themes) {
      await evaluate(`document.querySelector('input[name="desk-theme"][value="${theme.id}"]').click()`);
      const rgb = theme.bg.slice(1).match(/../g).map(value => parseInt(value, 16));
      const expectedBackground = `rgb(${rgb.join(', ')})`;
      const readThemePaint = () => evaluate(`({
        theme:document.documentElement.dataset.theme,
        pickerDisabled:document.getElementById('theme-picker').disabled,
        transitioning:document.documentElement.classList.contains('theme-transitioning'),
        background:getComputedStyle(document.body).backgroundColor,
        animations:document.getAnimations().map(animation=>({
          state:animation.playState,
          pending:animation.pending,
          currentTime:animation.currentTime,
          endTime:animation.effect?.getComputedTiming().endTime,
          property:animation.transitionProperty,
          target:animation.effect?.target?.className || animation.effect?.target?.tagName,
        })),
      })`);
      await until(async () => {
        const state = await readThemePaint();
        return state.theme === theme.id && !state.pickerDisabled && !state.transitioning
          && state.background === expectedBackground;
      }, `packaged theme ${theme.id} saved and painted`, 45000, readThemePaint);
      const actual = await evaluate('({background:getComputedStyle(document.body).backgroundColor,scheme:getComputedStyle(document.documentElement).colorScheme,checked:document.querySelector("input[name=desk-theme]:checked").value})');
      assert.equal(actual.background, expectedBackground);
      assert.equal(actual.scheme, theme.scheme);
      assert.equal(actual.checked, theme.id);
    }
    await evaluate("document.querySelector('input[name=desk-theme][value=graphite]').click()");
    await until(() => evaluate("document.documentElement.dataset.theme === 'graphite' && !document.getElementById('theme-picker').disabled"), 'packaged graphite saved');
    const preferences = JSON.parse(await readFile(path.join(data, 'preferences-v1.json'), 'utf8'));
    assert.equal(preferences.theme, 'graphite');
    assert.equal(preferences.downloadsPath, snapshot.app.downloadsPath);
    await reload();
    await until(() => evaluate("document.documentElement.dataset.theme === 'graphite' && document.querySelector('input[name=desk-theme]:checked')?.value === 'graphite' && !document.getElementById('theme-picker').disabled"), 'packaged theme restored');
    await evaluate("location.hash='overview'");
    await until(() => evaluate("!document.getElementById('page-overview').hidden"), 'packaged overview');
    await evaluate("document.querySelector('[data-action=add]').click()");
    await until(() => evaluate("document.getElementById('account-dialog').open"), 'packaged add dialog');
    await evaluate("document.getElementById('form-name').value='打包验收账号'; document.getElementById('form-group').value='工作'; document.getElementById('account-form').requestSubmit()");
    await until(() => evaluate("document.querySelectorAll('.account-card').length === 1 && !document.getElementById('account-dialog').open"), 'packaged account saved');
    const saved = JSON.parse(await readFile(path.join(data, 'accounts-v2.json'), 'utf8'));
    assert.equal(saved.accounts[0].name, '打包验收账号');
    assert.equal(saved.accounts[0].group, '工作');
    await reload();
    await until(() => evaluate("document.querySelector('.account-name')?.textContent === '打包验收账号' && !document.getElementById('theme-picker').disabled"), 'packaged metadata reload');
    assert.equal(await evaluate('document.documentElement.dataset.theme'), 'graphite');
    assert.equal((await evaluate('window.doubaoDesktop.getState()')).app.theme, 'graphite');
    // Electron's page endpoint does not implement every Chrome Page capture
    // operation. Visual QA is recorded separately by the native-window tests.
    // The test itself enables CDP on loopback. Normal application startup does not.
    try { const processes = await send('SystemInfo.getProcessInfo'); browserPid = processes.processInfo.find(process => process.type === 'browser')?.id; } catch {}
    checks.push({ label, version, executable: path.relative(root, executable), binary: executableFingerprint, startup: true, actualUiCreateAndPersist: true, reload: true, isolatedDataDirectory: true, themes: themes.map(theme => theme.id), themeDiskPersistence: true, themeReload: true, downloadsPathPreserved: true });
    console.log(`PASS ${label}: packaged application starts; all five themes render, save and reload; account creation/persistence remain intact.`);
    await evaluate('window.close(); true').catch(() => {});
    await until(() => child.exitCode !== null || child.signalCode !== null, 'packaged process exit', 15000);
  } finally {
    if (socket?.readyState === WebSocket.OPEN) { await evaluate('window.close(); true').catch(() => {}); socket.close(); }
    for (const request of pending.values()) { clearTimeout(request.timer); request.reject(new Error('Closing packaged test')); }
    pending.clear();
    if (child.exitCode === null && child.signalCode === null) {
      const killer = spawn('taskkill.exe', ['/PID', String(browserPid || child.pid), '/T', '/F'], { stdio: 'ignore' });
      await new Promise(resolve => { killer.on('exit', resolve); killer.on('error', resolve); });
    }
    await writeFile(path.join(artifacts, `packaged-${label}.log`), log);
  }
}
try {
  await verify(path.join(root, 'release', 'win-unpacked', 'DoubaoDesk.exe'), 'unpacked');
  await verify(path.join(root, 'release', `DoubaoDesk-${version}-Portable.exe`), 'portable');
  assert.deepEqual(releaseArtifacts(root, version), artifactsSnapshot, 'A package or unpacked app changed during EXE verification.');
  const packageReport = finishReport(root, reportEvidence);
  await writeFile(path.join(artifacts, 'packaged-checks.json'), JSON.stringify({ result: 'passed', evidence: packageReport, artifacts: artifactsSnapshot, checks }, null, 2));
} finally {
  await rm(temporary, { recursive: true, force: true, maxRetries: 10, retryDelay: 250 }).catch(error => console.warn(`Temporary package profile cleanup: ${error.message}`));
}
