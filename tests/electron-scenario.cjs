'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { partitionFor } = require('../desktop/core.cjs');
const motion = require('./motion-desktop.cjs');
const THEME_IDS = ['cream', 'graphite', 'blue', 'sage', 'violet'];
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
function readThemeUI() {
  const picker = document.getElementById('theme-picker');
  const status = document.getElementById('theme-save-status');
  const themes = window.DeskThemes?.THEMES || [];
  const id = document.documentElement.dataset.theme;
  const theme = themes.find(value => value.id === id);
  const color = document.createElement('span');
  color.style.backgroundColor = theme?.bg || '';
  return {
    id, background: getComputedStyle(document.body).backgroundColor,
    transitioning: document.documentElement.classList.contains('theme-transitioning'),
    expectedBackground: color.style.backgroundColor,
    scheme: getComputedStyle(document.documentElement).colorScheme,
    expectedScheme: theme?.scheme, name: theme?.name,
    label: document.getElementById('current-theme-label')?.textContent.trim(),
    themes: themes.map(value => ({ id: value.id, name: value.name, scheme: value.scheme, bg: value.bg })),
    pickerTag: picker?.tagName, disabled: picker?.disabled,
    inputs: [...(picker?.querySelectorAll('input[name="desk-theme"]') || [])].map(input => ({ value: input.value, type: input.type, checked: input.checked, disabled: input.matches(':disabled') })),
    statusRole: status?.getAttribute('role'), statusState: status?.dataset.state,
    statusText: status?.textContent.trim(),
  };
}
function readRemoteAppearance() {
  return {
    html: document.documentElement.outerHTML,
    background: getComputedStyle(document.body).backgroundColor,
    color: getComputedStyle(document.body).color,
    scheme: getComputedStyle(document.documentElement).colorScheme,
    prefersDark: matchMedia('(prefers-color-scheme: dark)').matches,
    themeAPI: typeof window.DeskThemes,
    bridge: typeof window.doubaoDesktop,
  };
}
async function until(action, label, timeout = 15000) {
  const deadline = Date.now() + timeout;
  let last;
  while (Date.now() < deadline) {
    try { const value = await action(); if (value) return value; } catch (error) { last = error; }
    await delay(80);
  }
  throw new Error(`Timeout: ${label}${last ? ` (${last.message})` : ''}`);
}
exports.run = async function ({ app, window, controller, store, HOME_URL }) {
  const phase = process.env.DOUBAO_DESK_TEST_PHASE || 'seed';
  const artifacts = path.resolve(process.env.DOUBAO_DESK_TEST_ARTIFACTS);
  const manifest = path.join(store.directory, 'test-manifest.json');
  const checks = [];
  const errors = [];
  // Headless/automated Windows desktops can occlude the test window. Keep RAF
  // active so visibilitychange does not intentionally hide the native workspace.
  window.webContents.setBackgroundThrottling(false);
  window.setMinimizable(false);
  const ui = async source => {
    if (window.isMinimized()) window.restore();
    else if (!window.isVisible()) window.show();
    let timer;
    try {
      return await Promise.race([
        window.webContents.executeJavaScript(`(async () => { ${source}\n})()`, true),
        new Promise((_resolve, reject) => { timer = setTimeout(() => reject(new Error(`Renderer check exceeded 15 seconds: ${source.slice(0, 180)}`)), 15000); })
      ]);
    } finally { clearTimeout(timer); }
  };
  window.show();
  window.focus();
  window.webContents.on('console-message', details => { if (details.level === 'error') errors.push(details.message); });
  const passed = name => { checks.push(name); console.log(`PASS ${phase}: ${name}`); };
  const themeUI = () => ui(`return (${readThemeUI.toString()})();`);
  const assertTheme = async (id, statusState) => {
    await motion.waitForMotion(ui, until);
    return until(async () => {
      const result = await themeUI();
      assert.equal(result.pickerTag, 'FIELDSET');
      assert.deepEqual(result.themes.map(theme => theme.id).sort(), [...THEME_IDS].sort());
      assert.equal(new Set(result.themes.map(theme => theme.name)).size, 5);
      assert.deepEqual(result.inputs.map(input => input.value).sort(), [...THEME_IDS].sort());
      assert.ok(result.inputs.every(input => input.type === 'radio' && !input.disabled));
      assert.deepEqual(result.inputs.filter(input => input.checked).map(input => input.value), [id]);
      assert.equal(result.disabled, false);
      assert.equal(result.id, id);
      assert.equal(result.transitioning, false, 'Theme save/dataset readiness is not final color-transition completion');
      assert.ok(result.expectedBackground, `${id}: missing theme background metadata`);
      assert.equal(result.background, result.expectedBackground, `${id}: shell background did not change`);
      assert.equal(result.scheme, result.expectedScheme);
      assert.ok(result.name?.trim(), `${id}: missing theme name`);
      assert.equal(result.label, result.name);
      assert.equal(result.statusRole, 'status');
      if (statusState) {
        assert.equal(result.statusState, statusState);
        assert.ok(result.statusText.includes(result.name), 'Theme feedback must identify the retained/current theme');
        assert.match(result.statusText, statusState === 'error' ? /失败|错误|无法|未保存/ : /已切换|已保存|成功/);
      }
      assert.equal(store.theme, id);
      assert.equal(controller.snapshot().app.theme, id);
      assert.equal((await ui('return window.doubaoDesktop.getState()')).app.theme, id);
      return result;
    }, `theme ${id}${statusState ? ` (${statusState})` : ''}`);
  };
  const beginThemeChange = async id => {
    const pending = await ui(`
      const picker = document.getElementById('theme-picker');
      const input = picker?.querySelector('input[name="desk-theme"][value="${id}"]');
      if (!input || input.checked || picker.disabled || input.matches(':disabled') || !input.getClientRects().length) throw new Error('Theme is not an available UI transition: ${id}');
      input.checked = true;
      input.dispatchEvent(new Event('change', {bubbles:true}));
      // No await here: inspect the same event turn before the IPC can settle.
      return { disabled: picker.disabled, allDisabled: [...picker.querySelectorAll('input[name="desk-theme"]')].every(radio => radio.matches(':disabled')) };
    `);
    assert.deepEqual(pending, { disabled: true, allDisabled: true }, 'Theme picker must be disabled synchronously while saving');
  };
  const assertPreferences = (theme, downloadsPath) => {
    assert.equal(path.basename(store.preferencesFile), 'preferences-v1.json');
    const preferences = JSON.parse(fs.readFileSync(store.preferencesFile, 'utf8'));
    assert.equal(preferences.theme, theme);
    assert.equal(preferences.downloadsPath, downloadsPath);
    assert.equal(store.downloadsPath, downloadsPath);
  };
  const workspaceBounds = async id => {
    // Automated desktop sessions can minimize/occlude the test window between
    // awaited steps. Restore it before asserting native-view visibility.
    if (window.isMinimized()) window.restore();
    else if (!window.isVisible()) window.show();
    await motion.waitForMotion(ui, until);
    return until(async () => {
      const canvas = await ui("const rect = document.querySelector('.web-canvas').getBoundingClientRect(); return {x:rect.x,y:rect.y,width:rect.width,height:rect.height,right:rect.right,bottom:rect.bottom,viewportWidth:innerWidth,viewportHeight:innerHeight};");
      const entry = controller.entries.get(id);
      if (!entry?.view.getVisible()) {
        const renderer = await ui("return {hidden:document.hidden,visibility:document.visibilityState,page:document.body.dataset.page,transition:document.body.classList.contains('workspace-shell-transitioning'),dialog:!!document.querySelector('dialog[open]')};");
        assert.fail(`Native workspace must be visible; renderer=${JSON.stringify(renderer)}; minimized=${window.isMinimized()}; windowVisible=${window.isVisible()}; request=${JSON.stringify(controller.request)}; runtime=${JSON.stringify(controller.runtime[id])}`);
      }
      assert.equal(controller.activeId, id);
      assert.ok(canvas.width > 8 && canvas.height > 8 && canvas.x >= 0 && canvas.y >= 0 && canvas.right <= canvas.viewportWidth + 1 && canvas.bottom <= canvas.viewportHeight + 1);
      const bounds = entry.view.getBounds();
      for (const key of ['x', 'y', 'width', 'height']) assert.ok(Math.abs(bounds[key] - canvas[key]) <= 1, `Native ${key} differs from shell canvas`);
      return bounds;
    }, `native workspace bounds ${id}`);
  };
  const open = async id => {
    await ui(`await window.doubaoDesktop.selectAccount(${JSON.stringify(id)}); location.hash = 'workspace';`);
    await until(() => controller.entries.get(id) && controller.runtime[id]?.phase === 'loaded', `loaded account ${id}`);
    return controller.entries.get(id).view.webContents;
  };
  await until(() => ui("return Boolean(window.doubaoDesktop && document.getElementById('nav-count'))"), 'desktop bridge');
  await motion.waitForMotion(ui, until);
  assert.equal(await ui('return typeof require'), 'undefined');
  assert.equal(window.webContents.getLastWebPreferences().sandbox, true);
  passed('local UI is sandboxed and uses the narrow preload bridge');

  if (phase === 'seed') {
    assert.equal(store.state.accounts.length, 0);
    assert.equal(await ui("return document.getElementById('nav-count').textContent"), '0');
    assert.equal(await ui("return Boolean(document.querySelector('#desktop-start-guide'))"), true, 'new profiles get the first-use walkthrough');
    await ui("document.querySelector('[data-action=dismiss-start-guide]').click()");
    assert.equal(await ui("return !document.getElementById('desktop-start-guide') && localStorage.getItem('doubao-desktop-guide-dismissed-v1') === '1'"), true, 'first-use walkthrough can be dismissed');
    await assertTheme('cream');
    passed('a fresh desktop profile defaults to cream with five named theme radios');
    passed('first desktop launch is empty, not six prototype accounts');
    const first = await ui("return (await window.doubaoDesktop.createAccount({name:'隔离测试 A',group:'工作',note:'测试资料',color:'blue'})).state.accounts.at(-1)");
    const second = await ui("return (await window.doubaoDesktop.createAccount({name:'隔离测试 B',group:'个人',note:'测试资料',color:'sage'})).state.accounts.at(-1)");
    assert.notEqual(partitionFor(first.id), partitionFor(second.id));
    assert.notEqual(controller.getSession(first.id), controller.getSession(second.id));
    passed('two real profile records receive distinct persistent sessions');
    const initialDownloadsPath = path.join(store.directory, 'test-downloads-initial');
    const downloadsPath = path.join(store.directory, 'test-downloads');
    store.setDownloadDirectory(initialDownloadsPath);
    assertPreferences('cream', initialDownloadsPath);
    const a = await open(first.id);
    assert.equal(await a.executeJavaScript('typeof require'), 'undefined');
    assert.equal(await a.executeJavaScript('typeof window.doubaoDesktop'), 'undefined');
    assert.equal(a.getLastWebPreferences().sandbox, true);
    await a.executeJavaScript("document.cookie='isolation_probe=alpha; max-age=86400; path=/'; localStorage.setItem('isolation_probe','alpha')");
    let b = await open(second.id);
    assert.equal(await b.executeJavaScript("localStorage.getItem('isolation_probe')"), null);
    assert.ok(!(await b.executeJavaScript('document.cookie')).includes('alpha'));
    await b.executeJavaScript("document.cookie='isolation_probe=beta; max-age=86400; path=/'; localStorage.setItem('isolation_probe','beta')");
    await open(first.id);
    assert.equal(await a.executeJavaScript("localStorage.getItem('isolation_probe')"), 'alpha');
    assert.ok((await a.executeJavaScript('document.cookie')).includes('isolation_probe=alpha'));
    passed('same-origin cookies and localStorage are isolated while switching');
    passed('remote content has neither Node.js nor the management bridge');
    const originalTitle = controller.runtime[first.id].title;
    const railMarker = 'render-keep';
    await ui(`document.querySelector('#workspace-accounts .rail-account')?.setAttribute('data-render-probe', ${JSON.stringify(railMarker)});`);
    controller.status(first.id, { title: `${originalTitle} · 标题更新探针` });
    await delay(80);
    assert.equal(await ui("return document.querySelector('#workspace-accounts .rail-account')?.dataset.renderProbe || ''"), railMarker,
      'A title-only update must not replace the account-rail DOM');
    controller.status(first.id, { title: originalTitle });
    await delay(80);
    passed('title-only web navigation updates do not rebuild the workspace account rail');
    const oldPartition = partitionFor(first.id);
    await ui(`await window.doubaoDesktop.updateAccount({id:${JSON.stringify(first.id)},name:'改名后的 A'});`);
    assert.equal(partitionFor(first.id), oldPartition);
    assert.equal(await a.executeJavaScript("localStorage.getItem('isolation_probe')"), 'alpha');
    passed('renaming keeps the same account ID and login-space partition');

    await require('./regression-desktop.cjs').run({ window, controller, store, ui, until, workspaceBounds, accountIds: [first.id, second.id], passed });
    await motion.run({ app, window, controller, store, ui, until, workspaceBounds, accountIds: [first.id, second.id], passed });

    const boundsBeforeThemes = await workspaceBounds(first.id);
    const accountsBeforeThemes = fs.readFileSync(store.accountsFile, 'utf8');
    const stateBeforeThemes = JSON.stringify(store.state);
    assert.deepEqual(Object.keys(store.state).sort(), ['accounts', 'density', 'selectedAccountId', 'sortOrder', 'version']);
    for (const account of store.state.accounts) assert.deepEqual(Object.keys(account).sort(), ['color', 'group', 'id', 'name', 'note', 'pinned']);
    const remoteInjections = [];
    const remoteRestorers = [];
    const remoteProbes = [];
    try {
      for (const contents of [a, b]) {
        const read = contents.executeJavaScript.bind(contents);
        const source = `(${readRemoteAppearance.toString()})()`;
        const before = await read(source);
        assert.equal(before.themeAPI, 'undefined');
        assert.equal(before.bridge, 'undefined');
        remoteProbes.push({ read, source, before, id: contents.id });
        for (const method of ['executeJavaScript', 'executeJavaScriptInIsolatedWorld', 'insertCSS']) {
          const original = contents[method];
          const descriptor = Object.getOwnPropertyDescriptor(contents, method);
          contents[method] = function (...args) {
            remoteInjections.push({ webContentsId: contents.id, method });
            return original.apply(this, args);
          };
          remoteRestorers.push(() => { if (descriptor) Object.defineProperty(contents, method, descriptor); else delete contents[method]; });
        }
      }
      const assertRemoteUntouched = async () => {
        assert.deepEqual(remoteInjections, [], 'Shell theme changes must not inject scripts/CSS into remote webContents');
        for (const probe of remoteProbes) assert.deepEqual(await probe.read(probe.source), probe.before, `Theme changed remote document/style/preferences in webContents ${probe.id}`);
      };
      await ui("location.hash='settings'");
      await until(() => ui("return document.body.dataset.page === 'settings' && !document.getElementById('page-settings').hidden"), 'theme settings visible');
      const backgrounds = new Set();
      // Start away from the default so all five radios perform a real save.
      for (const id of ['graphite', 'blue', 'sage', 'violet', 'cream']) {
        await beginThemeChange(id);
        const result = await assertTheme(id, 'success');
        backgrounds.add(result.background);
        assertPreferences(id, initialDownloadsPath);
        await assertRemoteUntouched();
      }
      assert.equal(backgrounds.size, 5, 'All five shell themes must have distinct backgrounds');
      passed('all five themes switch through the real settings radios, disable while saving, update background/selection/status and persist beside downloadsPath');

      const preferencesFile = store.preferencesFile;
      const preferencesBeforeFailure = fs.readFileSync(preferencesFile, 'utf8');
      for (const invalid of ['not-a-theme', 'GRAPHITE', '', null, {}, ['graphite']]) {
        await assert.rejects(() => ui(`return window.doubaoDesktop.setTheme(${JSON.stringify(invalid)})`));
        await assertTheme('cream', 'success');
        assert.equal(fs.readFileSync(preferencesFile, 'utf8'), preferencesBeforeFailure);
        assert.equal(JSON.stringify(store.state), stateBeforeThemes);
        assert.equal(store.downloadsPath, initialDownloadsPath);
      }
      passed('invalid theme bridge IDs reject without changing in-memory state or persisted preferences');

      const blockedPreferences = fs.mkdtempSync(path.join(store.directory, 'theme-preferences-blocked-'));
      try {
        store.preferencesFile = blockedPreferences;
        await beginThemeChange('blue');
        await assertTheme('cream', 'error');
        assert.equal(fs.readFileSync(preferencesFile, 'utf8'), preferencesBeforeFailure, 'Failed save changed the real preferences file');
        assert.equal(store.downloadsPath, initialDownloadsPath);
        assert.equal(JSON.stringify(store.state), stateBeforeThemes);
      } finally {
        store.preferencesFile = preferencesFile;
        fs.rmSync(blockedPreferences, { recursive: true, force: true });
      }
      await beginThemeChange('graphite');
      await assertTheme('graphite', 'success');
      assertPreferences('graphite', initialDownloadsPath);
      const snapshot = await ui("return window.doubaoDesktop.setTheme('graphite')");
      assert.equal(snapshot.app.theme, 'graphite', 'setTheme must return the persisted theme in snapshot.app');
      assert.equal(snapshot.app.downloadsPath, initialDownloadsPath);
      store.setDownloadDirectory(downloadsPath);
      assertPreferences('graphite', downloadsPath);
      assert.equal(fs.readFileSync(store.accountsFile, 'utf8'), accountsBeforeThemes, 'Theme preferences changed the account file/schema');
      assert.equal(JSON.stringify(store.state), stateBeforeThemes);
      await assertRemoteUntouched();
      passed('failed theme saves show an error, roll back UI/store/disk, re-enable the picker and permit a successful retry');
      passed('theme and download-directory writes preserve each other without changing account schema or injecting into either remote view');
    } finally {
      for (const restore of remoteRestorers.reverse()) restore();
    }
    await ui("location.hash='workspace'");
    const graphiteBounds = await workspaceBounds(first.id);
    for (const key of ['x', 'y', 'width', 'height']) assert.ok(Math.abs(graphiteBounds[key] - boundsBeforeThemes[key]) <= 1, `Graphite changed native workspace ${key}`);

    await ui("document.querySelector('#page-workspace [data-action=add]').click()");
    await until(() => ui("return document.getElementById('account-dialog').open"), 'account dialog open');
    assert.equal(controller.entries.get(first.id).view.getVisible(), false);
    await ui("document.querySelector('#account-dialog [data-action=close-dialog]').click()");
    await until(() => ui("return !document.getElementById('account-dialog').open"), 'account dialog actually closed after exit animation');
    await until(() => controller.entries.get(first.id).view.getVisible(), 'native page restored after dialog');
    await workspaceBounds(first.id);
    assert.equal(store.theme, 'graphite');
    await ui("location.hash='settings'");
    await until(() => !controller.entries.get(first.id).view.getVisible(), 'native page hidden outside workspace');
    await ui("location.hash='workspace'");
    await until(() => controller.entries.get(first.id).view.getVisible(), 'native page restored on workspace');
    passed('graphite preserves native workspace bounds and hides/restores the native page for dialogs/navigation');

    // Exercise v0.3.0 split view, swap, zoom, hibernate/wake, and keep-alive limit.
    await ui("document.getElementById('split-toggle-button').click()");
    await until(async () => {
      const firstEntry = controller.entries.get(first.id);
      const secondEntry = controller.entries.get(second.id);
      if (!firstEntry?.view.getVisible() || !secondEntry?.view.getVisible()) return false;
      const left = firstEntry.view.getBounds();
      const right = secondEntry.view.getBounds();
      return left.width > 100 && right.width > 100 && left.x + left.width <= right.x + 2;
    }, 'both split panes mount side-by-side non-overlapping native views');
    await ui("document.getElementById('split-swap-button').click()");
    await until(() => store.state.selectedAccountId === second.id && store.workspace.secondaryAccountId === first.id, 'swap split panes');
    await ui("document.getElementById('split-swap-button').click()");
    await until(() => store.state.selectedAccountId === first.id && store.workspace.secondaryAccountId === second.id, 'swap split panes back');
    await ui("document.querySelector('[data-action=\"zoom-in\"][data-pane=\"primary\"]').click()");
    await until(() => Math.abs(store.getAccountSettings(first.id).zoomFactor - 1.1) < 0.01 && Math.abs(controller.entries.get(first.id).view.webContents.getZoomFactor() - 1.1) < 0.02, 'zoom applied to primary native view');
    await ui("document.querySelector('[data-action=\"zoom-reset\"][data-pane=\"primary\"]').click()");
    await until(() => store.getAccountSettings(first.id).zoomFactor === 1, 'zoom reset to 100%');
    await ui("document.querySelector('[data-action=\"hibernate-pane\"][data-pane=\"secondary\"]').click()");
    await until(() => !controller.entries.has(second.id) && controller.runtime[second.id]?.hibernated === true, 'secondary pane hibernated and view closed');
    assert.ok((await controller.getSession(second.id).cookies.get({ name: 'isolation_probe' })).some(cookie => cookie.value === 'beta'), 'hibernation preserves account cookies');
    await ui("document.getElementById('secondary-wake').click()");
    await until(() => controller.entries.get(second.id)?.view.getVisible() && controller.runtime[second.id]?.phase === 'loaded', 'secondary pane wakes back up');
    b = controller.entries.get(second.id).view.webContents;
    await ui("location.hash='settings'");
    await until(() => ui("return document.body.dataset.page === 'settings' && Boolean(document.getElementById('workspace-preset-select'))"), 'workspace preset settings visible');
    await ui("document.getElementById('workspace-preset-name').value='回归测试布局'; document.querySelector('[data-action=save-workspace-preset]').click()");
    await until(() => store.workspace.presets.length === 1, 'workspace preset saved from split layout through settings UI');
    const presetId = store.workspace.presets[0].id;
    assert.equal(store.workspace.presets[0].name, '回归测试布局');
    assert.equal(store.workspace.presets[0].splitEnabled, true);
    assert.equal(store.workspace.presets[0].secondaryAccountId, second.id);
    assert.equal(store.workspace.presets[0].splitRatio, store.workspace.splitRatio);
    store.select(second.id);
    store.setSplitConfig({ enabled: false });
    await ui(`document.getElementById('workspace-preset-select').value=${JSON.stringify(presetId)}; document.getElementById('workspace-preset-select').dispatchEvent(new Event('change',{bubbles:true})); document.querySelector('[data-action=apply-workspace-preset]').click()`);
    await until(() => store.state.selectedAccountId === first.id && store.workspace.splitEnabled && store.workspace.secondaryAccountId === second.id, 'workspace preset applied from settings UI');
    assert.ok(await ui("return !document.querySelector('[data-action=apply-workspace-preset]').disabled && !document.querySelector('[data-action=remove-workspace-preset]').disabled"), 'selecting a preset enables apply and remove immediately');
    await ui("document.querySelector('[data-action=remove-workspace-preset]').click()");
    await until(() => store.workspace.presets.length === 0, 'workspace preset removed from settings UI');
    await ui("document.querySelector('[data-action=close-split]').click()");
    await until(() => store.workspace.splitEnabled === false && !controller.entries.get(second.id)?.view.getVisible(), 'closing split returns to single pane');
    await ui("location.hash='workspace'");
    await workspaceBounds(first.id);
    passed('workspace presets save, restore and delete split layouts through settings, with immediate button state updates');

    const uploadFile = path.join(store.directory, 'upload-probe.txt');
    fs.writeFileSync(uploadFile, 'upload probe', 'utf8');
    a.debugger.attach('1.3');
    const document = await a.debugger.sendCommand('DOM.getDocument');
    const input = await a.debugger.sendCommand('DOM.querySelector', { nodeId: document.root.nodeId, selector: '#upload' });
    await a.debugger.sendCommand('DOM.setFileInputFiles', { nodeId: input.nodeId, files: [uploadFile] });
    assert.equal(await a.executeJavaScript("document.getElementById('upload').files[0].name"), 'upload-probe.txt');
    a.debugger.detach();
    passed('native browser file inputs accept a selected local file');

    const origin = new URL(controller.homeUrl).origin;
    a.downloadURL(`${origin}/download`);
    a.downloadURL(`${origin}/download`);
    b.downloadURL(`${origin}/download`);
    await until(() => store.downloads.length === 3 && store.downloads.every(record => record.state === 'completed'), 'three completed downloads');
    assert.equal(new Set(store.downloads.map(record => record.path)).size, 3);
    assert.equal(new Set(store.downloads.map(record => path.dirname(record.path))).size, 2);
    for (const record of store.downloads) assert.equal(fs.readFileSync(record.path, 'utf8'), 'doubao-desk-download-probe');
    assert.equal(store.downloads.filter(record => record.accountId === first.id).length, 2);
    await ui("location.hash='downloads'");
    await until(() => ui("return document.body.dataset.page === 'downloads' && document.querySelectorAll('#download-state-filters .filter-tab').length === 4"), 'download state filters appear');
    await ui("document.querySelector('[data-action=download-state-filter][data-state=completed]').click()");
    assert.equal(await ui("return document.querySelectorAll('#download-list-body .download-item').length"), 3, 'completed filter must retain every real download');
    await ui(`document.querySelector('[data-action="download-filter"][data-account="${first.id}"]').click()`);
    assert.equal(await ui("return document.querySelectorAll('#download-list-body .download-item').length"), 2, 'account and state filters must compose');
    await ui("document.querySelector('[data-action=download-state-filter][data-state=all]').click(); document.querySelector('[data-action=download-filter][data-account=all]').click()");
    assert.equal(await ui("return document.querySelector('[data-action=download-state-filter][data-state=all]').getAttribute('aria-pressed')"), 'true');
    assert.equal(await ui("return document.querySelectorAll('#download-list-body .download-item').length"), 3, 'clearing both filters restores every download');
    const interruptedProbe = store.downloads[0];
    const originalActiveDownloads = controller.activeDownloads;
    interruptedProbe.state = 'interrupted';
    interruptedProbe.error = 'self-test: connection interrupted';
    store.saveDownloads();
    controller.activeDownloads = new Map([[interruptedProbe.id, { canResume: () => false }]]);
    controller.publish();
    await ui("document.querySelector('[data-action=download-state-filter][data-state=needs]').click()");
    assert.equal(await ui("return document.querySelectorAll('#download-list-body .download-item').length"), 1, 'needs-attention filter must isolate interrupted downloads');
    assert.ok(await ui("return document.querySelector('#download-list-body .download-error')?.textContent.includes('self-test: connection interrupted')"));
    await ui("document.querySelector('[data-action=download-state-filter][data-state=all]').click()");
    // Real in-flight transfer: cancel it from the download center, then use the
    // recovery action to reopen the owning account's workspace.
    a.downloadURL(`${origin}/download-slow`);
    await until(() => store.downloads.some(record => record.state === 'progressing' && record.filename === 'slow-probe.txt'), 'slow fixture download is in flight');
    const inFlight = store.downloads.find(record => record.state === 'progressing' && record.filename === 'slow-probe.txt');
    await ui("location.hash='downloads'");
    await until(() => ui(`return Boolean(document.querySelector('[data-action="cancel-download"][data-id="${inFlight.id}"]'))`), 'in-flight download exposes a cancel action');
    await ui(`document.querySelector('[data-action="cancel-download"][data-id="${inFlight.id}"]').click()`);
    await until(() => store.downloads.find(record => record.id === inFlight.id)?.state === 'cancelled', 'cancel persists through the real download item', 20000);
    await until(() => ui(`return document.querySelector('[data-action="retry-download"][data-id="${inFlight.id}"]')?.textContent.includes('回到网页重试')`), 'cancelled download explains and offers recovery');
    assert.ok(await ui(`return document.querySelector('#download-list-body .download-error')?.textContent.includes('取消')`));
    await ui(`document.querySelector('[data-action="retry-download"][data-id="${inFlight.id}"]').click()`);
    await until(() => ui("return document.body.dataset.page === 'workspace' && !document.getElementById('page-workspace').hidden"), 'retry returns to the owning account workspace');
    await ui("location.hash='downloads'");
    passed('an in-flight download cancels from the center, explains the state and reopens its owning workspace for retry');
    interruptedProbe.error = '';
    store.saveDownloads();
    controller.activeDownloads = originalActiveDownloads;
    controller.publish();
    passed('download state/account filters compose, interrupted records explain recovery, and completed files remain accessible');

    await ui("location.hash='settings'");
    await until(() => ui("return document.body.dataset.page === 'settings' && Boolean(document.getElementById('undo-restore-button'))"), 'restore undo control available in settings');
    await until(() => ui("return document.querySelector('[data-action=\"undo-restore\"]').disabled"), 'fresh profile has no restore undo point');
    await until(() => ui("return Boolean(document.getElementById('data-health-card'))"), 'data tools settings visible');
    await until(() => ui("return (await window.doubaoDesktop.getState()).app.automaticBackups.length > 0"), 'automatic profile history created after profile changes');
    const automaticEntry = store.listAutomaticBackups()[0];
    const beforeAutomaticRestore = { state: structuredClone(store.state), theme: store.theme, downloadsPath: store.downloadsPath, workspace: structuredClone(store.workspace) };
    assert.ok(await ui("return document.querySelectorAll('#automatic-backup-list .automatic-backup-row').length > 0"), 'settings must show automatic backup history');
    assert.ok(await ui("return document.querySelector('#automatic-backup-count').textContent.includes('/ 20')"));
    assert.ok(await ui("return Boolean(document.querySelector('[data-action=create-automatic-backup]') && document.querySelector('[data-action=open-automatic-backups-directory]'))"), 'manual snapshot and folder actions appear in settings');
    assert.ok(await ui("return Boolean(document.querySelector('[data-action=shortcut-help]'))"), 'shortcut help is available from settings');
    await ui("document.querySelector('[data-action=shortcut-help]').click()");
    await until(() => ui("return document.getElementById('info-title').textContent === '快捷键速查'"), 'shortcut help dialog opens');
    assert.ok(await ui("return document.getElementById('info-body').textContent.includes('Ctrl+K') && document.getElementById('info-body').textContent.includes('Ctrl+Tab')"));
    await ui("document.querySelector('#info-dialog [data-action=close-dialog]').click()");
    await until(() => ui("return !document.getElementById('info-dialog').open"), 'shortcut help dialog closes');
    const manualPreviousNewest = store.listAutomaticBackups()[0]?.id;
    await ui("document.querySelector('[data-action=create-automatic-backup]').click()");
    await until(() => store.listAutomaticBackups()[0]?.id !== manualPreviousNewest, 'manual snapshot creates a fresh history entry within the retention limit');
    const warning = 'self-test: damaged config copy preserved';
    store.warnings.push(warning);
    controller.publish();
    await until(() => ui("return !document.getElementById('data-health-card').hidden && document.getElementById('data-health-messages').textContent.includes('self-test: damaged config copy preserved')"), 'data health warning appears in preferences');
    store.warnings.pop();
    controller.publish();
    await until(() => ui("return document.getElementById('data-health-card').hidden"), 'data health card hides when warnings clear');

    const { dialog } = require('electron');
    const originalDialogs = { showSaveDialog: dialog.showSaveDialog, showOpenDialog: dialog.showOpenDialog, showMessageBox: dialog.showMessageBox };
    const backupFile = path.join(store.directory, 'electron-settings-backup.json');
    const confirmationResponses = [0, 1, 0, 1, 1, 1, 1];
    let confirmationCount = 0;
    dialog.showSaveDialog = async () => ({ canceled: false, filePath: backupFile });
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [backupFile] });
    dialog.showMessageBox = async (_window, options) => {
      confirmationCount++;
      if (options.title === '恢复本机设置') {
        assert.match(options.detail, /Cookie/);
        assert.match(options.detail, /下载记录/);
      } else if (options.title === '撤销最近一次恢复') {
        assert.match(options.detail, /网页登录态/);
        assert.match(options.detail, /下载记录/);
      } else if (options.title === '恢复自动备份') {
        assert.match(options.detail, /网页登录态/);
        assert.match(options.detail, /下载文件/);
      } else assert.fail(`Unexpected confirmation dialog: ${options.title}`);
      return { response: confirmationResponses.shift() };
    };
    try {
      const downloadsBeforeRestore = fs.readFileSync(store.downloadsFile);
      const downloadCountBeforeRestore = store.downloads.length;
      await ui("document.querySelector('[data-action=\"create-backup\"]').click()");
      await until(() => fs.existsSync(backupFile), 'settings backup exported through native save dialog');
      const exported = JSON.parse(fs.readFileSync(backupFile, 'utf8'));
      assert.equal(exported.format, 'doubao-desk-backup');
      assert.equal(Object.hasOwn(exported, 'downloads'), false);
      assert.equal(Object.hasOwn(exported, 'cookies'), false);
      await ui("await window.doubaoDesktop.createAccount({name:'恢复前临时账号',group:'个人'}); await window.doubaoDesktop.setTheme('sage')");
      const beforeRestore = { state: structuredClone(store.state), theme: store.theme, downloadsPath: store.downloadsPath, workspace: structuredClone(store.workspace) };
      assert.equal(beforeRestore.state.accounts.length, 3);
      assert.equal(beforeRestore.theme, 'sage');
      await ui("document.querySelector('[data-action=\"restore-backup\"]').click()");
      await until(() => confirmationCount === 1, 'restore preview can be cancelled');
      assert.equal(store.state.accounts.length, 3, 'cancel must not change account data');
      await ui("document.querySelector('[data-action=\"restore-backup\"]').click()");
      await until(() => confirmationCount === 2 && store.state.accounts.length === 2 && store.theme === 'graphite' && controller.entries.size === 0, 'confirmed restore replaces configuration and closes old native views');
      assert.equal(store.downloads.length, downloadCountBeforeRestore, 'restore retains the destination download history');
      assert.deepEqual(fs.readFileSync(store.downloadsFile), downloadsBeforeRestore);
      assert.ok((await controller.getSession(first.id).cookies.get({ name: 'isolation_probe' })).some(cookie => cookie.value === 'alpha'));
      assert.ok((await controller.getSession(second.id).cookies.get({ name: 'isolation_probe' })).some(cookie => cookie.value === 'beta'));
      assert.equal((await ui('return window.doubaoDesktop.getState()')).app.canUndoRestore, true, 'confirmed restore must expose an undo point');
      assert.equal(await ui("return document.querySelector('[data-action=\"undo-restore\"]').disabled"), false, 'settings must enable undo after restore');
      const undoConfirmationCount = confirmationCount;
      await ui("document.querySelector('[data-action=\"undo-restore\"]').click()");
      await until(() => confirmationCount === undoConfirmationCount + 1, 'undo restore confirmation');
      assert.equal(store.state.accounts.length, 2, 'cancelling undo must leave restored state unchanged');
      await ui("document.querySelector('[data-action=\"undo-restore\"]').click()");
      await until(() => confirmationCount === undoConfirmationCount + 2 && JSON.stringify(store.state) === JSON.stringify(beforeRestore.state) && store.theme === beforeRestore.theme && store.downloadsPath === beforeRestore.downloadsPath && store.workspace.presets.length === beforeRestore.workspace.presets.length && controller.entries.size === 0, 'undo restore restores prior account preferences and layout');
      assert.equal(store.downloads.length, downloadCountBeforeRestore, 'undo must retain local download history');
      assert.deepEqual(fs.readFileSync(store.downloadsFile), downloadsBeforeRestore, 'undo must not rewrite download history');
      assert.equal(await ui('return window.doubaoDesktop.getState()').then(state => state.state.accounts.length), 3);
      assert.ok((await controller.getSession(first.id).cookies.get({ name: 'isolation_probe' })).some(cookie => cookie.value === 'alpha'), 'undo must preserve first account session');
      assert.ok((await controller.getSession(second.id).cookies.get({ name: 'isolation_probe' })).some(cookie => cookie.value === 'beta'), 'undo must preserve second account session');
      assert.equal((await ui('return window.doubaoDesktop.getState()')).app.canUndoRestore, false, 'successful undo must consume its undo point');
      assert.equal(await ui("return document.querySelector('[data-action=\"undo-restore\"]').disabled"), true, 'settings must disable undo after it is consumed');
      const restoreOnlyAccount = beforeRestore.state.accounts.find(account => account.id !== first.id && account.id !== second.id);
      assert.ok(restoreOnlyAccount, 'fixture must include an account that exists only before restore');
      await ui(`await window.doubaoDesktop.removeAccount({id:${JSON.stringify(restoreOnlyAccount.id)},clearSession:false})`);
      assert.equal(store.state.accounts.length, 2, 'test-only account cleanup restores the cross-process fixture');
      await ui(`await window.doubaoDesktop.updateAccount({id:${JSON.stringify(first.id)},name:'自动备份恢复探针'}); await window.doubaoDesktop.setTheme('sage')`);
      const automaticReturnState = { state: structuredClone(store.state), theme: store.theme, downloadsPath: store.downloadsPath };
      const automaticConfirmationStart = confirmationCount;
      const expectedAutomatic = store.readBackup(path.join(store.automaticBackupsDirectory, `${automaticEntry.id}.json`));
      await ui(`document.querySelector('[data-action="restore-automatic-backup"][data-id="${automaticEntry.id}"]').click()`);
      await until(() => confirmationCount === automaticConfirmationStart + 1 && JSON.stringify(store.state) === JSON.stringify(expectedAutomatic.state) && store.theme === expectedAutomatic.preferences.theme && store.downloadsPath === expectedAutomatic.preferences.downloadsPath, 'selected automatic snapshot restores prior settings');
      assert.equal((await ui('return window.doubaoDesktop.getState()')).app.canUndoRestore, true, 'automatic restore preserves a one-step undo point');
      await ui("document.querySelector('[data-action=\"undo-restore\"]').click()");
      await until(() => confirmationCount === automaticConfirmationStart + 2 && JSON.stringify(store.state) === JSON.stringify(automaticReturnState.state) && store.theme === automaticReturnState.theme && store.downloadsPath === automaticReturnState.downloadsPath, 'undo returns to settings from before automatic restore');
      await ui(`await window.doubaoDesktop.updateAccount({id:${JSON.stringify(first.id)},name:'改名后的 A'}); await window.doubaoDesktop.setTheme('graphite')`);
      await ui("location.hash='workspace'");
      await workspaceBounds(first.id);
      passed('settings export, restore cancel/confirmation, automatic backup history, single-step undo, session/download exclusions and corruption warning work through Electron IPC');
    } finally {
      dialog.showSaveDialog = originalDialogs.showSaveDialog;
      dialog.showOpenDialog = originalDialogs.showOpenDialog;
      dialog.showMessageBox = originalDialogs.showMessageBox;
    }
    await ui("location.hash='workspace'");
    await workspaceBounds(first.id);
    await ui("await window.doubaoDesktop.setDensity('compact')");
    assert.equal(store.state.density, 'compact');
    assert.ok(!fs.readFileSync(store.accountsFile, 'utf8').includes('alpha'));
    assert.ok(!fs.readFileSync(store.accountsFile, 'utf8').includes('beta'));
    await assertTheme('graphite', 'success');
    assertPreferences('graphite', downloadsPath);
    await controller.flushSessions();
    fs.writeFileSync(manifest, JSON.stringify({ first: first.id, second: second.id, theme: 'graphite', downloadsPath, downloadCount: store.downloads.length, completedDownloadCount: store.downloads.filter(record => record.state === 'completed').length }), 'utf8');
    passed('metadata is persisted without copying cookie values into account JSON');
  } else if (phase === 'restore') {
    const { first, second, theme, downloadsPath, downloadCount, completedDownloadCount } = JSON.parse(fs.readFileSync(manifest, 'utf8'));
    assert.equal(theme, 'graphite');
    assert.equal(downloadsPath, path.join(store.directory, 'test-downloads'));
    await assertTheme('graphite');
    assertPreferences('graphite', downloadsPath);
    assert.equal((await ui('return window.doubaoDesktop.getState()')).app.downloadsPath, downloadsPath);
    passed('a new Electron process restores graphite background/radio/label and retains the download directory in shared preferences');
    await until(() => ui("return document.body.dataset.page === 'workspace'"), 'resume saved workspace on startup');
    passed('existing accounts resume the last selected workspace rather than an empty landing screen');
    assert.equal(store.state.accounts.length, 2);
    assert.equal(store.state.density, 'compact');
    assert.equal(store.find(first).name, '改名后的 A');
    assert.equal(store.downloads.length, downloadCount);
    assert.equal(store.downloads.filter(record => record.state === 'completed').length, completedDownloadCount);
    const a = await open(first);
    assert.equal(await a.executeJavaScript("localStorage.getItem('isolation_probe')"), 'alpha');
    assert.ok((await a.executeJavaScript('document.cookie')).includes('isolation_probe=alpha'));
    const b = await open(second);
    assert.equal(await b.executeJavaScript("localStorage.getItem('isolation_probe')"), 'beta');
    assert.ok((await b.executeJavaScript('document.cookie')).includes('isolation_probe=beta'));
    passed('a new Electron process restores metadata, downloads, cookies and localStorage');
    await controller.clearSession(first);
    const afterClear = await controller.getSession(first).cookies.get({ name: 'isolation_probe' });
    assert.equal(afterClear.length, 0);
    assert.ok((await controller.getSession(second).cookies.get({ name: 'isolation_probe' })).some(cookie => cookie.value === 'beta'));
    passed('clearing one profile leaves the other profile cookie intact');
    await controller.removeAccount({ id: first, clearSession: false });
    assert.equal(store.state.accounts.length, 1);
    assert.equal(store.state.selectedAccountId, second);
    const replacement = store.create({ name: '替代账号', group: '常用' });
    assert.notEqual(partitionFor(replacement.id), partitionFor(first));
    passed('removing and recreating an account never reuses the old session ID');
    await ui(`await window.doubaoDesktop.selectAccount(${JSON.stringify(second)}); location.hash='overview';`);
    await until(() => !controller.entries.get(second)?.view.getVisible(), 'overview view hidden');
    window.show();
    await motion.waitForMotion(ui, until);
    fs.writeFileSync(path.join(artifacts, 'desktop-overview.png'), (await window.webContents.capturePage()).toPNG());
  } else if (phase === 'layout') {
    await require('./layout-review.cjs').run({ app, window, controller, store, artifacts, ui, until, delay, passed, errors });
  } else if (phase === 'live') {
    const profile = store.create({ name: '连接测试（未登录）', group: '常用', color: 'blue' });
    const evidence = { attempted: true, url: HOME_URL, loggedIn: false, note: '只检查公开页面加载，不执行登录。' };
    controller.homeUrl = HOME_URL;
    await ui(`await window.doubaoDesktop.selectAccount(${JSON.stringify(profile.id)}); location.hash='workspace';`);
    try {
      await until(() => ['loaded', 'error'].includes(controller.runtime[profile.id]?.phase), 'official Doubao page load', 60000);
      const status = controller.runtime[profile.id];
      evidence.phase = status.phase;
      evidence.error = status.error;
      evidence.currentUrl = status.url;
      evidence.httpStatus = status.httpStatus;
      evidence.title = status.title;
      evidence.loaded = status.phase === 'loaded';
      if (evidence.loaded) {
        const contents = controller.entries.get(profile.id).view.webContents;
        await until(async () => (await contents.executeJavaScript('document.body.innerText')).trim().length > 20, 'official page visible text', 20000);
        evidence.publicPageText = (await contents.executeJavaScript('document.body.innerText')).slice(0, 1800);
        passed('official Doubao page loads in the actual account WebContentsView (not a login test)');
        try {
          await delay(2000);
          if (window.isMinimized()) window.restore();
          else if (!window.isVisible()) window.show();
          window.focus();
          await delay(300);
          await motion.waitForMotion(ui, until);
          const { desktopCapturer, screen } = require('electron');
          const bounds = window.getBounds();
          const scale = screen.getDisplayMatching(bounds).scaleFactor;
          const sources = await desktopCapturer.getSources({ types: ['window'], thumbnailSize: { width: Math.round(bounds.width * scale), height: Math.round(bounds.height * scale) }, fetchWindowIcons: false });
          const ownWindow = sources.find(source => source.id === window.getMediaSourceId());
          if (ownWindow && !ownWindow.thumbnail.isEmpty()) fs.writeFileSync(path.join(artifacts, 'desktop-live-doubao.png'), ownWindow.thumbnail.toPNG());
          else evidence.windowScreenshotUnavailable = true;
          fs.writeFileSync(path.join(artifacts, 'doubao-page.png'), (await contents.capturePage()).toPNG());
        } catch (error) {
          evidence.screenshotError = error.message;
          console.log(`LIVE SCREENSHOT UNAVAILABLE: ${error.message}`);
        }
      } else console.log(`LIVE CHECK UNVERIFIED: ${status.error}`);
    } catch (error) {
      evidence.loaded = false; evidence.error = error.message;
      evidence.runtime = controller.runtime[profile.id];
      const contents = controller.entries.get(profile.id)?.view.webContents;
      if (contents && !contents.isDestroyed()) {
        evidence.currentUrl = contents.getURL();
        evidence.title = contents.getTitle();
        evidence.isLoadingMainFrame = contents.isLoadingMainFrame();
        try {
          contents.debugger.attach('1.3');
          const probe = await contents.debugger.sendCommand('Runtime.evaluate', { expression: 'JSON.stringify({readyState:document.readyState,text:document.body?.innerText?.slice(0,1800)})', returnByValue: true });
          evidence.page = JSON.parse(probe.result.value);
          contents.debugger.detach();
        } catch (probeError) { evidence.probeError = probeError.message; }
        await motion.waitForMotion(ui, until);
        fs.writeFileSync(path.join(artifacts, 'desktop-live-doubao.png'), (await window.capturePage()).toPNG());
      }
      console.log(`LIVE CHECK UNVERIFIED: ${error.message}`);
    }
    fs.writeFileSync(path.join(artifacts, 'doubao-live-check.json'), JSON.stringify(evidence, null, 2), 'utf8');
  } else throw new Error(`Unknown test phase: ${phase}`);
  if (phase !== 'live') assert.deepEqual(errors, [], `Local UI console errors: ${errors.join('; ')}`);
  fs.writeFileSync(path.join(artifacts, `electron-${phase}-checks.json`), JSON.stringify({ result: 'passed', phase, checks, errors, electron: process.versions.electron }, null, 2), 'utf8');
};
