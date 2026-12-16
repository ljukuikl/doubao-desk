'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { waitForMotion } = require('./motion-desktop.cjs');

// Runs in the desktop shell renderer, not in a replacement browser/mock UI.
function readLayout() {
  const box = element => {
    if (typeof element === 'string') element = document.querySelector(element);
    if (!element) return null;
    const rect = element.getBoundingClientRect();
    const style = getComputedStyle(element);
    // Bounding rectangles alone include headings inside an accessible-only,
    // clipped ancestor. They are not visible page banners.
    let clipped = false;
    for (let node = element; node; node = node.parentElement) {
      const ancestorStyle = getComputedStyle(node);
      if (ancestorStyle.clipPath === 'inset(50%)') { clipped = true; break; }
    }
    return {
      x: rect.x, y: rect.y, width: rect.width, height: rect.height, right: rect.right, bottom: rect.bottom,
      clientWidth: element.clientWidth, clientHeight: element.clientHeight,
      scrollWidth: element.scrollWidth, scrollHeight: element.scrollHeight,
      shown: !clipped && rect.width > 0 && rect.height > 0 && style.display !== 'none' && style.visibility !== 'hidden' && style.visibility !== 'collapse',
      display: style.display, fontSize: parseFloat(style.fontSize), text: element.innerText?.trim() || '',
    };
  };
  const page = document.body.dataset.page;
  const select = document.querySelector('#workspace-account-select');
  const toggle = document.querySelector('#account-rail-toggle');
  return {
    page, theme: document.documentElement.dataset.theme,
    background: getComputedStyle(document.body).backgroundColor,
    desktop: document.body.classList.contains('desktop-mode'), accountsEmpty: document.body.classList.contains('accounts-empty'),
    viewport: { width: innerWidth, height: innerHeight, scrollX, scrollY, devicePixelRatio },
    baseFontSize: parseFloat(getComputedStyle(document.body).fontSize),
    outer: Object.fromEntries(['html', 'body', '.app-shell', '.main-shell', '#main-content', `#page-${page}`].map(selector => [selector, box(selector)])),
    sidebar: box('.sidebar'), canvas: box('.web-canvas'), rail: box('.account-rail'),
    workspaceHeadings: [...document.querySelectorAll('#page-workspace h1')].map(box),
    toggle: toggle ? { ...box(toggle), tag: toggle.tagName, action: toggle.dataset.action, expanded: toggle.getAttribute('aria-expanded'), controls: toggle.getAttribute('aria-controls') } : null,
    select: select ? { ...box(select), tag: select.tagName, value: select.value, disabled: select.disabled, options: [...select.options].map(option => ({ value: option.value, text: option.text, disabled: option.disabled })) } : null,
    railId: document.querySelector('.account-rail')?.id,
    accountButtons: [...document.querySelectorAll('#workspace-accounts [data-action="select-account"]')].map(button => ({ id: button.dataset.id, selected: button.getAttribute('aria-pressed'), ...box(button) })),
    stats: box('#page-overview .stats-row'), sectionHeading: box('#page-overview .section-heading'), filters: box('#page-overview .filter-toolbar'),
    prompt: box('#account-grid .no-results'), promptAdd: box('#account-grid .no-results [data-action="add"]'), firstRunSteps: box('#account-grid .first-run-steps'),
    cards: [...document.querySelectorAll('#account-grid .account-card')].map(card => ({ ...box(card), id: card.dataset.accountId, nameFont: box(card.querySelector('.account-name'))?.fontSize, noteFont: box(card.querySelector('.card-note'))?.fontSize, openFont: box(card.querySelector('.open-account'))?.fontSize })),
    downloads: { panel: box('#desktop-downloads .empty-panel'), button: box('#desktop-downloads [data-action="go-workspace"]'), count: document.querySelector('#downloads-count')?.textContent, rows: document.querySelectorAll('#desktop-downloads .download-item').length },
    settingsCards: [...document.querySelectorAll('#page-settings .settings-card:not([hidden])')].map(card => ({ id: card.id, ...box(card), contents: [...card.querySelectorAll('.setting-row, .directory-path, button')].map(box) })),
    dialogOpen: Boolean(document.querySelector('dialog[open]')),
  };
}

exports.run = async function ({ app, window, controller, store, artifacts, ui, until, delay, passed, errors = [] }) {
  const report = { result: 'running', phase: 'layout', checks: [], measurements: {}, screenshots: {}, errors: [], electron: process.versions.electron };
  const files = ['layout-overview-empty.png', 'layout-overview.png', 'layout-workspace.png', 'layout-workspace-narrow.png', 'layout-downloads.png', 'layout-settings.png', 'layout-settings-narrow.png', 'layout-settings-light.png', 'layout-settings-dark.png'];
  const record = name => { report.checks.push(name); if (passed) passed(name); else console.log(`PASS layout: ${name}`); };
  const settle = () => waitForMotion(ui, until);
  const measure = async () => {
    await settle();
    return ui(`return (${readLayout.toString()})();`);
  };
  const nativeState = () => ({
    selectedAccountId: store.state.selectedAccountId, activeId: controller.activeId,
    request: controller.request ? { ...controller.request, bounds: { ...controller.request.bounds } } : null,
    entries: [...controller.entries].map(([id, entry]) => ({ id, visible: entry.view.getVisible(), bounds: entry.view.getBounds(), webContentsId: entry.view.webContents.id, url: entry.view.webContents.getURL(), phase: controller.runtime[id]?.phase })),
  });
  const allHidden = label => {
    for (const [id, entry] of controller.entries) assert.equal(entry.view.getVisible(), false, `${label}: native view ${id} covers the shell/dialog`);
  };
  const noOverflow = (metrics, vertical = false) => {
    const { width, height } = metrics.viewport;
    for (const [selector, box] of Object.entries(metrics.outer)) {
      assert.ok(box?.shown, `${selector} is missing/hidden on ${metrics.page}`);
      assert.ok(box.scrollWidth <= box.clientWidth + 1, `${metrics.page} ${selector}: horizontal overflow (${box.scrollWidth} > ${box.clientWidth})`);
      assert.ok(box.x >= -1 && box.right <= width + 1, `${metrics.page} ${selector} extends outside viewport width`);
      if (vertical) {
        assert.ok(box.scrollHeight <= box.clientHeight + 1, `${metrics.page} ${selector}: vertical overflow (${box.scrollHeight} > ${box.clientHeight})`);
        assert.ok(box.y >= -1 && box.bottom <= height + 1, `${metrics.page} ${selector} extends outside viewport height`);
      }
    }
    assert.ok(Math.abs(metrics.viewport.scrollX) <= 1, 'Outer page has scrolled horizontally');
    if (vertical) assert.ok(Math.abs(metrics.viewport.scrollY) <= 1, 'Workspace has scrolled vertically');
  };
  const click = async selector => {
    await settle(); // Keep screenshots and clicks on fully painted page content.
    const point = await ui(`
      const element = document.querySelector(${JSON.stringify(selector)});
      if (!element || element.disabled) throw new Error('Missing/disabled click target: ' + ${JSON.stringify(selector)});
      const rect = element.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) throw new Error('Hidden click target: ' + ${JSON.stringify(selector)});
      const x = Math.round(rect.x + rect.width / 2), y = Math.round(rect.y + rect.height / 2);
      if (!element.contains(document.elementFromPoint(x, y))) throw new Error('Obscured click target: ' + ${JSON.stringify(selector)});
      return {x, y};
    `);
    window.webContents.sendInputEvent({ type: 'mouseMove', ...point });
    window.webContents.sendInputEvent({ type: 'mouseDown', button: 'left', clickCount: 1, ...point });
    window.webContents.sendInputEvent({ type: 'mouseUp', button: 'left', clickCount: 1, ...point });
    await settle();
  };
  const navigate = async page => {
    await click(`.nav-item[data-page="${page}"]`);
    await until(() => ui(`return document.body.dataset.page === ${JSON.stringify(page)} && !document.getElementById('page-' + ${JSON.stringify(page)}).hidden;`), `${page} desktop navigation/dataset`);
    await settle();
    if (page !== 'workspace') await until(() => { allHidden(page); return true; }, `native views hidden on ${page}`);
  };
  const resize = async (width, height) => {
    window.setSize(width, height, false);
    await until(() => {
      const size = window.getSize();
      report.lastWindowResize = { requested: [width, height], actual: size, content: window.getContentSize() };
      // At 150% Windows scaling, native frame/minimum-size conversion rounds
      // a 1050x720 request to 1051x722. Assert CSS/native bounds exactly below;
      // allow only the observed two-DIP outer-frame rounding here.
      return Math.abs(size[0] - width) <= 2 && Math.abs(size[1] - height) <= 2;
    }, `window ${width}x${height}`);
    await settle();
  };
  const screenshot = async (name, file, native = false) => {
    window.show(); window.focus();
    await settle();
    if (native) {
      // capturePage captures only the shell; never use it as native-workspace evidence.
      const { desktopCapturer, screen } = require('electron');
      const bounds = window.getBounds();
      const scale = screen.getDisplayMatching(bounds).scaleFactor;
      const sourceId = window.getMediaSourceId();
      const sources = await desktopCapturer.getSources({ types: ['window'], thumbnailSize: { width: Math.round(bounds.width * scale), height: Math.round(bounds.height * scale) }, fetchWindowIcons: false });
      const source = sources.find(item => item.id === sourceId);
      assert.ok(source && !source.thumbnail.isEmpty(), `Real native window capture unavailable for ${sourceId}; no shell-only substitute was saved`);
      fs.writeFileSync(path.join(artifacts, file), source.thumbnail.toPNG());
      report.screenshots[name] = { file, kind: 'desktopCapturer-window', sourceId, image: source.thumbnail.getSize(), windowBounds: bounds };
    } else {
      allHidden(`screenshot ${name}`);
      const image = await window.webContents.capturePage();
      assert.ok(!image.isEmpty(), `${name} shell screenshot is empty`);
      fs.writeFileSync(path.join(artifacts, file), image.toPNG());
      report.screenshots[name] = { file, kind: 'shell', image: image.getSize() };
    }
  };
  let accountIds = [];
  const workspace = async (label, id, expanded, largeCanvas = !expanded) => {
    const result = await until(async () => {
      const metrics = await measure();
      assert.equal(metrics.page, 'workspace');
      assert.equal(metrics.theme, 'graphite', 'Native workspace bounds/dialog regression checks must run under graphite');
      assert.equal(metrics.desktop, true);
      assert.equal(metrics.dialogOpen, false);
      noOverflow(metrics, true);
      assert.ok(metrics.sidebar?.width >= 64 && metrics.sidebar.width <= 76, `Workspace navigation is not approximately 70px: ${metrics.sidebar?.width}`);
      assert.equal(metrics.workspaceHeadings.filter(heading => heading.shown).length, 0, 'Workspace still has a visible large page title');
      assert.equal(metrics.railId, 'workspace-account-rail');
      assert.equal(metrics.toggle?.tag, 'BUTTON');
      assert.equal(metrics.toggle.action, 'toggle-account-rail');
      assert.equal(metrics.toggle.controls, 'workspace-account-rail');
      assert.equal(metrics.toggle.expanded, String(expanded));
      assert.equal(metrics.toggle.shown, true);
      assert.equal(metrics.rail.shown, expanded);
      if (!expanded) assert.equal(metrics.rail.display, 'none', 'Default account rail must not consume layout space');
      assert.equal(metrics.select?.tag, 'SELECT', 'Account switcher must be a native select');
      assert.equal(metrics.select.shown, true);
      assert.equal(metrics.select.disabled, false);
      assert.equal(metrics.select.value, id);
      assert.deepEqual(metrics.select.options.filter(option => accountIds.includes(option.value)).map(option => option.value).sort(), [...accountIds].sort());
      assert.deepEqual(metrics.accountButtons.map(button => button.id).sort(), [...accountIds].sort(), 'Collapsing the rail must not delete its account buttons');
      assert.deepEqual(metrics.accountButtons.filter(button => button.selected === 'true').map(button => button.id), [id]);
      const canvas = metrics.canvas;
      assert.ok(canvas?.shown && canvas.x >= 0 && canvas.y >= 0 && canvas.right <= metrics.viewport.width + 1 && canvas.bottom <= metrics.viewport.height + 1, 'Canvas is clipped or outside the client viewport');
      if (largeCanvas) {
        assert.ok(canvas.width / metrics.viewport.width >= 0.8, `Canvas width ratio ${canvas.width / metrics.viewport.width} < 80%`);
        assert.ok(canvas.height / metrics.viewport.height >= 0.8, `Canvas height ratio ${canvas.height / metrics.viewport.height} < 80%`);
      }
      assert.equal(store.state.selectedAccountId, id, 'Select change did not persist the selected account');
      assert.equal(controller.activeId, id, 'Select change did not switch the native view');
      assert.equal(controller.runtime[id]?.phase, 'loaded');
      const entry = controller.entries.get(id);
      assert.ok(entry && entry.view.getVisible(), 'Selected account native view is not visible');
      assert.equal(entry.view.webContents.getURL(), report.fixtureUrl, 'Layout must retain the existing local fixture URL');
      const bounds = entry.view.getBounds();
      for (const key of ['x', 'y', 'width', 'height']) assert.ok(Math.abs(bounds[key] - canvas[key]) <= 1, `${label}: native ${key}=${bounds[key]} differs from canvas ${canvas[key]}`);
      assert.equal(controller.request?.accountId, id);
      assert.equal(controller.request?.visible, true);
      for (const [otherId, other] of controller.entries) if (otherId !== id) assert.equal(other.view.getVisible(), false, `Previous native view ${otherId} remains visible`);
      return { metrics, native: nativeState() };
    }, label);
    report.measurements[label] = result;
    return result;
  };
  const selectAccount = async id => {
    await ui(`const select = document.getElementById('workspace-account-select'); select.value = ${JSON.stringify(id)}; select.dispatchEvent(new Event('change', {bubbles:true}));`);
    await settle();
  };
  const settings = async label => {
    const metrics = await measure();
    assert.equal(metrics.page, 'settings');
    assert.equal(metrics.settingsCards.length, 4);
    noOverflow(metrics);
    for (const card of metrics.settingsCards) {
      assert.ok(card.shown);
      assert.ok(card.x >= 0 && card.right <= metrics.viewport.width + 1, 'Settings card exceeds viewport width');
      assert.ok(card.scrollWidth <= card.clientWidth + 1, 'Settings card content overflows horizontally');
      for (const content of card.contents.filter(item => item?.shown)) {
        assert.ok(content.x >= card.x - 1 && content.right <= card.right + 1, 'Settings row/path/action exceeds its card');
        assert.ok(content.scrollWidth <= content.clientWidth + 1, 'Settings row/path/action has horizontal overflow');
      }
    }
    if (metrics.viewport.width >= 1280) {
      const [first, second] = metrics.settingsCards;
      const extras = metrics.settingsCards.slice(2);
      assert.ok(Math.abs(first.y - second.y) <= 2 && second.x >= first.right - 1, 'The original settings cards are not side by side at >=1280px');
      assert.equal(extras.length, 2, 'Only the visible preset and backup cards should be counted without data warnings');
      assert.ok(extras.every(card => card.x >= 0 && card.right <= metrics.viewport.width + 1), 'A desktop data-tool card exceeds the viewport');
      assert.ok(Math.abs(extras[0].y - extras[1].y) <= 2 && extras[1].x >= extras[0].right - 1, 'Preset and backup cards are not side by side at >=1280px');
    }
    report.measurements[label] = metrics;
    return metrics;
  };

  try {
    // Fail closed before creating accounts or writing any profile preferences.
    assert.equal(process.env.DOUBAO_DESK_SELF_TEST, '1');
    assert.equal(process.env.DOUBAO_DESK_TEST_PHASE, 'layout');
    const directory = process.env.DOUBAO_DESK_TEST_DATA;
    assert.ok(directory && path.isAbsolute(directory), 'Layout requires an explicit isolated test profile');
    assert.equal(path.resolve(app.getPath('userData')), path.resolve(directory));
    assert.equal(path.resolve(store.directory), path.resolve(directory));
    assert.equal(store.state.accounts.length, 0, 'Layout requires a fresh profile, not seed/restore or normal user data');
    assert.equal(store.downloads.length, 0, 'Layout must start with real empty download state');
    const fixture = new URL(process.env.DOUBAO_DESK_TEST_URL);
    assert.equal(fixture.protocol, 'http:');
    assert.ok(['127.0.0.1', 'localhost'].includes(fixture.hostname), 'Layout must use the unchanged loopback fixture');
    assert.equal(controller.homeUrl, fixture.href);
    report.fixtureUrl = fixture.href;
    report.profile = path.resolve(directory);
    for (const file of [...files, 'layout-checks.json']) fs.rmSync(path.join(artifacts, file), { force: true });
    store.setDownloadDirectory(path.join(store.directory, 'layout-downloads'));
    if (window.isMaximized()) window.unmaximize();
    await resize(1440, 960);
    await navigate('overview');
    await until(() => ui("return document.getElementById('nav-count').textContent === '0' && Boolean(document.querySelector('#account-grid .no-results [data-action=add]:not(:disabled)'));"), 'empty native desktop overview');
    const empty = await measure();
    assert.equal(empty.desktop, true);
    assert.equal(empty.accountsEmpty, true);
    for (const [name, element] of [['stats', empty.stats], ['section heading', empty.sectionHeading], ['filter toolbar', empty.filters]]) assert.ok(element && !element.shown, `Empty overview still displays ${name}`);
    assert.ok(empty.prompt?.shown && empty.prompt.height <= 300 && empty.prompt.y < 240, 'Empty overview creation prompt is not compact/near the top');
    assert.ok(empty.promptAdd?.shown && /新建|创建/.test(empty.promptAdd.text), 'Empty overview has no visible create action');
    assert.ok(empty.firstRunSteps?.shown && empty.firstRunSteps.text.includes('新建账号空间') && empty.firstRunSteps.text.includes('网页工作台') && empty.firstRunSteps.text.includes('网页中登录'), 'Empty overview should explain the first-run steps clearly');
    noOverflow(empty);
    report.measurements['overview-empty'] = empty;
    await screenshot('overviewEmpty', 'layout-overview-empty.png');
    await click('#account-grid .no-results [data-action="add"]');
    await until(() => ui("return document.getElementById('account-dialog').open"), 'empty overview create dialog');
    allHidden('empty overview create dialog');
    await click('#account-dialog [data-action="close-dialog"]');
    await until(() => ui("return !document.getElementById('account-dialog').open"), 'empty overview dialog exit completed');
    assert.equal(store.state.accounts.length, 0, 'Opening/cancelling a creation prompt must not create records');
    record('empty desktop overview hides redundant sections and keeps a compact working create prompt');

    const accounts = await ui(`
      const created = [];
      for (const value of [
        {name:'布局测试 A',group:'常用',note:'独立本机空间 A',color:'blue'},
        {name:'布局测试 B',group:'工作',note:'独立本机空间 B',color:'sage'},
        {name:'布局测试 C',group:'个人',note:'独立本机空间 C',color:'peach'}
      ]) created.push((await window.doubaoDesktop.createAccount(value)).state.accounts.at(-1));
      return created;
    `);
    accountIds = accounts.map(account => account.id);
    assert.equal(new Set(accountIds).size, 3);
    assert.equal(store.state.accounts.length, 3);
    await until(() => ui("return document.querySelectorAll('#account-grid .account-card').length === 3 && !document.body.classList.contains('accounts-empty');"), 'three bridge-created layout accounts');
    await settle();
    const overview = await measure();
    noOverflow(overview);
    assert.equal(overview.accountsEmpty, false);
    assert.ok(overview.stats?.shown && overview.stats.height <= 60, `Populated statistics height ${overview.stats?.height} > 60px`);
    assert.equal(overview.cards.length, 3);
    assert.ok(overview.cards[0].y < 240, `First account card starts at ${overview.cards[0].y}px, not <240px`);
    assert.ok(overview.baseFontSize >= 13, 'Base font was reduced below readable size');
    for (const card of overview.cards) {
      assert.ok(card.height <= 175, `Account card height ${card.height} >175px`);
      assert.ok(card.nameFont >= 13 && card.noteFont >= 11 && card.openFont >= 11, 'Account text/actions became too small');
    }
    report.measurements.overview = overview;
    await screenshot('overview', 'layout-overview.png');
    record('three accounts are created through the real preload bridge; overview statistics/cards are compact and readable');

    await navigate('settings');
    assert.equal(store.theme, 'cream', 'Fresh layout profile must use the default light theme');
    const lightSettings = await settings('settings-light-before-workspace');
    assert.equal(lightSettings.theme, 'cream');
    await screenshot('settingsLight', 'layout-settings-light.png');
    await click('#theme-picker input[name="desk-theme"][value="graphite"]');
    await until(async () => store.theme === 'graphite' && await ui(`
      return document.documentElement.dataset.theme === 'graphite'
        && !document.getElementById('theme-picker').disabled
        && document.querySelector('#theme-picker input[name="desk-theme"]:checked')?.value === 'graphite'
        && document.getElementById('theme-save-status').dataset.state === 'success';
    `), 'layout graphite theme saved through settings UI');
    const darkSettings = await settings('settings-dark-before-workspace');
    assert.equal(darkSettings.theme, 'graphite');
    assert.notEqual(darkSettings.background, lightSettings.background, 'Light/dark shell screenshots must actually use different backgrounds');
    await screenshot('settingsDark', 'layout-settings-dark.png');
    record('light/dark settings screenshots use the real theme picker without relaxing the original card/overflow assertions');

    await navigate('workspace');
    const initial = await workspace('workspace-wide-default', accountIds[0], false);
    const contentsIds = new Map();
    for (const id of accountIds) {
      if (id !== accountIds[0]) await selectAccount(id);
      await workspace(`workspace-wide-select-${id}`, id, false);
      const contents = controller.entries.get(id).view.webContents;
      contentsIds.set(id, contents.id);
      await contents.executeJavaScript(`localStorage.setItem('layout_account_probe', ${JSON.stringify(id)})`);
    }
    assert.equal(new Set(contentsIds.values()).size, 3, 'Accounts share a native webContents');
    await selectAccount(accountIds[0]);
    const restored = await workspace('workspace-wide-return-first', accountIds[0], false);
    assert.equal(controller.entries.get(accountIds[0]).view.webContents.id, contentsIds.get(accountIds[0]));
    for (const id of accountIds) assert.equal(await controller.entries.get(id).view.webContents.executeJavaScript("localStorage.getItem('layout_account_probe')"), id, 'Select switching lost or mixed an isolated account session');
    assert.deepEqual(restored.native.entries.find(entry => entry.id === accountIds[0]).bounds, initial.native.entries.find(entry => entry.id === accountIds[0]).bounds);
    await screenshot('workspace', 'layout-workspace.png', true);
    record('collapsed workspace keeps its rail buttons in DOM, uses an approximately 68px nav and gives the native canvas >=80% of client width/height');
    record('native select switches all three persisted accounts and distinct native views without mixing their sessions');

    await click('#account-rail-toggle');
    const expanded = await workspace('workspace-wide-expanded', accountIds[0], true);
    assert.ok(expanded.metrics.canvas.width < initial.metrics.canvas.width - 50, 'Expanding the rail did not resize the native canvas');
    assert.ok(expanded.metrics.canvas.x > initial.metrics.canvas.x + 50, 'Expanded rail did not move the native canvas');
    await selectAccount(accountIds[1]);
    await workspace('workspace-wide-expanded-select', accountIds[1], true);
    await click('#account-rail-toggle');
    const collapsed = await workspace('workspace-wide-collapsed-again', accountIds[1], false);
    for (const key of ['x', 'y', 'width', 'height']) assert.ok(Math.abs(collapsed.metrics.canvas[key] - initial.metrics.canvas[key]) <= 1, `Collapsing the rail did not restore canvas ${key}`);
    record('rail expand/collapse updates aria state and actual native bounds; account switching also works while expanded');

    await click('#account-rail-toggle');
    await workspace('workspace-before-dialog', accountIds[1], true);
    // Deliberately queue both real UI handlers together to expose stale show IPC.
    await ui(`
      const select = document.getElementById('workspace-account-select');
      select.value = ${JSON.stringify(accountIds[2])};
      select.dispatchEvent(new Event('change', {bubbles:true}));
      document.querySelector('#workspace-account-rail [data-action="add"]').click();
    `);
    await until(() => ui("return document.getElementById('account-dialog').open"), 'dialog during select/layout queue');
    allHidden('dialog initially opens');
    await settle();
    allHidden('dialog after queued select/layout');
    await resize(1050, 720);
    assert.equal(await ui("return document.getElementById('account-dialog').open"), true);
    allHidden('dialog after narrow resize');
    report.measurements['dialog-narrow'] = { metrics: await measure(), native: nativeState() };
    await click('#account-dialog [data-action="close-dialog"]');
    await until(() => ui("return !document.getElementById('account-dialog').open"), 'narrow workspace dialog exit completed');
    await workspace('workspace-narrow-expanded-after-dialog', accountIds[2], true);
    assert.equal(store.state.accounts.length, 3, 'Cancelling the dialog changed account records');
    record('dialogs hide every native view even during queued account switching/resizing, then restore the selected view with current bounds');

    await click('#account-rail-toggle');
    const narrow = await workspace('workspace-narrow-collapsed', accountIds[2], false);
    assert.ok(narrow.metrics.viewport.width <= 1050 && narrow.metrics.viewport.height <= 720, 'Narrow checks did not use the actual 1050x720 client area');
    await selectAccount(accountIds[0]);
    await workspace('workspace-narrow-select', accountIds[0], false);
    await screenshot('workspaceNarrow', 'layout-workspace-narrow.png', true);
    record('1050x720 workspace has no outer horizontal/vertical scrolling and preserves matching native bounds after toggle, resize and select');

    await navigate('settings');
    await settings('settings-narrow');
    await screenshot('settingsNarrow', 'layout-settings-narrow.png');
    await resize(1300, 900);
    const boundary = await settings('settings-near-1280');
    assert.ok(boundary.viewport.width >= 1280, 'Settings breakpoint check needs >=1280px actual client width');
    await resize(1440, 960);
    await settings('settings-wide');
    await screenshot('settings', 'layout-settings.png');
    record('settings cards are side by side at >=1280px client width and rows, paths and actions fit narrow windows');

    await navigate('downloads');
    const downloads = await measure();
    noOverflow(downloads);
    assert.equal(store.downloads.length, 0);
    assert.equal(store.theme, 'graphite', 'All original native bounds, dialog, narrow-window and navigation checks must retain graphite');
    assert.equal(downloads.downloads.rows, 0, 'Empty downloads contains fabricated records');
    assert.match(downloads.downloads.count, /^0\s*个真实下载$/);
    assert.ok(downloads.downloads.panel?.shown && downloads.downloads.panel.height <= 180, `Empty download panel height ${downloads.downloads.panel?.height} >180px`);
    assert.match(downloads.downloads.panel.text, /(还没有|暂无|没有|无).{0,8}下载/);
    assert.match(downloads.downloads.panel.text, /豆包网页.*下载/);
    assert.ok(downloads.downloads.button?.shown && /工作台/.test(downloads.downloads.button.text));
    report.measurements.downloads = downloads;
    await screenshot('downloads', 'layout-downloads.png');
    await click('#desktop-downloads [data-action="go-workspace"]');
    await workspace('workspace-from-empty-downloads', accountIds[0], false);
    record('downloads retains a truthful <=180px empty state without fake rows and its workspace button restores the native view');
    await navigate('overview');
    assert.equal(controller.homeUrl, report.fixtureUrl);
    assert.deepEqual(store.state.accounts.map(account => account.id), accountIds);
    assert.equal(store.downloads.length, 0);
    assert.deepEqual(errors, [], `Local UI console errors: ${errors.join('; ')}`);
    record('all layout navigation stays in the isolated test profile/local fixture without changing account or download records');
    report.result = 'passed';
    return report;
  } catch (error) {
    report.result = 'failed';
    report.failure = { message: error.message, stack: error.stack };
    throw error;
  } finally {
    report.errors = [...errors];
    fs.writeFileSync(path.join(artifacts, 'layout-checks.json'), JSON.stringify(report, null, 2), 'utf8');
  }
};
