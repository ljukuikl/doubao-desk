'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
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

function loadController() {
  const source = fs.readFileSync(path.join(__dirname, '..', 'desktop', 'main.cjs'), 'utf8');
  const start = source.indexOf('class DeskController');
  const end = source.indexOf('\nlet mainWindow;', start);
  assert.ok(start >= 0 && end > start);
  return new Function('HOME_URL', 'runCleanup', `${source.slice(start, end)}\nreturn DeskController;`)(
    'https://www.doubao.com/chat/', runCleanup
  );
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
