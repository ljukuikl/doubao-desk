import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
const require = createRequire(import.meta.url);
const { startReport, finishReport } = require('../build/release-reports.cjs');
import { runBrowserThemeChecks, checkDesktopThemeStorageIsolation } from './theme-browser-smoke.mjs';
import { installInitialMotionProbe, checkInitialMotion, runBrowserMotionChecks, runDesktopMotionChecks } from './motion-browser-smoke.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const artifacts = path.join(root, 'artifacts');
const reportEvidence = startReport(root, 'browser');
const chromePath = [process.env.CHROME_PATH, 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe', 'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe', '/usr/bin/google-chrome', '/usr/bin/chromium', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'].find(candidate => candidate && existsSync(candidate));
if (!chromePath) throw new Error('Chrome not found. Set CHROME_PATH to a Chrome/Chromium executable.');
const profile = await mkdtemp(path.join(tmpdir(), 'doubao-ui-review-'));
await mkdir(artifacts, { recursive: true });
const checks = [];
const errors = [];
const externalRequests = [];
const themeScreenshots = [];
const pending = new Map();
let server;
let chrome;
let socket;
let commandId = 0;
let sessionId;
let motionRecording = null;
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
function passed(name) { checks.push(name); console.log(`PASS ${name}`); }
async function until(action, label, timeout = 12000) {
  const deadline = Date.now() + timeout;
  let last;
  while (Date.now() < deadline) {
    try { const value = await action(); if (value) return value; } catch (error) { last = error; }
    await delay(70);
  }
  throw new Error(`Timeout: ${label}${last ? ` (${last.message})` : ''}`);
}
function send(method, params = {}, targetSession = sessionId) {
  return new Promise((resolve, reject) => {
    const id = ++commandId;
    const timeout = setTimeout(() => { pending.delete(id); reject(new Error(`CDP timeout: ${method}`)); }, 12000);
    pending.set(id, { resolve, reject, timeout });
    socket.send(JSON.stringify({ id, method, params, ...(targetSession ? { sessionId: targetSession } : {}) }));
  });
}
async function evaluate(expression) {
  const result = await send('Runtime.evaluate', { expression: `{\n${expression}\n}`, returnByValue: true, awaitPromise: true, userGesture: true });
  if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
  return result.result.value;
}
async function screenshot(name) {
  await until(() => evaluate("document.getElementById('toast').hidden"), 'transient notification to settle');
  await until(() => evaluate("!document.documentElement.classList.contains('theme-transitioning') && document.getAnimations().every(animation => animation.playState === 'finished')"), 'screenshot animations to settle');
  await evaluate('document.fonts.ready.then(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))');
  const result = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
  await writeFile(path.join(artifacts, name), Buffer.from(result.data, 'base64'));
}
async function captureMotionFrame(name) {
  const result = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
  await writeFile(path.join(artifacts, name), Buffer.from(result.data, 'base64'));
  return name;
}
async function recordMotion(name, action) {
  const frames = [];
  motionRecording = frames;
  await send('Page.startScreencast', { format: 'png', everyNthFrame: 1 });
  let value;
  try { value = await action(); }
  finally {
    await send('Page.stopScreencast');
    motionRecording = null;
  }
  const files = [];
  for (const [index, frame] of frames.entries()) {
    const file = `sidebar-${name}-${String(index).padStart(3, '0')}.png`;
    await writeFile(path.join(artifacts, file), Buffer.from(frame.data, 'base64'));
    files.push({ file, timestamp: frame.metadata.timestamp });
  }
  await writeFile(path.join(artifacts, `sidebar-${name}-trace.json`), JSON.stringify({ ...value, paintedFrames: files }, null, 2));
  assert.ok(files.length >= 2, `${name}: motion recording must contain multiple painted frames`);
  return { value, frames: files };
}
async function selectPage(page) {
  await evaluate(`location.hash = ${JSON.stringify(page)}`);
  await until(() => evaluate(`!document.getElementById('page-${page}').hidden`), `page ${page}`);
}
async function reloadUi(ready, label) {
  const before = (await send('Page.getFrameTree')).frameTree.frame.loaderId;
  await send('Page.reload');
  await until(async () => (await send('Page.getFrameTree')).frameTree.frame.loaderId !== before, `${label}: new document`);
  await until(() => evaluate(`document.readyState === 'complete' && (${ready})`), label);
}
async function assertNoOverflow(width, height) {
  await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
  await delay(120);
  const measurement = await evaluate('({width: innerWidth, documentWidth: document.documentElement.scrollWidth})');
  assert.ok(measurement.documentWidth <= measurement.width + 1, `${width}px layout overflows by ${measurement.documentWidth - measurement.width}px`);
}

try {
  const finder = net.createServer();
  await new Promise(resolve => finder.listen(0, '127.0.0.1', resolve));
  const port = finder.address().port;
  await new Promise(resolve => finder.close(resolve));
  const base = `http://127.0.0.1:${port}`;
  server = spawn(process.execPath, ['preview.mjs'], { cwd: root, env: { ...process.env, PORT: String(port) }, stdio: ['ignore', 'pipe', 'pipe'] });
  let serverOutput = '';
  server.stdout.on('data', chunk => { serverOutput += chunk; });
  server.stderr.on('data', chunk => { serverOutput += chunk; });
  await until(async () => { const response = await fetch(base); return response.ok && (await response.text()).includes('豆包工作台'); }, `preview server: ${serverOutput}`);
  assert.equal((await fetch(`${base}/package.json`)).status, 404);
  assert.equal((await fetch(base, { method: 'POST' })).status, 405);
  assert.ok((await fetch(base)).headers.get('content-security-policy').includes("connect-src 'none'"));
  passed('preview server serves only the UI and disallows external connections');

  chrome = spawn(chromePath, ['--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check', '--no-sandbox', '--remote-debugging-port=0', `--user-data-dir=${profile}`, '--window-size=1440,960', 'about:blank'], { stdio: ['ignore', 'pipe', 'pipe'] });
  let chromeOutput = '';
  chrome.stderr.on('data', chunk => { chromeOutput += chunk.toString(); });
  const debuggerUrl = await until(() => chromeOutput.match(/DevTools listening on (ws:\/\/[^\s]+)/)?.[1], 'Chrome debugging endpoint');
  socket = new WebSocket(debuggerUrl);
  await new Promise((resolve, reject) => { socket.addEventListener('open', resolve, { once: true }); socket.addEventListener('error', reject, { once: true }); });
  socket.addEventListener('message', event => {
    const message = JSON.parse(event.data);
    if (message.id) {
      const request = pending.get(message.id);
      if (!request) return;
      clearTimeout(request.timeout); pending.delete(message.id);
      if (message.error) request.reject(new Error(message.error.message)); else request.resolve(message.result || {});
    } else if (message.method === 'Page.screencastFrame') {
      if (motionRecording) motionRecording.push(message.params);
      send('Page.screencastFrameAck', { sessionId: message.params.sessionId }).catch(() => {});
    } else if (message.method === 'Runtime.exceptionThrown') errors.push(message.params.exceptionDetails.exception?.description || message.params.exceptionDetails.text);
    else if (message.method === 'Log.entryAdded' && message.params.entry.level === 'error') errors.push(message.params.entry.text);
    else if (message.method === 'Network.requestWillBeSent') {
      const url = message.params.request.url;
      if (/^https?:/.test(url) && !url.startsWith(`${base}/`)) externalRequests.push(url);
    }
  });
  const target = await send('Target.createTarget', { url: 'about:blank' }, null);
  const attached = await send('Target.attachToTarget', { targetId: target.targetId, flatten: true }, null);
  sessionId = attached.sessionId;
  for (const domain of ['Page', 'Runtime', 'Network', 'Log']) await send(`${domain}.enable`);
  await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 960, deviceScaleFactor: 1, mobile: false });
  await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'no-preference' }] });
  const initialMotionProbe = await installInitialMotionProbe({ send });
  await send('Page.navigate', { url: base });
  await until(() => evaluate("document.readyState === 'complete' && document.querySelectorAll('.account-card').length === 6"), 'initial UI');
  await checkInitialMotion({ evaluate, send, passed }, initialMotionProbe);
  assert.equal(await evaluate("document.getElementById('stat-total').textContent"), '6');
  assert.equal(await evaluate("document.getElementById('stat-ready').textContent"), '4');
  assert.equal(await evaluate("document.querySelector('[aria-current=page]').dataset.page"), 'overview');
  passed('initial six-account overview renders with demo labels');
  await screenshot('01-overview.png');

  await evaluate("document.querySelector('[data-action=filter][data-group=工作]').click()");
  assert.equal(await evaluate("document.querySelectorAll('.account-card').length"), 3);
  await evaluate("document.querySelector('[data-action=filter][data-group=全部]').click(); const input = document.getElementById('account-search'); input.value = '标题'; input.dispatchEvent(new Event('input', {bubbles:true}));");
  assert.equal(await evaluate("document.querySelectorAll('.account-card').length"), 1);
  assert.equal(await evaluate("document.querySelector('.account-name').textContent"), '内容创作');
  await evaluate("const input = document.getElementById('account-search'); input.value = '不会存在的结果'; input.dispatchEvent(new Event('input', {bubbles:true}));");
  assert.equal(await evaluate("document.querySelectorAll('.no-results').length"), 1);
  await evaluate("document.querySelector('[data-action=clear-filter]').click()");
  passed('group filters, note search, no-result state and clear filter work');

  await evaluate("document.querySelector('[data-action=view-list]').click()");
  assert.ok(await evaluate("document.getElementById('account-grid').classList.contains('list-view')"));
  await screenshot('02-list.png');
  await evaluate("document.querySelector('[data-action=view-grid]').click(); document.querySelector('[data-action=pin][data-id=\"demo-03\"]').click()");
  assert.equal(await evaluate("document.querySelector('[data-action=pin][data-id=\"demo-03\"]').getAttribute('aria-pressed')"), 'true');
  passed('list/card toggle and pinning work');

  await evaluate("document.querySelector('[data-action=add]').click()");
  assert.ok(await evaluate("document.getElementById('account-dialog').open"));
  assert.equal(await evaluate('document.activeElement.id'), 'form-name');
  await evaluate("document.getElementById('form-name').value='审查示例'; document.getElementById('form-group').value='个人'; document.getElementById('form-note').value='<img src=x onerror=\"window.__injected=true\">'; document.getElementById('account-form').requestSubmit()");
  await until(() => evaluate("!document.getElementById('account-dialog').open"), 'created account dialog to close');
  assert.equal(await evaluate("document.querySelectorAll('.account-card').length"), 7);
  assert.equal(await evaluate("document.querySelectorAll('#account-grid img').length"), 0);
  assert.ok(await evaluate("document.getElementById('account-grid').textContent.includes('<img src=x')"));
  assert.ok(!await evaluate('Boolean(window.__injected)'));
  const createdId = await evaluate("[...document.querySelectorAll('.account-card')].find(card => card.querySelector('.account-name').textContent==='审查示例').dataset.accountId");
  await evaluate(`document.querySelector('[data-action=edit][data-id="${createdId}"]').click(); document.getElementById('form-name').value='修改后的示例'; document.getElementById('account-form').requestSubmit()`);
  await until(() => evaluate("!document.getElementById('account-dialog').open"), 'edited account dialog to close');
  assert.ok(await evaluate("document.getElementById('account-grid').textContent.includes('修改后的示例')"));
  passed('add/edit dialogs work, focus is set and account text is escaped');

  await reloadUi("document.querySelectorAll('.account-card').length === 7", 'saved mock account reload');
  assert.ok(await evaluate("document.getElementById('account-grid').textContent.includes('修改后的示例')"));
  passed('mock account changes survive a page reload');

  await evaluate(`document.querySelector('[data-action=delete][data-id="${createdId}"]').click()`);
  assert.ok(await evaluate("document.getElementById('info-dialog').open"));
  await evaluate("document.querySelector('#info-dialog [data-action=close-dialog]').click()");
  await until(() => evaluate("!document.getElementById('info-dialog').open"), 'cancelled deletion dialog to close');
  assert.equal(await evaluate("document.querySelectorAll('.account-card').length"), 7);
  await evaluate(`document.querySelector('[data-action=delete][data-id="${createdId}"]').click(); document.querySelector('[data-action=confirm]').click()`);
  await until(() => evaluate("!document.getElementById('info-dialog').open"), 'confirmed deletion dialog to close');
  assert.equal(await evaluate("document.querySelectorAll('.account-card').length"), 6);
  passed('deletion requires confirmation and cancel preserves the account');

  await evaluate("document.querySelector('[data-action=open][data-id=\"demo-02\"]').click()");
  await until(() => evaluate("!document.getElementById('page-workspace').hidden"), 'workspace');
  assert.ok(await evaluate("document.getElementById('current-account').textContent.includes('工作助手')"));
  await evaluate("document.querySelector('[data-action=select-account][data-id=\"demo-01\"]').click()");
  assert.ok(await evaluate("document.getElementById('current-account').textContent.includes('日常灵感')"));
  await screenshot('03-workspace.png');
  await reloadUi("document.getElementById('current-account')?.textContent.includes('日常灵感') && !document.getElementById('page-workspace').hidden", 'saved selection');
  passed('workspace opens the correct account and remembers mock selection');

  await selectPage('downloads');
  assert.ok(await evaluate("document.getElementById('page-downloads').textContent.includes('不展示虚构的下载记录')"));
  await selectPage('settings');
  await evaluate("document.querySelector('[data-action=density-compact]').click()");
  assert.ok(await evaluate("document.getElementById('account-grid').classList.contains('compact')"));
  await screenshot('04-settings.png');
  themeScreenshots.push(...await runBrowserThemeChecks({ evaluate, send, until, screenshot, selectPage, assertNoOverflow, passed }));
  const motionFailures = await runBrowserMotionChecks({ evaluate, send, until, selectPage, passed });
  await evaluate("document.querySelector('[data-action=reset]').click(); document.querySelector('[data-action=confirm]').click()");
  await until(() => evaluate("!document.getElementById('info-dialog').open"), 'reset confirmation dialog to close');
  assert.equal(await evaluate("document.querySelectorAll('.account-card').length"), 6);
  assert.ok(!await evaluate("document.getElementById('account-grid').classList.contains('compact')"));
  passed('downloads are explicitly unconnected; density and reset work');

  for (const page of ['overview', 'workspace', 'downloads', 'settings']) {
    await selectPage(page);
    for (const [width, height] of [[390, 844], [800, 900], [1024, 900], [1440, 960]]) await assertNoOverflow(width, height);
  }
  passed('all four pages fit 390, 800, 1024 and 1440px widths without horizontal overflow');
  await selectPage('overview');
  await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: false });
  await screenshot('05-mobile.png');
  await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 960, deviceScaleFactor: 1, mobile: false });
  await evaluate("document.querySelector('[data-action=about]').click()");
  assert.ok(await evaluate("document.getElementById('info-dialog').textContent.includes('尚未实现')"));
  await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
  await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
  await until(() => evaluate("!document.getElementById('info-dialog').open"), 'Escape to finish closing the about dialog');
  await send('Input.dispatchKeyEvent', { type: 'keyDown', key: '/', code: 'Slash', windowsVirtualKeyCode: 191 });
  assert.equal(await evaluate('document.activeElement.id'), 'account-search');
  passed('about dialog explains scope; Escape and search keyboard shortcut work');
  await checkDesktopThemeStorageIsolation({ evaluate, send, until, passed });
  const motionEvidence = await runDesktopMotionChecks({ evaluate, send, until, passed, captureFrame: captureMotionFrame, recordMotion });
  await send('Page.navigate', { url: new URL('../index.html', import.meta.url).href });
  await until(() => evaluate("document.readyState === 'complete' && document.querySelectorAll('.account-card').length === 6"), 'direct file preview');
  await evaluate("document.querySelector('[data-action=filter][data-group=工作]').click()");
  assert.equal(await evaluate("document.querySelectorAll('.account-card').length"), 3);
  passed('double-click file preview also loads and supports filtering');
  assert.deepEqual(errors, []);
  assert.deepEqual(externalRequests, []);
  passed('no browser runtime/console errors and no external HTTP requests');
  const browserReport = finishReport(root, reportEvidence);
  await writeFile(path.join(artifacts, 'browser-checks.json'), JSON.stringify({ result: motionFailures.length ? 'failed' : 'passed', evidence: browserReport, checks, errors, externalRequests, motionFailures, sidebarMotion: motionEvidence.sidebarTrace, screenshots: ['01-overview.png', '02-list.png', '03-workspace.png', '04-settings.png', '05-mobile.png', ...themeScreenshots, ...motionEvidence.screenshots] }, null, 2));
  assert.deepEqual(motionFailures, [], 'browser motion regressions (full evidence: artifacts/browser-checks.json)');
  console.log(`\n${checks.length} browser checks passed. Screenshots: artifacts/`);
} finally {
  for (const entry of pending.values()) { clearTimeout(entry.timeout); entry.reject(new Error('Browser test closing')); }
  pending.clear();
  if (socket?.readyState === WebSocket.OPEN) { try { await send('Browser.close', {}, null); } catch {} socket.close(); }
  if (chrome && chrome.exitCode === null) chrome.kill();
  if (server && server.exitCode === null) server.kill();
  await delay(300);
  await rm(profile, { recursive: true, force: true, maxRetries: 8, retryDelay: 200 }).catch(error => console.warn(`Temporary profile cleanup: ${error.message}`));
}
