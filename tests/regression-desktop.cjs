'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const { BrowserWindow } = require('electron');
const { DesktopStore } = require('../desktop/core.cjs');

exports.run = async function ({ controller, store, ui, until, workspaceBounds, accountIds, passed }) {
  assert.equal(process.env.DOUBAO_DESK_SELF_TEST, '1');
  const [first, second] = accountIds;
  await workspaceBounds(first);
  // The dropdown and rail share selection scheduling. Repeated rail clicks must
  // not be discarded by the generic action lock while another choice is pending.
  const rapid = await ui(`
    const selector = document.getElementById('workspace-account-select');
    selector.value = ${JSON.stringify(second)};
    selector.dispatchEvent(new Event('change', { bubbles: true }));
    for (const id of ${JSON.stringify([first, second, first])}) {
      document.querySelector('#workspace-accounts [data-id="' + id + '"]').click();
    }
    return selector.getAttribute('aria-busy');
  `);
  assert.equal(rapid, 'true', 'all rapid choices enter the shared asynchronous selection path');
  await until(() => ui("return !document.getElementById('workspace-account-select').hasAttribute('aria-busy')"), 'latest rapid account selection completes');
  assert.equal(store.state.selectedAccountId, first);
  assert.equal(await ui("return document.getElementById('workspace-account-select').value"), first);
  await workspaceBounds(first);
  assert.equal(controller.entries.get(second).view.getVisible(), false);
  passed('rapid dropdown/rail choices keep the last requested account and show its actual native page');

  const accountsFile = store.accountsFile;
  const beforeFailure = fs.readFileSync(accountsFile, 'utf8');
  const blocked = fs.mkdtempSync(path.join(store.directory, 'selection-write-blocked-'));
  try {
    store.accountsFile = blocked;
    const pending = await ui(`
      const selector = document.getElementById('workspace-account-select');
      selector.value = ${JSON.stringify(second)};
      selector.dispatchEvent(new Event('change', { bubbles: true }));
      return selector.getAttribute('aria-busy');
    `);
    assert.equal(pending, 'true');
    await until(() => ui(`return !document.getElementById('workspace-account-select').hasAttribute('aria-busy')
      && document.getElementById('toast').textContent.includes(${JSON.stringify(path.basename(blocked))})`), 'failed account save rolls back and reports its specific error');
    assert.equal(store.state.selectedAccountId, first);
    assert.equal(await ui("return document.getElementById('workspace-account-select').value"), first);
    assert.equal(fs.readFileSync(accountsFile, 'utf8'), beforeFailure);
    try { await workspaceBounds(first); }
    catch (error) {
      const renderer = await ui("return {page:document.body.dataset.page,hidden:document.hidden,transitioning:document.body.classList.contains('workspace-shell-transitioning'),dialog:!!document.querySelector('dialog[open]'),switching:document.getElementById('workspace-account-select').hasAttribute('aria-busy'),selected:document.getElementById('workspace-account-select').value,toast:document.getElementById('toast').textContent};");
      assert.fail(`${error.message}; renderer=${JSON.stringify(renderer)}; controller=${JSON.stringify({ selected: store.state.selectedAccountId, activeId: controller.activeId, request: controller.request, viewVisible: controller.entries.get(first)?.view.getVisible(), runtime: controller.runtime[first] })}`);
    }
    assert.equal(controller.entries.get(second).view.getVisible(), false);
  } finally {
    store.accountsFile = accountsFile;
    fs.rmSync(blocked, { recursive: true, force: true });
  }
  passed('failed account-selection saves restore the real dropdown selection, native page and persisted state');
  for (const id of [second, first]) {
    await ui(`
      const selector = document.getElementById('workspace-account-select');
      selector.value = ${JSON.stringify(id)};
      selector.dispatchEvent(new Event('change', { bubbles: true }));
    `);
    await until(async () => store.state.selectedAccountId === id
      && await ui("return !document.getElementById('workspace-account-select').hasAttribute('aria-busy')"), 'account selection recovers after a rejected save');
    await workspaceBounds(id);
  }
  passed('account switching remains usable after a save failure and a successful retry');

  // Hold the first HTTP response until refresh has sent a replacement request.
  // This exercises real Electron navigation promises and events, not fake errors.
  const responses = new Set();
  let requests = 0;
  const server = http.createServer((_request, response) => {
    responses.add(response);
    response.once('close', () => responses.delete(response));
    requests++;
    if (requests === 1) return;
    response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    response.end('<!doctype html><html><head><title>Refresh regression loaded</title></head><body>Replacement navigation succeeded.</body></html>');
  });
  let probeWindow;
  let probe;
  try {
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const directory = path.join(store.directory, 'refresh-regression');
    const probeStore = new DesktopStore(directory, path.join(directory, 'downloads'));
    const account = probeStore.create({ name: 'Refresh regression' });
    probeWindow = new BrowserWindow({ show: false, width: 900, height: 700, webPreferences: { sandbox: true, nodeIntegration: false, contextIsolation: true } });
    probe = new controller.constructor(probeWindow, probeStore, { allowLocal: true, homeUrl: 'http://127.0.0.1:' + server.address().port + '/' });
    probe.showWorkspace({ accountId: account.id, bounds: { x: 10, y: 10, width: 850, height: 650 }, visible: true });
    await until(() => requests === 1, 'initial native navigation is waiting for its HTTP response');
    assert.equal(probe.runtime[account.id].phase, 'loading');
    probe.reloadAccount(account.id);
    await until(() => requests >= 2 && probe.runtime[account.id]?.phase === 'loaded', 'refresh loads after aborting the first request');
    const entry = probe.entries.get(account.id);
    await until(() => !entry.view.webContents.isLoadingMainFrame(), 'replacement navigation finishes');
    assert.equal(probe.runtime[account.id].httpStatus, 200);
    assert.equal(probe.runtime[account.id].error, '');
    assert.equal(entry.view.webContents.getTitle(), 'Refresh regression loaded');
    assert.equal(entry.view.getVisible(), true);
    assert.match(await entry.view.webContents.executeJavaScript('document.body.innerText'), /Replacement navigation succeeded/);
    passed('refresh during a pending native load ignores the old cancellation and keeps the successful HTTP 200 page visible');
  } finally {
    if (probe) await probe.dispose();
    if (probeWindow && !probeWindow.isDestroyed()) probeWindow.destroy();
    for (const response of responses) response.destroy();
    if (server.listening) {
      const closed = new Promise(resolve => server.close(resolve));
      server.closeAllConnections();
      await closed;
    }
  }
};
