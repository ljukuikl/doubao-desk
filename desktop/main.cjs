'use strict';
const { app, BrowserWindow, WebContentsView, ipcMain, session, dialog, shell, Menu, nativeTheme } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { pathToFileURL } = require('node:url');
const { DesktopStore, partitionFor, clampBounds, isWebUrl, uniqueDownloadPath } = require('./core.cjs');
const { getTheme } = require('../themes.js');
const { runCleanup } = require('./lifecycle.cjs');

const ROOT = path.resolve(__dirname, '..');
const SHELL_FILE = path.join(ROOT, 'index.html');
const SHELL_URL = pathToFileURL(SHELL_FILE).href;
const HOME_URL = 'https://www.doubao.com/chat/';
const testMode = !app.isPackaged && process.env.DOUBAO_DESK_SELF_TEST === '1';
const dataArgument = process.argv.find(argument => argument.startsWith('--data-dir='))?.slice('--data-dir='.length);
if (dataArgument && !path.isAbsolute(dataArgument)) throw new Error('--data-dir 必须使用绝对路径。');
if (testMode && process.env.DOUBAO_DESK_TEST_DATA) app.setPath('userData', path.resolve(process.env.DOUBAO_DESK_TEST_DATA));
else if (dataArgument) app.setPath('userData', path.resolve(dataArgument));
else app.setPath('userData', path.join(app.getPath('appData'), 'DoubaoDesk'));
app.setName('Doubao Desk');
app.setAppUserModelId('local.doubaodesk.desktop');

class DeskController {
  constructor(window, store, options = {}) {
    this.window = window;
    this.store = store;
    this.homeUrl = options.homeUrl || HOME_URL;
    this.allowLocal = options.allowLocal === true;
    this.entries = new Map();
    this.sessions = new Map();
    this.popups = new Map();
    this.runtime = {};
    this.reservedDownloads = new Set();
    this.activeId = null;
    this.request = null;
    this.busy = new Set();
    this.closing = false;
    this.disposal = null;
    this.downloadTimer = null;
  }
  snapshot() {
    return { state: this.store.state, runtime: { ...this.runtime }, downloads: [...this.store.downloads], app: { version: app.getVersion(), dataPath: app.getPath('userData'), downloadsPath: this.store.downloadsPath, theme: this.store.theme, warnings: [...this.store.warnings] } };
  }
  publish() {
    if (!this.closing && !this.window.isDestroyed() && !this.window.webContents.isDestroyed()) this.window.webContents.send('desk:changed', this.snapshot());
  }
  account(id) { if (this.busy.has(id)) throw new Error('这个账号正在清理，请稍后重试。'); return this.store.find(id); }
  status(id, value) { if (!this.store.state.accounts.some(a => a.id === id) || this.closing) return; this.runtime[id] = { phase: 'idle', title: '', url: '', error: '', ...this.runtime[id], ...value }; this.publish(); }
  getSession(id) {
    this.account(id);
    if (this.sessions.has(id)) return this.sessions.get(id);
    const ses = session.fromPartition(partitionFor(id));
    const allowed = new Set();
    ses.setPermissionCheckHandler((_contents, permission, requestingOrigin) => permission === 'clipboard-sanitized-write' || permission === 'fullscreen' || allowed.has(`${permission}:${requestingOrigin}`));
    ses.setPermissionRequestHandler(async (contents, permission, callback, details) => {
      let decision = false;
      try {
        if (permission === 'clipboard-sanitized-write' || permission === 'fullscreen') decision = true;
        else if (['media', 'clipboard-read', 'notifications'].includes(permission) && isWebUrl(details.requestingUrl, this.allowLocal)) {
          const origin = new URL(details.requestingUrl).origin;
          const labels = { media: '摄像头或麦克风', 'clipboard-read': '剪贴板读取', notifications: '桌面通知' };
          const owner = BrowserWindow.fromWebContents(contents) || this.window;
          const choice = await dialog.showMessageBox(owner, { type: 'question', title: '网页权限', message: `${this.store.find(id).name}：是否允许${labels[permission]}？`, detail: `请求来源：${origin}`, buttons: ['不允许', '允许本次会话'], defaultId: 0, cancelId: 0, noLink: true });
          decision = choice.response === 1;
          if (decision) allowed.add(`${permission}:${origin}`);
        }
      } catch { decision = false; }
      callback(decision);
    });
    ses.on('will-download', (event, item) => this.onDownload(id, event, item));
    this.sessions.set(id, ses);
    return ses;
  }
  remotePreferences(id) { return { session: this.getSession(id), nodeIntegration: false, contextIsolation: true, sandbox: true, webSecurity: true, allowRunningInsecureContent: false, spellcheck: false, navigateOnDragDrop: false }; }
  configureRemote(contents, id) {
    const allow = value => value === 'about:blank' || isWebUrl(value, this.allowLocal);
    contents.on('will-navigate', (event, url) => { if (!allow(event.url || url)) event.preventDefault(); });
    contents.on('will-redirect', (event, url) => { if (!allow(event.url || url)) event.preventDefault(); });
    contents.on('will-prevent-unload', event => event.preventDefault());
    contents.setWindowOpenHandler(details => {
      if (!allow(details.url) || this.busy.has(id) || this.closing) return { action: 'deny' };
      return { action: 'allow', overrideBrowserWindowOptions: { width: 1080, height: 780, autoHideMenuBar: true, backgroundColor: '#ffffff', icon: path.join(ROOT, 'build', 'icon.ico'), webPreferences: this.remotePreferences(id) } };
    });
    contents.on('did-create-window', child => this.trackPopup(child, id));
    contents.on('context-menu', (_event, details) => {
      const template = [];
      if (details.isEditable) template.push({ role: 'cut', label: '剪切' }, { role: 'copy', label: '复制' }, { role: 'paste', label: '粘贴' }, { type: 'separator' }, { role: 'selectAll', label: '全选' });
      else if (details.selectionText) template.push({ role: 'copy', label: '复制' });
      if (details.mediaType === 'image' && isWebUrl(details.srcURL, this.allowLocal)) template.push({ label: '下载图片', click: () => { if (!contents.isDestroyed()) contents.downloadURL(details.srcURL); } });
      if (template.length) Menu.buildFromTemplate(template).popup({ window: BrowserWindow.fromWebContents(contents) || this.window });
    });
  }
  trackPopup(child, id) {
    if (!this.popups.has(id)) this.popups.set(id, new Set());
    this.popups.get(id).add(child);
    child.setMenu(null);
    this.configureRemote(child.webContents, id);
    const updateTitle = title => { if (!child.isDestroyed()) child.setTitle(`${this.store.state.accounts.find(a => a.id === id)?.name || '独立账号'} · ${String(title || '豆包').slice(0, 100)}`); };
    child.webContents.on('page-title-updated', (event, title) => { event.preventDefault(); updateTitle(title); });
    child.on('closed', () => { this.popups.get(id)?.delete(child); });
    updateTitle('豆包');
  }
  ensureView(id) {
    this.account(id);
    let entry = this.entries.get(id);
    if (entry && !entry.view.webContents.isDestroyed()) { entry.usedAt = Date.now(); return entry; }
    const view = new WebContentsView({ webPreferences: this.remotePreferences(id) });
    view.setBackgroundColor('#ffffff');
    view.setVisible(false);
    entry = { view, usedAt: Date.now(), httpStatus: 0 };
    this.entries.set(id, entry);
    this.window.contentView.addChildView(view);
    const contents = view.webContents;
    this.configureRemote(contents, id);
    const current = () => !this.closing && this.entries.get(id) === entry && !contents.isDestroyed();
    contents.on('did-start-navigation', (event, url, sameDocument, isMainFrame) => {
      if (current() && (event.isMainFrame ?? isMainFrame) && !(event.isSameDocument ?? sameDocument)) { entry.httpStatus = 0; this.status(id, { phase: 'loading', url: event.url || url, error: '' }); }
    });
    contents.on('did-navigate', (_event, url, code) => {
      if (!current()) return;
      entry.httpStatus = code;
      if (code >= 400) { view.setVisible(false); this.status(id, { phase: 'error', url, httpStatus: code, error: `网页服务器返回 HTTP ${code}。请重试或检查网络。` }); }
      else this.status(id, { url, httpStatus: code });
    });
    const markLoaded = () => { if (!current() || entry.httpStatus >= 400 || this.runtime[id]?.phase === 'error' || !isWebUrl(contents.getURL(), this.allowLocal)) return; this.status(id, { phase: 'loaded', url: contents.getURL(), title: contents.getTitle().slice(0, 120), error: '' }); if (this.activeId === id && this.request?.visible) this.applyBounds(); };
    contents.on('dom-ready', markLoaded);
    contents.on('did-finish-load', markLoaded);
    contents.on('did-navigate-in-page', (_event, url, isMainFrame) => { if (current() && isMainFrame) this.status(id, { url }); });
    contents.on('page-title-updated', (_event, title) => { if (current()) this.status(id, { title: title.slice(0, 120) }); });
    contents.on('did-fail-load', (_event, code, description, url, isMainFrame) => {
      if (!current() || !isMainFrame || code === -3) return;
      view.setVisible(false);
      this.status(id, { phase: 'error', url, error: `页面加载失败：${description}（${code}）` });
    });
    contents.on('render-process-gone', (_event, details) => { if (!current()) return; view.setVisible(false); this.status(id, { phase: 'error', error: `页面进程已退出：${details.reason}。请点击刷新。` }); });
    this.status(id, { phase: 'loading', url: this.homeUrl, error: '' });
    // Navigation events own load/error state. A loadURL promise can reject after
    // a refresh or view replacement; its cancellation must not poison the new page.
    contents.loadURL(this.homeUrl).catch(() => {});
    this.pruneViews(id);
    return entry;
  }
  pruneViews(keepId) {
    while (this.entries.size > 3) {
      const oldest = [...this.entries].filter(([id]) => id !== keepId && id !== this.activeId).sort((a, b) => a[1].usedAt - b[1].usedAt)[0];
      if (!oldest) break;
      this.closeView(oldest[0]);
    }
  }
  closeView(id) {
    const entry = this.entries.get(id);
    if (!entry) return;
    const failures = [];
    const attempt = (label, operation) => { try { operation(); } catch (error) { failures.push(new Error(`${label}：${error.message}`, { cause: error })); } };
    attempt(`隐藏 ${id} 网页`, () => entry.view.setVisible(false));
    if (!this.window.isDestroyed()) attempt(`移除 ${id} 网页视图`, () => this.window.contentView.removeChildView(entry.view));
    if (!entry.view.webContents.isDestroyed()) attempt(`关闭 ${id} 网页进程`, () => entry.view.webContents.close({ waitForBeforeUnload: false }));
    this.entries.delete(id);
    if (this.activeId === id) this.activeId = null;
    if (this.runtime[id]) this.runtime[id] = { ...this.runtime[id], phase: 'idle', error: '' };
    if (failures.length) throw new AggregateError(failures, `账号「${id}」的网页清理未全部完成：${failures.map(error => error.message).join('；')}`);
  }
  applyBounds() {
    const entry = this.entries.get(this.activeId);
    if (!entry || !this.request?.visible || this.closing) return;
    const { width, height } = this.window.getContentBounds();
    const bounds = clampBounds(this.request.bounds, { width, height });
    if (!bounds) { entry.view.setVisible(false); return; }
    entry.view.setBounds(bounds);
    entry.view.setVisible(this.runtime[this.activeId]?.phase !== 'error' && !this.window.isMinimized());
  }
  showWorkspace(request) {
    if (!request || typeof request !== 'object') throw new Error('网页工作区参数无效。');
    if (!request.visible) { this.hideWorkspace(); return; }
    this.account(request.accountId);
    if (!request.bounds || !['x', 'y', 'width', 'height'].every(key => Number.isFinite(request.bounds[key]))) throw new Error('网页工作区位置无效。');
    for (const [id, entry] of this.entries) if (id !== request.accountId) entry.view.setVisible(false);
    this.activeId = request.accountId;
    this.request = { accountId: request.accountId, bounds: { ...request.bounds }, visible: true };
    this.ensureView(request.accountId);
    this.applyBounds();
  }
  hideWorkspace() { for (const entry of this.entries.values()) entry.view.setVisible(false); if (this.request) this.request.visible = false; }
  reloadAccount(id) { const entry = this.ensureView(id); this.status(id, { phase: 'loading', error: '' }); if (entry.view.webContents.getURL()) entry.view.webContents.reload(); else entry.view.webContents.loadURL(this.homeUrl).catch(() => {}); this.applyBounds(); }
  async openAccountWindow(id) {
    const account = this.account(id);
    const child = new BrowserWindow({ width: 1200, height: 860, minWidth: 800, minHeight: 600, title: `${account.name} · 豆包`, autoHideMenuBar: true, backgroundColor: '#ffffff', icon: path.join(ROOT, 'build', 'icon.ico'), webPreferences: this.remotePreferences(id) });
    this.trackPopup(child, id);
    try { await child.loadURL(this.entries.get(id)?.view.webContents.getURL() || this.homeUrl); }
    catch (error) { if (!child.isDestroyed()) await dialog.showMessageBox(child, { type: 'error', title: '页面未能打开', message: error.message, buttons: ['确定'] }); }
  }
  closeAccountWindows(id) { this.closeView(id); for (const child of this.popups.get(id) || []) if (!child.isDestroyed()) child.destroy(); this.popups.delete(id); }
  async clearSession(id) {
    const ses = this.getSession(id);
    this.busy.add(id);
    try {
      this.closeAccountWindows(id);
      await ses.clearStorageData();
      await ses.clearCache();
      await ses.cookies.flushStore();
      ses.flushStorageData();
      await ses.closeAllConnections();
      delete this.runtime[id];
    } finally { this.busy.delete(id); }
  }
  async clearAccountData(id) {
    const account = this.account(id);
    const previous = this.request ? { ...this.request, bounds: { ...this.request.bounds } } : null;
    this.hideWorkspace();
    const result = await dialog.showMessageBox(this.window, { type: 'warning', title: '清除本机登录资料', message: `清除「${account.name}」的本机登录资料？`, detail: '将关闭这个账号的页面，并清除该空间的 Cookie、网站存储与缓存。不会注销远端豆包账号，也不会清理其他账号。', buttons: ['取消', '清除'], defaultId: 0, cancelId: 0, noLink: true });
    if (result.response === 1) await this.clearSession(id);
    else if (previous?.visible) this.showWorkspace(previous);
    this.publish();
    return this.snapshot();
  }
  async removeAccount(value) {
    const id = value?.id;
    this.account(id);
    if (typeof value.clearSession !== 'boolean') throw new Error('请明确是否清理本机登录资料。');
    if (value.clearSession) await this.clearSession(id); else this.closeAccountWindows(id);
    this.store.remove(id);
    delete this.runtime[id];
    this.publish();
    return this.snapshot();
  }
  onDownload(id, event, item) {
    if (this.closing || this.busy.has(id) || !this.store.state.accounts.some(a => a.id === id)) { event.preventDefault(); return; }
    let record;
    let target;
    const previousDownloads = this.store.downloads;
    try {
      const account = this.store.find(id);
      const directory = path.join(this.store.downloadsPath, id);
      fs.mkdirSync(directory, { recursive: true });
      target = uniqueDownloadPath(directory, item.getFilename(), this.reservedDownloads);
      this.reservedDownloads.add(target.toLocaleLowerCase());
      item.setSavePath(target);
      record = { id: `dl-${crypto.randomUUID()}`, accountId: id, accountName: account.name, filename: path.basename(target), path: target, state: 'progressing', receivedBytes: 0, totalBytes: item.getTotalBytes(), startedAt: new Date().toISOString() };
      this.store.downloads = [record, ...previousDownloads].slice(0, 1000);
      this.store.saveDownloads();
    } catch (error) {
      this.store.downloads = previousDownloads;
      if (target) this.reservedDownloads.delete(target.toLocaleLowerCase());
      event.preventDefault();
      console.error('Download setup:', error.message);
      return;
    }
    item.on('updated', (_event, state) => {
      record.state = state === 'interrupted' ? 'interrupted' : 'progressing';
      record.receivedBytes = item.getReceivedBytes();
      record.totalBytes = item.getTotalBytes();
      if (!this.downloadTimer) this.downloadTimer = setTimeout(() => { this.downloadTimer = null; this.publish(); }, 250);
    });
    item.once('done', (_event, state) => {
      record.state = ['completed', 'cancelled', 'interrupted'].includes(state) ? state : 'interrupted';
      record.receivedBytes = item.getReceivedBytes();
      record.totalBytes = item.getTotalBytes();
      this.reservedDownloads.delete(record.path.toLocaleLowerCase());
      try { this.store.saveDownloads(); } catch (error) { console.error('Save download record:', error.message); }
      this.publish();
    });
    this.publish();
  }
  flushSessions() {
    return runCleanup([...this.sessions].flatMap(([id, ses]) => [
      { label: `刷新 ${id} 网站存储`, run: () => ses.flushStorageData() },
      { label: `刷新 ${id} Cookie`, run: () => ses.cookies.flushStore() }
    ]), '部分账号会话刷新失败。');
  }
  dispose() {
    if (this.disposal) return this.disposal;
    this.closing = true;
    clearTimeout(this.downloadTimer);
    const steps = [
      ...[...this.entries.keys()].map(id => ({ label: `关闭 ${id} 网页`, run: () => this.closeView(id) })),
      ...[...this.popups.values()].flatMap(children => [...children].map(child => ({ label: '关闭独立窗口', run: () => { if (!child.isDestroyed()) child.destroy(); } }))),
      { label: '清理独立窗口记录', run: () => this.popups.clear() },
      { label: '保存下载记录', run: () => this.store.saveDownloads() },
      { label: '刷新账号会话', run: () => this.flushSessions() }
    ];
    // Assign the shared promise before invoking any cleanup callback, including
    // callbacks that might re-enter dispose(). All callers await the same work.
    this.disposal = Promise.resolve().then(() => runCleanup(steps, '退出清理未全部完成。'));
    return this.disposal;
  }
}

let mainWindow;
let controller;
let exiting = false;
const hasLock = testMode || app.requestSingleInstanceLock();
if (!hasLock) app.quit();
else {
  app.on('second-instance', () => { if (mainWindow && !mainWindow.isDestroyed()) { if (mainWindow.isMinimized()) mainWindow.restore(); mainWindow.show(); mainWindow.focus(); } });
  app.whenReady().then(async () => {
    // Keep the remote site's native color preference unchanged. Shell themes are
    // scoped to index.html; graphite controls use that document's color-scheme.
    nativeTheme.themeSource = 'light';
    Menu.setApplicationMenu(null);
    const store = new DesktopStore(app.getPath('userData'), path.join(app.getPath('downloads'), 'DoubaoDesk'));
    mainWindow = new BrowserWindow({ width: 1440, height: 960, minWidth: 1050, minHeight: 720, title: '豆包工作台', backgroundColor: getTheme(store.theme).bg, show: !testMode, autoHideMenuBar: true, icon: path.join(ROOT, 'build', 'icon.ico'), webPreferences: { preload: path.join(__dirname, 'preload.cjs'), contextIsolation: true, sandbox: true, nodeIntegration: false, webSecurity: true, spellcheck: false, navigateOnDragDrop: false } });
    controller = new DeskController(mainWindow, store, { allowLocal: testMode, homeUrl: testMode && process.env.DOUBAO_DESK_TEST_URL ? process.env.DOUBAO_DESK_TEST_URL : HOME_URL });
    const validSender = event => event.sender === mainWindow.webContents && event.senderFrame === mainWindow.webContents.mainFrame && event.senderFrame.url.split('#')[0] === SHELL_URL;
    const handle = (name, action) => ipcMain.handle(`desk:${name}`, async (event, value) => { if (!validSender(event)) throw new Error('页面无权调用桌面管理接口。'); return action(value); });
    handle('get-state', () => controller.snapshot());
    handle('create-account', value => { store.create(value); controller.publish(); return controller.snapshot(); });
    handle('update-account', value => { store.update(value); controller.publish(); return controller.snapshot(); });
    handle('remove-account', value => controller.removeAccount(value));
    handle('select-account', id => { store.select(id); controller.publish(); return controller.snapshot(); });
    handle('set-density', value => { store.setDensity(value); controller.publish(); return controller.snapshot(); });
    handle('set-theme', value => { store.setTheme(value); mainWindow.setBackgroundColor(getTheme(store.theme).bg); controller.publish(); return controller.snapshot(); });
    handle('show-workspace', value => controller.showWorkspace(value));
    handle('hide-workspace', () => controller.hideWorkspace());
    handle('reload-account', id => controller.reloadAccount(id));
    handle('open-account-window', id => controller.openAccountWindow(id));
    handle('clear-account-data', id => controller.clearAccountData(id));
    handle('choose-download-directory', async () => { controller.hideWorkspace(); const choice = await dialog.showOpenDialog(mainWindow, { title: '选择下载根目录', defaultPath: store.downloadsPath, properties: ['openDirectory', 'createDirectory'] }); if (!choice.canceled && choice.filePaths[0]) store.setDownloadDirectory(choice.filePaths[0]); controller.publish(); return controller.snapshot(); });
    handle('open-downloads-directory', async () => { fs.mkdirSync(store.downloadsPath, { recursive: true }); const error = await shell.openPath(store.downloadsPath); if (error) throw new Error(error); });
    handle('open-data-directory', async () => { const error = await shell.openPath(app.getPath('userData')); if (error) throw new Error(error); });
    handle('reveal-download', id => { const record = store.downloads.find(d => d.id === id); if (!record) throw new Error('下载记录不存在。'); if (!fs.existsSync(record.path)) throw new Error('文件已被移动或删除。'); shell.showItemInFolder(record.path); });
    mainWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    mainWindow.webContents.on('will-navigate', (event, url) => { if ((event.url || url).split('#')[0] !== SHELL_URL) event.preventDefault(); });
    mainWindow.webContents.on('will-attach-webview', event => event.preventDefault());
    mainWindow.webContents.on('preload-error', (_event, _file, error) => console.error('Preload:', error));
    mainWindow.on('resize', () => controller.applyBounds());
    mainWindow.on('minimize', () => { for (const entry of controller.entries.values()) entry.view.setVisible(false); });
    mainWindow.on('restore', () => controller.applyBounds());
    mainWindow.on('close', event => {
      if (exiting) return;
      event.preventDefault(); exiting = true;
      controller.dispose().catch(error => console.error('Shutdown:', error.message)).finally(() => { mainWindow.destroy(); app.quit(); });
    });
    await mainWindow.loadFile(SHELL_FILE);
    if (testMode) {
      try { await require('../tests/electron-scenario.cjs').run({ app, window: mainWindow, controller, store, HOME_URL }); exiting = true; await controller.dispose(); mainWindow.destroy(); app.exit(0); }
      catch (error) { console.error(error.stack || error); exiting = true; await controller.dispose().catch(() => {}); mainWindow.destroy(); app.exit(1); }
    }
  }).catch(error => { console.error(error); dialog.showErrorBox('豆包工作台启动失败', error.message); app.exit(1); });
  app.on('window-all-closed', () => { if (!testMode) app.quit(); });
}

module.exports = { DeskController, HOME_URL };
