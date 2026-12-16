'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');
const { EventEmitter } = require('node:events');
const core = require('../desktop/core.cjs');
const { runCleanup } = require('../desktop/lifecycle.cjs');

test('cleanup continues through every step and aggregates all failures', async () => {
  const completed = [];
  await assert.rejects(runCleanup([
    { label: 'save downloads', run: () => { completed.push('downloads'); throw new Error('disk full'); } },
    { label: 'flush cookies', run: async () => { completed.push('cookies'); throw new Error('profile locked'); } },
    { label: 'flush storage', run: () => { completed.push('storage'); } }
  ], 'shutdown cleanup failed'), error => {
    assert.ok(error instanceof AggregateError);
    assert.match(error.message, /save downloads/);
    assert.match(error.message, /flush cookies/);
    assert.equal(error.errors.length, 2);
    return true;
  });
  assert.deepEqual(completed, ['downloads', 'cookies', 'storage']);
});

function loadController(dependencies = {}) {
  const source = fs.readFileSync(path.join(__dirname, '..', 'desktop', 'main.cjs'), 'utf8');
  const start = source.indexOf('class DeskController');
  const end = source.indexOf('\nlet mainWindow;', start);
  assert.ok(start >= 0 && end > start);
  const values = { fs, path, crypto, ...core, HOME_URL: 'https://www.doubao.com/chat/', runCleanup, app: { getVersion: () => '0.0.0-test', getPath: () => process.cwd() }, ...dependencies };
  return new Function(...Object.keys(values), `${source.slice(start, end)}\nreturn DeskController;`)(...Object.values(values));
}

test('download-record write failure during dispose still flushes every account session and remains observable', async () => {
  const DeskController = loadController();
  const calls = [];
  const controller = new DeskController({}, { saveDownloads() { calls.push('downloads'); throw new Error('simulated disk full'); } });
  controller.sessions.set('acc-a', {
    flushStorageData() { calls.push('storage:acc-a'); },
    cookies: { async flushStore() { calls.push('cookies:acc-a'); throw new Error('simulated cookie store failure'); } }
  });
  controller.sessions.set('acc-b', {
    flushStorageData() { calls.push('storage:acc-b'); throw new Error('simulated storage flush failure'); },
    cookies: { async flushStore() { calls.push('cookies:acc-b'); } }
  });

  const first = controller.dispose();
  assert.equal(controller.dispose(), first, 'concurrent close paths await the same disposal work');
  await assert.rejects(first, error => {
    assert.ok(error instanceof AggregateError);
    assert.match(error.message, /保存下载记录/);
    assert.match(error.message, /刷新账号会话/);
    assert.match(error.message, /simulated disk full/);
    assert.match(error.message, /simulated cookie store failure/);
    assert.match(error.message, /simulated storage flush failure/);
    return true;
  });
  assert.deepEqual(calls, ['downloads', 'storage:acc-a', 'cookies:acc-a', 'storage:acc-b', 'cookies:acc-b']);
  assert.equal(controller.closing, true);
});

test('dispose continues closing other views/popups if one cleanup operation throws', async () => {
  const DeskController = loadController();
  const calls = [];
  const controller = new DeskController({
    isDestroyed: () => false,
    contentView: { removeChildView(view) { calls.push(`remove:${view.name}`); if (view.name === 'a') throw new Error('view removal failed'); } }
  }, { saveDownloads() { calls.push('downloads'); } });
  for (const name of ['a', 'b']) {
    controller.entries.set(name, { view: {
      name,
      setVisible() { calls.push(`hide:${name}`); },
      webContents: { isDestroyed: () => false, close() { calls.push(`close:${name}`); } }
    } });
  }
  let childDestroyed = false;
  controller.popups.set('c', new Set([{ isDestroyed: () => false, destroy() { childDestroyed = true; calls.push('destroy:popup'); } }]));

  await assert.rejects(controller.dispose(), /关闭 a 网页/);
  assert.ok(calls.includes('close:a'), 'a view webContents closes even if removing its native view throws');
  assert.ok(calls.includes('close:b'), 'later views are still closed');
  assert.equal(controller.entries.size, 0, 'failed view cleanup still releases its controller entry');
  assert.equal(childDestroyed, true, 'popups are still destroyed');
  assert.ok(calls.includes('downloads'), 'download history is still saved');
});

function navigationFixture() {
  const loads = [];
  class TestView {
    constructor() {
      this.visible = false;
      const contents = this.webContents = new EventEmitter();
      contents.destroyed = false;
      contents.isDestroyed = () => contents.destroyed;
      contents.getURL = () => contents.url || '';
      contents.getTitle = () => 'Loaded page';
      contents.setZoomFactor = value => { contents.zoomFactor = value; };
      contents.getZoomFactor = () => contents.zoomFactor ?? 1;
      contents.close = () => { contents.destroyed = true; };
      contents.loadURL = () => new Promise((resolve, reject) => { loads.push({ resolve, reject, contents }); });
    }
    setBackgroundColor() {}
    setVisible(value) { this.visible = value; }
    setBounds() {}
  }
  const Controller = loadController({ WebContentsView: TestView });
  const account = { id: 'acc-test', name: 'Test account' };
  const controller = new Controller({
    isDestroyed: () => false,
    isMinimized: () => false,
    getContentBounds: () => ({ width: 1000, height: 800 }),
    contentView: { addChildView() {}, removeChildView() {} }
  }, {
    state: { accounts: [account], selectedAccountId: account.id },
    workspace: core.emptyWorkspace(),
    find: () => account,
    getAccountSettings: () => ({ startUrl: '', zoomFactor: 1 }),
  });
  controller.configureRemote = () => {};
  controller.remotePreferences = () => ({});
  controller.publish = () => {};
  controller.showWorkspace({ accountId: account.id, bounds: { x: 10, y: 10, width: 900, height: 700 }, visible: true });
  return { controller, id: account.id, loads };
}

test('a cancelled initial load promise cannot turn a successful refresh into a hidden error page', async () => {
  const { controller, id, loads } = navigationFixture();
  const entry = controller.entries.get(id);
  const contents = entry.view.webContents;
  controller.reloadAccount(id);
  assert.equal(loads.length, 2, 'refresh before initial commit starts a new load');
  contents.emit('did-start-navigation', { isMainFrame: true, isSameDocument: false, url: controller.homeUrl });
  loads[0].reject(Object.assign(new Error('ERR_ABORTED (-3)'), { errno: -3, code: 'ERR_ABORTED' }));
  await Promise.resolve();
  contents.url = controller.homeUrl;
  contents.emit('did-navigate', {}, contents.url, 200);
  contents.emit('dom-ready');
  contents.emit('did-finish-load');
  loads[1].resolve();
  await Promise.resolve();
  assert.equal(controller.runtime[id].phase, 'loaded');
  assert.equal(controller.runtime[id].error, '');
  assert.equal(entry.view.visible, true);
});

test('real network and HTTP failures remain visible as errors and a later navigation can recover', () => {
  const { controller, id } = navigationFixture();
  const entry = controller.entries.get(id);
  const contents = entry.view.webContents;
  contents.emit('did-fail-load', {}, -105, 'ERR_NAME_NOT_RESOLVED', controller.homeUrl, true);
  assert.equal(controller.runtime[id].phase, 'error');
  assert.match(controller.runtime[id].error, /ERR_NAME_NOT_RESOLVED/);
  assert.equal(entry.view.visible, false);
  contents.emit('did-start-navigation', { isMainFrame: true, isSameDocument: false, url: controller.homeUrl });
  contents.url = controller.homeUrl;
  contents.emit('did-navigate', {}, contents.url, 503);
  contents.emit('did-finish-load');
  assert.equal(controller.runtime[id].phase, 'error');
  assert.match(controller.runtime[id].error, /HTTP 503/);
  contents.emit('did-start-navigation', { isMainFrame: true, isSameDocument: false, url: controller.homeUrl });
  contents.emit('did-fail-load', {}, -3, 'ERR_ABORTED', controller.homeUrl, true);
  contents.emit('did-navigate', {}, contents.url, 200);
  contents.emit('did-finish-load');
  assert.equal(controller.runtime[id].phase, 'loaded');
  assert.equal(entry.view.visible, true);
});

test('events and rejected loads from a closed view cannot overwrite a replacement for the same account', async () => {
  const { controller, id, loads } = navigationFixture();
  const old = controller.entries.get(id).view.webContents;
  controller.closeView(id);
  controller.showWorkspace({ accountId: id, bounds: { x: 10, y: 10, width: 900, height: 700 }, visible: true });
  const replacement = controller.entries.get(id);
  replacement.view.webContents.url = controller.homeUrl;
  replacement.view.webContents.emit('did-navigate', {}, controller.homeUrl, 200);
  replacement.view.webContents.emit('did-finish-load');
  const before = { ...controller.runtime[id] };
  old.emit('did-start-navigation', { isMainFrame: true, isSameDocument: false, url: 'https://old.example/' });
  old.emit('did-navigate', {}, 'https://old.example/', 500);
  old.emit('did-fail-load', {}, -2, 'ERR_FAILED', controller.homeUrl, true);
  old.emit('render-process-gone', {}, { reason: 'clean-exit' });
  old.emit('page-title-updated', {}, 'Old title');
  old.emit('did-navigate-in-page', {}, 'https://old.example/', true);
  loads[0].reject(new Error('old view destroyed'));
  await Promise.resolve();
  assert.deepEqual(controller.runtime[id], before);
  assert.equal(replacement.view.visible, true);
});

function downloadFixture(t) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'doubao-download-rollback-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const errors = [];
  const Controller = loadController({ console: { error: (...args) => errors.push(args.join(' ')) } });
  const store = new core.DesktopStore(path.join(directory, 'profile'), path.join(directory, 'downloads'));
  const account = store.create({ name: 'Download account' });
  const controller = new Controller({}, store);
  let publishes = 0;
  controller.publish = () => { publishes++; };
  t.after(() => clearTimeout(controller.downloadTimer));
  function item() {
    const value = new EventEmitter();
    value.getFilename = () => 'probe.txt';
    value.getTotalBytes = () => 128;
    value.getReceivedBytes = () => 128;
    value.getState = () => value.state || 'progressing';
    value.canResume = () => value.resumable === true;
    value.resume = () => { value.resumed = true; };
    value.cancel = () => { value.state = 'cancelled'; value.emit('done', {}, 'cancelled'); };
    value.setSavePath = target => { value.target = target; };
    return value;
  }
  controller.sendShortcut = payload => { controller.lastShortcut = payload; };
  return { directory, store, account, controller, errors, item, publishes: () => publishes };
}

test('failed download-history save restores all 1000 previous records, releases the filename and allows retry', t => {
  const f = downloadFixture(t);
  f.store.downloads = Array.from({ length: 1000 }, (_, index) => ({ id: 'history-' + index, state: 'completed' }));
  const history = f.store.downloads;
  f.store.saveDownloads();
  const file = f.store.downloadsFile;
  const originalBytes = fs.readFileSync(file, 'utf8');
  f.store.downloadsFile = path.join(f.directory, 'blocked-history');
  fs.mkdirSync(f.store.downloadsFile);
  let prevented = false;
  const failed = f.item();
  f.controller.onDownload(f.account.id, { preventDefault() { prevented = true; } }, failed);
  assert.equal(prevented, true);
  assert.equal(f.store.downloads, history);
  assert.equal(f.store.downloads.length, 1000);
  assert.equal(f.controller.reservedDownloads.size, 0);
  assert.equal(failed.listenerCount('done'), 0);
  assert.equal(f.publishes(), 0);
  assert.equal(fs.readFileSync(file, 'utf8'), originalBytes);
  assert.equal(f.errors.length, 1);
  f.store.downloadsFile = file;
  const retry = f.item();
  f.controller.onDownload(f.account.id, { preventDefault() { assert.fail('retry was cancelled'); } }, retry);
  assert.equal(path.basename(retry.target), 'probe.txt', 'failure must not reserve a phantom duplicate');
  assert.equal(f.store.downloads.length, 1000);
  assert.equal(f.store.downloads[0].filename, 'probe.txt');
  assert.equal(f.store.downloads[1], history[0]);
  retry.emit('updated', {}, 'progressing');
  retry.emit('done', {}, 'completed');
  assert.equal(f.controller.reservedDownloads.size, 0);
  const records = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.equal(records.length, 1000);
  assert.equal(records[0].state, 'completed');
  assert.equal(records[0].receivedBytes, 128);
});

test('interrupted downloads expose resume only when Chromium can resume, and resume/cancel update persisted state', async t => {
  const f = downloadFixture(t);
  const resumable = f.item();
  f.controller.onDownload(f.account.id, { preventDefault() { assert.fail('download was cancelled'); } }, resumable);
  const record = f.store.downloads[0];
  resumable.resumable = true;
  resumable.state = 'interrupted';
  resumable.emit('updated', {}, 'interrupted');
  assert.equal(f.controller.snapshot().downloads[0].canResume, true);
  assert.match(f.controller.snapshot().downloads[0].error, /可续传/);
  f.controller.resumeDownload(record.id);
  assert.equal(resumable.resumed, true);
  resumable.state = 'progressing';
  f.controller.cancelDownload(record.id);
  assert.equal(record.state, 'cancelled');
  assert.match(record.error, /取消/);
  resumable.emit('done', {}, 'cancelled');
  assert.equal(JSON.parse(fs.readFileSync(f.store.downloadsFile, 'utf8'))[0].state, 'cancelled');
  assert.throws(() => f.controller.cancelDownload(record.id), /已结束或不存在/);
  await assert.rejects(() => f.controller.resumeDownload(record.id), /无法续传/);
  const plain = f.item();
  f.controller.onDownload(f.account.id, { preventDefault() { assert.fail('second download was cancelled'); } }, plain);
  plain.state = 'interrupted';
  plain.emit('updated', {}, 'interrupted');
  assert.equal(f.controller.snapshot().downloads[0].canResume, false);
  await assert.rejects(() => f.controller.resumeDownload(f.store.downloads[0].id), /未提供续传所需/);
});

test('retry returns the owning account and re-creates an explicitly removed account space', t => {
  const f = downloadFixture(t);
  const value = f.item();
  f.controller.onDownload(f.account.id, { preventDefault() { assert.fail('download was cancelled'); } }, value);
  const record = f.store.downloads[0];
  value.state = 'interrupted';
  value.emit('updated', {}, 'interrupted');
  value.emit('done', {}, 'interrupted');
  const retry = f.controller.retryDownload(record.id);
  assert.equal(retry.accountId, f.account.id);
  assert.equal(retry.accountName, f.account.name);
  assert.equal(retry.createdAccount, false);
  record.state = 'completed';
  fs.mkdirSync(path.dirname(record.path), { recursive: true });
  fs.writeFileSync(record.path, 'present');
  assert.throws(() => f.controller.retryDownload(record.id), /只有已取消、中断或文件缺失/);
  fs.rmSync(record.path, { force: true });
  record.state = 'interrupted';
  f.store.remove(f.account.id);
  const recreated = f.controller.retryDownload(record.id);
  assert.equal(recreated.createdAccount, true);
  assert.ok(recreated.accountId.startsWith('acc-'));
  assert.equal(f.store.find(recreated.accountId).name, f.account.name);
  assert.equal(JSON.parse(fs.readFileSync(f.store.downloadsFile, 'utf8'))[0].accountId, recreated.accountId);
});

test('a rejected save path releases its reservation without changing download history', t => {
  const f = downloadFixture(t);
  const history = f.store.downloads;
  const failed = f.item();
  failed.setSavePath = () => { throw new Error('cannot set save path'); };
  let prevented = false;
  f.controller.onDownload(f.account.id, { preventDefault() { prevented = true; } }, failed);
  assert.equal(prevented, true);
  assert.equal(f.store.downloads, history);
  assert.equal(f.controller.reservedDownloads.size, 0);
  assert.equal(failed.listenerCount('updated'), 0);
  assert.equal(f.errors.length, 1);
});
