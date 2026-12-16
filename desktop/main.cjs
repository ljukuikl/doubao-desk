'use strict';
const { app, BrowserWindow, WebContentsView, ipcMain, session, dialog, shell, Menu, nativeTheme, clipboard, screen } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { pathToFileURL } = require('node:url');
const { DesktopStore, partitionFor, clampBounds, isWebUrl, uniqueDownloadPath, normalizeStartUrl, fitWindowBoundsToDisplays, requireDownloadId } = require('./core.cjs');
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
    this.activeDownloads = new Map();
    this.activeId = null;
    this.activeIds = [];
    this.hibernated = new Set();
    this.request = null;
    this.busy = new Set();
    this.closing = false;
    this.disposal = null;
    this.downloadTimer = null;
  }
  sendShortcut(payload) {
    if (!this.closing && !this.window.isDestroyed() && !this.window.webContents.isDestroyed()) {
      this.window.webContents.send('desk:shortcut', payload);
    }
  }
  bindShortcuts(contents, isRemote = false) {
    contents.on('before-input-event', (event, input) => {
      if (input.type !== 'keyDown' || this.closing) return;
      const mod = input.control || input.meta;
      const key = String(input.key || '');
      const lower = key.toLowerCase();
      let payload = null;
      if (mod && !input.alt && !input.shift && lower === 'k' && !input.isAutoRepeat) payload = { action: 'quick-switch' };
      else if (mod && !input.alt && !input.shift && /^[1-9]$/.test(key) && !input.isAutoRepeat) payload = { action: 'select-index', index: Number(key) - 1 };
      else if (mod && !input.alt && key === 'Tab' && !input.isAutoRepeat) payload = { action: input.shift ? 'cycle-prev' : 'cycle-next' };
      else if (mod && !input.alt && !input.shift && lower === 'b' && !input.isAutoRepeat) payload = { action: 'toggle-rail' };
      else if ((!mod && !input.alt && !input.shift && key === 'F5' && !input.isAutoRepeat) || (isRemote && mod && !input.alt && !input.shift && lower === 'r' && !input.isAutoRepeat)) payload = { action: 'reload' };
      else if (!mod && input.alt && !input.shift && key === 'ArrowLeft' && !input.isAutoRepeat) payload = { action: 'go-back' };
      else if (!mod && input.alt && !input.shift && key === 'ArrowRight' && !input.isAutoRepeat) payload = { action: 'go-forward' };
      else if (mod && !input.alt && (key === '=' || key === '+')) payload = { action: 'zoom-in' };
      else if (mod && !input.alt && key === '-') payload = { action: 'zoom-out' };
      else if (mod && !input.alt && key === '0' && !input.isAutoRepeat) payload = { action: 'zoom-reset' };
      if (!payload) return;
      event.preventDefault();
      this.sendShortcut(payload);
    });
  }
  snapshot() {
    const downloads = this.store.downloads.map(item => {
      let canResume = false;
      try { canResume = item.state === 'interrupted' && Boolean(this.activeDownloads.get(item.id)?.canResume?.()); } catch { canResume = false; }
      return { ...item, canResume, fileExists: item.state === 'progressing' ? true : fs.existsSync(item.path) };
    });
    return {
      state: this.store.state,
      runtime: { ...this.runtime },
      downloads,
      workspace: {
        ...this.store.workspace,
        activeViewIds: [...this.entries.keys()],
      },
      app: { version: app.getVersion(), dataPath: app.getPath('userData'), downloadsPath: this.store.downloadsPath, theme: this.store.theme, canUndoRestore: Boolean(this.store.restoreUndoFile && fs.existsSync(this.store.restoreUndoFile)), automaticBackups: this.store.listAutomaticBackups(), maxAutomaticBackups: this.store.maxAutomaticBackups, warnings: [...this.store.warnings] },
    };
  }
  publish() {
    if (!this.closing && !this.window.isDestroyed() && !this.window.webContents.isDestroyed()) this.window.webContents.send('desk:changed', this.snapshot());
  }
  account(id) { if (this.busy.has(id)) throw new Error('这个账号正在清理，请稍后重试。'); return this.store.find(id); }
  startUrlFor(id) {
    const custom = this.store.getAccountSettings(id).startUrl;
    return custom && isWebUrl(custom, this.allowLocal) ? custom : this.homeUrl;
  }
  navMeta(contents) {
    const history = contents?.navigationHistory;
    const canGoBack = typeof history?.canGoBack === 'function' ? history.canGoBack() : (typeof contents?.canGoBack === 'function' ? contents.canGoBack() : false);
    const canGoForward = typeof history?.canGoForward === 'function' ? history.canGoForward() : (typeof contents?.canGoForward === 'function' ? contents.canGoForward() : false);
    return { canGoBack: Boolean(canGoBack), canGoForward: Boolean(canGoForward) };
  }
  status(id, value) {
    if (!this.store.state.accounts.some(a => a.id === id) || this.closing) return;
    this.runtime[id] = { phase: 'idle', title: '', url: '', error: '', canGoBack: false, canGoForward: false, hibernated: this.hibernated.has(id), ...this.runtime[id], ...value };
    this.publish();
  }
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
    this.hibernated.delete(id);
    let entry = this.entries.get(id);
    if (entry && !entry.view.webContents.isDestroyed()) {
      entry.usedAt = Date.now();
      entry.view.webContents.setZoomFactor(this.store.getAccountSettings(id).zoomFactor);
      return entry;
    }
    const view = new WebContentsView({ webPreferences: this.remotePreferences(id) });
    view.setBackgroundColor('#ffffff');
    view.setVisible(false);
    entry = { view, usedAt: Date.now(), httpStatus: 0 };
    this.entries.set(id, entry);
    this.window.contentView.addChildView(view);
    const contents = view.webContents;
    this.configureRemote(contents, id);
    this.bindShortcuts(contents, true);
    const applySavedZoom = () => {
      if (!contents.isDestroyed()) contents.setZoomFactor(this.store.getAccountSettings(id).zoomFactor);
    };
    applySavedZoom();
    const current = () => !this.closing && this.entries.get(id) === entry && !contents.isDestroyed();
    contents.on('did-start-navigation', (event, url, sameDocument, isMainFrame) => {
      if (current() && (event.isMainFrame ?? isMainFrame) && !(event.isSameDocument ?? sameDocument)) { entry.httpStatus = 0; this.status(id, { phase: 'loading', url: event.url || url, error: '', hibernated: false, ...this.navMeta(contents) }); }
    });
    contents.on('did-navigate', (_event, url, code) => {
      if (!current()) return;
      entry.httpStatus = code;
      applySavedZoom();
      if (code >= 400) { view.setVisible(false); this.status(id, { phase: 'error', url, httpStatus: code, error: `网页服务器返回 HTTP ${code}。请重试或检查网络。`, ...this.navMeta(contents) }); }
      else this.status(id, { url, httpStatus: code, ...this.navMeta(contents) });
    });
    const markLoaded = () => {
      if (!current() || entry.httpStatus >= 400 || this.runtime[id]?.phase === 'error' || !isWebUrl(contents.getURL(), this.allowLocal)) return;
      applySavedZoom();
      this.status(id, { phase: 'loaded', url: contents.getURL(), title: contents.getTitle().slice(0, 120), error: '', hibernated: false, ...this.navMeta(contents) });
      if (this.activeIds.includes(id) && this.request?.visible) this.applyBounds();
    };
    contents.on('dom-ready', markLoaded);
    contents.on('did-finish-load', markLoaded);
    contents.on('did-navigate-in-page', (_event, url, isMainFrame) => { if (current() && isMainFrame) this.status(id, { url, ...this.navMeta(contents) }); });
    contents.on('page-title-updated', (_event, title) => { if (current()) this.status(id, { title: title.slice(0, 120) }); });
    contents.on('did-fail-load', (_event, code, description, url, isMainFrame) => {
      if (!current() || !isMainFrame || code === -3) return;
      view.setVisible(false);
      this.status(id, { phase: 'error', url, error: `页面加载失败：${description}（${code}）`, ...this.navMeta(contents) });
    });
    contents.on('render-process-gone', (_event, details) => { if (!current()) return; view.setVisible(false); this.status(id, { phase: 'error', error: `页面进程已退出：${details.reason}。请点击刷新。` }); });
    const startUrl = this.startUrlFor(id);
    this.status(id, { phase: 'loading', url: startUrl, error: '', hibernated: false });
    // Navigation events own load/error state. A loadURL promise can reject after
    // a refresh or view replacement; its cancellation must not poison the new page.
    contents.loadURL(startUrl).catch(() => {});
    this.pruneViews([id]);
    return entry;
  }
  pruneViews(keepIds = []) {
    const keepList = Array.isArray(keepIds) ? keepIds : [keepIds];
    const protectedIds = new Set([...keepList, ...this.activeIds].filter(Boolean));
    const limit = Math.max(this.store.workspace.maxActiveViews || 3, protectedIds.size);
    while (this.entries.size > limit) {
      const oldest = [...this.entries].filter(([id]) => !protectedIds.has(id)).sort((a, b) => a[1].usedAt - b[1].usedAt)[0];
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
    this.activeIds = this.activeIds.filter(active => active !== id);
    this.activeId = this.activeIds[0] ?? null;
    if (this.runtime[id]) this.runtime[id] = { ...this.runtime[id], phase: 'idle', error: '', canGoBack: false, canGoForward: false, hibernated: this.hibernated.has(id) };
    if (failures.length) throw new AggregateError(failures, `账号「${id}」的网页清理未全部完成：${failures.map(error => error.message).join('；')}`);
  }
  applyBounds() {
    if (!this.request?.visible || this.closing) return;
    const { width, height } = this.window.getContentBounds();
    const minimized = this.window.isMinimized();
    for (const pane of this.request.panes || []) {
      const entry = this.entries.get(pane.accountId);
      if (!entry) continue;
      const bounds = clampBounds(pane.bounds, { width, height });
      if (!bounds || minimized || this.runtime[pane.accountId]?.phase === 'error' || this.hibernated.has(pane.accountId)) {
        entry.view.setVisible(false);
        continue;
      }
      entry.view.setBounds(bounds);
      entry.view.setVisible(true);
    }
  }
  showWorkspace(request) {
    if (!request || typeof request !== 'object') throw new Error('网页工作区参数无效。');
    if (!request.visible) { this.hideWorkspace(); return; }
    const rawPanes = Array.isArray(request.panes)
      ? request.panes
      : [{ accountId: request.accountId, bounds: request.bounds }];
    const panes = [];
    const seen = new Set();
    for (const raw of rawPanes.slice(0, 2)) {
      if (!raw || typeof raw !== 'object') throw new Error('网页工作区参数无效。');
      this.account(raw.accountId);
      if (!raw.bounds || !['x', 'y', 'width', 'height'].every(key => Number.isFinite(raw.bounds[key]))) throw new Error('网页工作区位置无效。');
      if (seen.has(raw.accountId)) continue;
      seen.add(raw.accountId);
      panes.push({ accountId: raw.accountId, bounds: { ...raw.bounds } });
    }
    const visibleIds = new Set(panes.map(pane => pane.accountId));
    for (const [id, entry] of this.entries) if (!visibleIds.has(id)) entry.view.setVisible(false);
    this.activeIds = panes.map(pane => pane.accountId);
    this.activeId = this.activeIds[0] ?? null;
    this.request = {
      visible: panes.length > 0,
      accountId: this.activeId,
      bounds: panes[0] ? { ...panes[0].bounds } : null,
      panes,
    };
    for (const pane of panes) this.ensureView(pane.accountId);
    this.applyBounds();
  }
  hideWorkspace() { for (const entry of this.entries.values()) entry.view.setVisible(false); if (this.request) this.request.visible = false; }
  reloadAccount(id) {
    this.hibernated.delete(id);
    const entry = this.ensureView(id);
    this.status(id, { phase: 'loading', error: '', hibernated: false });
    if (entry.view.webContents.getURL()) entry.view.webContents.reload();
    else entry.view.webContents.loadURL(this.startUrlFor(id)).catch(() => {});
    this.applyBounds();
  }
  navigateAccount(value) {
    const id = value?.id;
    const action = value?.action;
    this.account(id);
    if (!['back', 'forward', 'home'].includes(action)) throw new Error('不支持的网页导航操作。');
    if (action === 'home') {
      this.hibernated.delete(id);
      const entry = this.ensureView(id);
      const startUrl = this.startUrlFor(id);
      this.status(id, { phase: 'loading', url: startUrl, error: '', hibernated: false });
      entry.view.webContents.loadURL(startUrl).catch(() => {});
      this.applyBounds();
      return this.snapshot();
    }
    const entry = this.entries.get(id);
    if (!entry || entry.view.webContents.isDestroyed()) return this.snapshot();
    const contents = entry.view.webContents;
    const history = contents.navigationHistory;
    if (action === 'back') {
      if (typeof history?.canGoBack === 'function' && history.canGoBack()) history.goBack();
      else if (typeof contents.canGoBack === 'function' && contents.canGoBack()) contents.goBack();
    } else if (action === 'forward') {
      if (typeof history?.canGoForward === 'function' && history.canGoForward()) history.goForward();
      else if (typeof contents.canGoForward === 'function' && contents.canGoForward()) contents.goForward();
    }
    this.status(id, this.navMeta(contents));
    return this.snapshot();
  }
  setAccountZoom(value) {
    const id = value?.id;
    this.account(id);
    this.store.setAccountZoom(id, value?.zoomFactor);
    const applied = this.store.getAccountSettings(id).zoomFactor;
    const entry = this.entries.get(id);
    if (entry && !entry.view.webContents.isDestroyed()) entry.view.webContents.setZoomFactor(applied);
    this.publish();
    return this.snapshot();
  }
  hibernateAccount(id) {
    this.account(id);
    this.hibernated.add(id);
    if (this.request?.panes) {
      this.request.panes = this.request.panes.filter(pane => pane.accountId !== id);
      this.request.accountId = this.request.panes[0]?.accountId ?? null;
      this.request.bounds = this.request.panes[0]?.bounds ?? null;
      this.request.visible = this.request.panes.length > 0;
    }
    this.closeView(id);
    this.status(id, { phase: 'idle', hibernated: true, canGoBack: false, canGoForward: false, error: '' });
    return this.snapshot();
  }
  wakeAccount(id) {
    this.account(id);
    this.hibernated.delete(id);
    this.status(id, { hibernated: false });
    return this.snapshot();
  }
  setMaxActiveViews(limit) {
    this.store.setMaxActiveViews(limit);
    this.pruneViews();
    this.publish();
    return this.snapshot();
  }
  cancelDownload(id) {
    const valid = requireDownloadId(id);
    const item = this.activeDownloads.get(valid);
    if (!item || item.getState?.() !== 'progressing') throw new Error('这个下载已结束或不存在。');
    item.cancel();
    return this.snapshot();
  }
  async resumeDownload(id) {
    const valid = requireDownloadId(id);
    const item = this.activeDownloads.get(valid);
    const record = this.store.downloads.find(download => download.id === valid);
    if (!item || !record || record.state !== 'interrupted') throw new Error('这个下载无法续传，请回到原账号网页重新下载。');
    if (!item.canResume()) throw new Error('服务器未提供续传所需的信息，请回到原账号网页重新下载。');
    try { item.resume(); }
    catch (error) { throw new Error(`继续下载失败：${error.message}`); }
    this.publish();
    return this.snapshot();
  }
  retryDownload(id) {
    const valid = requireDownloadId(id);
    const record = this.store.downloads.find(download => download.id === valid);
    if (!record) throw new Error('下载记录不存在。');
    const missingCompletedFile = record.state === 'completed' && !fs.existsSync(record.path);
    if (!['interrupted', 'cancelled'].includes(record.state) && !missingCompletedFile) throw new Error('只有已取消、中断或文件缺失的下载可以回到网页重试。');
    let account = this.store.state.accounts.find(item => item.id === record.accountId);
    let removed = false;
    if (!account) {
      const previousAccountId = record.accountId;
      const previousAccountName = record.accountName;
      account = this.store.create({ name: previousAccountName || '已移除账号', group: '常用' });
      record.accountId = account.id;
      record.accountName = account.name;
      removed = true;
      try { this.store.saveDownloads(); }
      catch (error) {
        record.accountId = previousAccountId;
        record.accountName = previousAccountName;
        this.store.remove(account.id);
        try { this.store.saveDownloads(); } catch (rollbackError) { console.error('Rollback retry download record:', rollbackError.message); }
        throw error;
      }
    }
    return { accountId: account.id, accountName: account.name, filename: record.filename, phase: this.runtime[account.id]?.phase || 'idle', createdAccount: removed };
  }
  async openDownload(id) {
    const valid = requireDownloadId(id);
    const record = this.store.downloads.find(d => d.id === valid);
    if (!record) throw new Error('下载记录不存在。');
    if (!fs.existsSync(record.path)) throw new Error('文件已被移动或删除。');
    const error = await shell.openPath(record.path);
    if (error) throw new Error(error);
  }
  removeDownload(id) {
    const valid = requireDownloadId(id);
    const item = this.activeDownloads.get(valid);
    if (item?.getState?.() === 'progressing') throw new Error('请先取消正在进行的下载，再移除记录。');
    this.store.removeDownload(valid);
    this.publish();
    return this.snapshot();
  }
  clearDownloads(scope = 'finished') {
    if (!['finished', 'missing'].includes(scope)) throw new Error('清理范围无效。');
    const removed = this.store.clearDownloads(item => {
      if (item.state === 'progressing' || this.activeDownloads.has(item.id)) return false;
      return scope === 'missing' ? !fs.existsSync(item.path) : true;
    });
    if (removed > 0) this.publish();
    return { removed, snapshot: this.snapshot() };
  }
  async openAccountWindow(id) {
    const account = this.account(id);
    const child = new BrowserWindow({ width: 1200, height: 860, minWidth: 800, minHeight: 600, title: `${account.name} · 豆包`, autoHideMenuBar: true, backgroundColor: '#ffffff', icon: path.join(ROOT, 'build', 'icon.ico'), webPreferences: this.remotePreferences(id) });
    this.trackPopup(child, id);
    child.webContents.setZoomFactor(this.store.getAccountSettings(id).zoomFactor);
    try { await child.loadURL(this.entries.get(id)?.view.webContents.getURL() || this.startUrlFor(id)); }
    catch (error) { if (!child.isDestroyed()) await dialog.showMessageBox(child, { type: 'error', title: '页面未能打开', message: error.message, buttons: ['确定'] }); }
  }
  closeAccountWindows(id) { this.closeView(id); for (const child of this.popups.get(id) || []) if (!child.isDestroyed()) child.destroy(); this.popups.delete(id); }
  async clearSession(id) {
    const ses = this.getSession(id);
    this.busy.add(id);
    try {
      this.hibernated.delete(id);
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
    const previous = this.request ? { ...this.request, bounds: this.request.bounds ? { ...this.request.bounds } : null, panes: (this.request.panes || []).map(pane => ({ accountId: pane.accountId, bounds: { ...pane.bounds } })) } : null;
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
    this.hibernated.delete(id);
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
      record = { id: `dl-${crypto.randomUUID()}`, accountId: id, accountName: account.name, filename: path.basename(target), path: target, state: 'progressing', receivedBytes: 0, totalBytes: item.getTotalBytes(), startedAt: new Date().toISOString(), error: '', canResume: false };
      this.store.downloads = [record, ...previousDownloads].slice(0, 1000);
      this.store.saveDownloads();
      this.activeDownloads.set(record.id, item);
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
      record.error = '';
      if (state === 'interrupted') {
        record.error = item.canResume() ? '连接中断；此下载可续传。' : '连接中断；服务器不支持续传，可返回网页重新下载。';
        record.canResume = Boolean(item.canResume());
      } else {
        record.error = '';
        record.canResume = false;
      }
      if (!this.downloadTimer) this.downloadTimer = setTimeout(() => { this.downloadTimer = null; this.publish(); }, 250);
    });
    item.once('done', (_event, state) => {
      this.activeDownloads.delete(record.id);
      record.state = ['completed', 'cancelled', 'interrupted'].includes(state) ? state : 'interrupted';
      record.receivedBytes = item.getReceivedBytes();
      record.totalBytes = item.getTotalBytes();
      record.canResume = false;
      record.error = record.state === 'completed' ? '' : record.state === 'cancelled'
        ? '下载已取消；如仍需要该文件，可返回原账号网页重新下载。'
        : '下载已中断且无法续传；请返回网页重新下载。';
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
    const store = new DesktopStore(app.getPath('userData'), path.join(app.getPath('downloads'), 'DoubaoDesk'), { allowLocal: testMode });
    const savedWindow = !testMode && store.workspace.windowBounds
      ? fitWindowBoundsToDisplays(store.workspace.windowBounds, screen.getAllDisplays().map(display => display.workArea))
      : null;
    const windowOptions = {
      width: savedWindow?.width || 1440,
      height: savedWindow?.height || 960,
      ...(savedWindow && typeof savedWindow.x === 'number' && typeof savedWindow.y === 'number' ? { x: savedWindow.x, y: savedWindow.y } : {}),
      minWidth: 1050,
      minHeight: 720,
      title: '豆包工作台',
      backgroundColor: getTheme(store.theme).bg,
      show: !testMode,
      autoHideMenuBar: true,
      icon: path.join(ROOT, 'build', 'icon.ico'),
      webPreferences: { preload: path.join(__dirname, 'preload.cjs'), contextIsolation: true, sandbox: true, nodeIntegration: false, webSecurity: true, spellcheck: false, navigateOnDragDrop: false },
    };
    mainWindow = new BrowserWindow(windowOptions);
    if (savedWindow?.maximized) mainWindow.maximize();
    let boundsSaveTimer = null;
    const persistWindowBounds = () => {
      if (testMode || !mainWindow || mainWindow.isDestroyed() || mainWindow.isMinimized()) return;
      const normal = mainWindow.getNormalBounds();
      try {
        store.setWindowBounds({ x: normal.x, y: normal.y, width: normal.width, height: normal.height, maximized: mainWindow.isMaximized() });
      } catch (error) { console.error('Save window bounds:', error.message); }
    };
    const scheduleWindowBoundsSave = () => {
      if (testMode || exiting) return;
      clearTimeout(boundsSaveTimer);
      boundsSaveTimer = setTimeout(persistWindowBounds, 400);
    };
    controller = new DeskController(mainWindow, store, { allowLocal: testMode, homeUrl: testMode && process.env.DOUBAO_DESK_TEST_URL ? process.env.DOUBAO_DESK_TEST_URL : HOME_URL });
    controller.bindShortcuts(mainWindow.webContents, false);
    const validSender = event => event.sender === mainWindow.webContents && event.senderFrame === mainWindow.webContents.mainFrame && event.senderFrame.url.split('#')[0] === SHELL_URL;
    const handle = (name, action) => ipcMain.handle(`desk:${name}`, async (event, value) => { if (!validSender(event)) throw new Error('页面无权调用桌面管理接口。'); return action(value); });
    handle('get-state', () => controller.snapshot());
    handle('create-account', value => {
      const hasStartUrl = Boolean(value && typeof value === 'object' && Object.hasOwn(value, 'startUrl'));
      const startUrl = hasStartUrl ? normalizeStartUrl(value.startUrl, controller.allowLocal) : '';
      const created = store.create(value);
      if (startUrl) store.setAccountStartUrl(created.id, startUrl, controller.allowLocal);
      controller.publish();
      return controller.snapshot();
    });
    handle('update-account', value => {
      const hasStartUrl = Boolean(value && typeof value === 'object' && Object.hasOwn(value, 'startUrl'));
      const startUrl = hasStartUrl ? normalizeStartUrl(value.startUrl, controller.allowLocal) : undefined;
      const updated = store.update(value);
      if (hasStartUrl) store.setAccountStartUrl(updated.id, startUrl, controller.allowLocal);
      controller.publish();
      return controller.snapshot();
    });
    handle('remove-account', value => controller.removeAccount(value));
    handle('select-account', id => { store.select(id); controller.publish(); return controller.snapshot(); });
    handle('set-secondary-account', id => { store.setSecondaryAccount(id); controller.publish(); return controller.snapshot(); });
    handle('set-split-config', value => { store.setSplitConfig(value); controller.publish(); return controller.snapshot(); });
    handle('swap-split-accounts', () => { store.swapSplitAccounts(); controller.publish(); return controller.snapshot(); });
    handle('set-density', value => { store.setDensity(value); controller.publish(); return controller.snapshot(); });
    handle('set-sort-order', value => { store.setSortOrder(value); controller.publish(); return controller.snapshot(); });
    handle('set-theme', value => { store.setTheme(value); mainWindow.setBackgroundColor(getTheme(store.theme).bg); controller.publish(); return controller.snapshot(); });
    handle('show-workspace', value => controller.showWorkspace(value));
    handle('hide-workspace', () => controller.hideWorkspace());
    handle('reload-account', id => controller.reloadAccount(id));
    handle('navigate-account', value => controller.navigateAccount(value));
    handle('set-account-zoom', value => controller.setAccountZoom(value));
    handle('hibernate-account', id => controller.hibernateAccount(id));
    handle('wake-account', id => controller.wakeAccount(id));
    handle('set-max-active-views', value => controller.setMaxActiveViews(value));
    handle('save-workspace-preset', value => { store.saveWorkspacePreset(value); controller.publish(); return controller.snapshot(); });
    handle('apply-workspace-preset', value => {
      controller.hideWorkspace();
      store.applyWorkspacePreset(value);
      controller.publish();
      return controller.snapshot();
    });
    handle('remove-workspace-preset', value => { store.removeWorkspacePreset(value); controller.publish(); return controller.snapshot(); });
    handle('create-backup', async () => {
      controller.hideWorkspace();
      const choice = await dialog.showSaveDialog(mainWindow, { title: '备份本机设置', defaultPath: path.join(app.getPath('documents'), `DoubaoDesk-backup-${new Date().toISOString().slice(0, 10)}.json`), buttonLabel: '保存备份', filters: [{ name: 'Doubao Desk 备份', extensions: ['json'] }] });
      if (choice.canceled || !choice.filePath) return { canceled: true };
      const result = store.createBackup(choice.filePath);
      return { ...result, snapshot: controller.snapshot() };
    });
    const applyRestoredSettings = restored => {
      const restoredAccountIds = new Set(store.state.accounts.map(account => account.id));
      const openAccountIds = new Set([...controller.entries.keys(), ...controller.popups.keys()]);
      controller.hibernated.clear();
      for (const id of openAccountIds) {
        try { controller.closeAccountWindows(id); } catch (error) { console.error(`Close restored account view ${id}:`, error.message); }
      }
      for (const id of Object.keys(controller.runtime)) {
        if (!restoredAccountIds.has(id)) delete controller.runtime[id];
        else if (controller.runtime[id]) controller.runtime[id] = { ...controller.runtime[id], hibernated: false, phase: 'idle', error: '', canGoBack: false, canGoForward: false };
      }
      mainWindow.setBackgroundColor(getTheme(store.theme).bg);
      controller.publish();
      return { ...restored, snapshot: controller.snapshot() };
    };
    handle('restore-backup', async () => {
      controller.hideWorkspace();
      const choice = await dialog.showOpenDialog(mainWindow, { title: '选择 Doubao Desk 备份', properties: ['openFile'], filters: [{ name: 'Doubao Desk 备份', extensions: ['json'] }] });
      if (choice.canceled || !choice.filePaths[0]) return { canceled: true };
      if (path.resolve(choice.filePaths[0]) === path.resolve(store.restoreUndoFile)) throw new Error('请选择导出的设置备份文件。');
      const preview = store.previewBackup(choice.filePaths[0]);
      const confirmation = await dialog.showMessageBox(mainWindow, { type: 'warning', title: '恢复本机设置', message: `将恢复 ${preview.accounts} 个账号配置与工作台设置。`, detail: `主题：${getTheme(preview.theme).name}\n下载目录：${preview.downloadsPath}\n当前配置会自动保留，完成后可撤销。网页登录态、Cookie、下载记录和下载文件不会导入。`, buttons: ['取消', '恢复'], defaultId: 0, cancelId: 0, noLink: true });
      if (confirmation.response !== 1) return { canceled: true };
      store.createBackup(store.restoreUndoFile);
      let restored;
      try { restored = store.restoreBackup(choice.filePaths[0], preview.digest); }
      catch (error) { controller.publish(); throw error; }
      return applyRestoredSettings(restored);
    });
    handle('undo-restore', async () => {
      controller.hideWorkspace();
      if (!fs.existsSync(store.restoreUndoFile)) throw new Error('没有可撤销的恢复操作。');
      const preview = store.previewBackup(store.restoreUndoFile);
      const confirmation = await dialog.showMessageBox(mainWindow, { type: 'warning', title: '撤销最近一次恢复', message: `将恢复到 ${preview.accounts} 个账号空间的先前配置。`, detail: `主题：${getTheme(preview.theme).name}\n下载目录：${preview.downloadsPath}\n当前账号配置、偏好和工作台预设将被替换；网页登录态和下载记录不变。`, buttons: ['取消', '撤销恢复'], defaultId: 0, cancelId: 0, noLink: true });
      if (confirmation.response !== 1) return { canceled: true };
      const restored = store.restoreBackup(store.restoreUndoFile, preview.digest);
      fs.rmSync(store.restoreUndoFile, { force: true });
      return applyRestoredSettings(restored);
    });
    handle('create-automatic-backup', () => {
      const backup = store.createAutomaticBackup({ force: true });
      controller.publish();
      return { backup, snapshot: controller.snapshot() };
    });
    handle('remove-automatic-backup', async id => {
      if (typeof id !== 'string' || !/^auto-\d{8}T\d{9}Z-[a-f0-9]{12}$/.test(id)) throw new Error('自动备份标识无效。');
      const confirmation = await dialog.showMessageBox(mainWindow, { type: 'warning', title: '删除自动备份', message: '确定删除这份自动备份？', detail: '删除后无法从应用内恢复；其他备份和当前配置不受影响。', buttons: ['取消', '删除'], defaultId: 0, cancelId: 0, noLink: true });
      if (confirmation.response !== 1) return { canceled: true };
      store.removeAutomaticBackup(id);
      controller.publish();
      return controller.snapshot();
    });
    handle('open-automatic-backups-directory', async () => {
      fs.mkdirSync(store.automaticBackupsDirectory, { recursive: true });
      const error = await shell.openPath(store.automaticBackupsDirectory);
      if (error) throw new Error(error);
    });
    handle('restore-automatic-backup', async id => {
      controller.hideWorkspace();
      if (typeof id !== 'string' || !/^auto-\d{8}T\d{9}Z-[a-f0-9]{12}$/.test(id)) throw new Error('自动备份标识无效。');
      const file = path.join(store.automaticBackupsDirectory, `${id}.json`);
      if (path.dirname(file) !== store.automaticBackupsDirectory || !fs.existsSync(file)) throw new Error('自动备份不存在或已过期。');
      const preview = store.previewBackup(file);
      const confirmation = await dialog.showMessageBox(mainWindow, { type: 'warning', title: '恢复自动备份', message: `将恢复 ${preview.accounts} 个账号空间的配置。`, detail: `主题：${getTheme(preview.theme).name}\n下载目录：${preview.downloadsPath}\n恢复前会保留当前配置，仍可再次撤销。网页登录态、Cookie、下载记录和下载文件不会改变。`, buttons: ['取消', '恢复此版本'], defaultId: 0, cancelId: 0, noLink: true });
      if (confirmation.response !== 1) return { canceled: true };
      store.createBackup(store.restoreUndoFile);
      let restored;
      try { restored = store.restoreBackup(file, preview.digest); }
      catch (error) { controller.publish(); throw error; }
      return applyRestoredSettings(restored);
    });
    handle('copy-text', value => {
      const text = typeof value === 'string' ? value : '';
      if (!text || text.length > 4000) throw new Error('没有可复制的内容。');
      clipboard.writeText(text);
    });
    handle('open-account-window', id => controller.openAccountWindow(id));
    handle('clear-account-data', id => controller.clearAccountData(id));
    handle('choose-download-directory', async () => { controller.hideWorkspace(); const choice = await dialog.showOpenDialog(mainWindow, { title: '选择下载根目录', defaultPath: store.downloadsPath, properties: ['openDirectory', 'createDirectory'] }); if (!choice.canceled && choice.filePaths[0]) store.setDownloadDirectory(choice.filePaths[0]); controller.publish(); return controller.snapshot(); });
    handle('open-downloads-directory', async () => { fs.mkdirSync(store.downloadsPath, { recursive: true }); const error = await shell.openPath(store.downloadsPath); if (error) throw new Error(error); });
    handle('open-data-directory', async () => { const error = await shell.openPath(app.getPath('userData')); if (error) throw new Error(error); });
    handle('reveal-download', id => { const record = store.downloads.find(d => d.id === id); if (!record) throw new Error('下载记录不存在。'); if (!fs.existsSync(record.path)) throw new Error('文件已被移动或删除。'); shell.showItemInFolder(record.path); });
    handle('open-download', id => controller.openDownload(id));
    handle('retry-download', id => controller.retryDownload(id));
    handle('resume-download', id => controller.resumeDownload(id));
    handle('cancel-download', id => controller.cancelDownload(id));
    handle('remove-download', id => controller.removeDownload(id));
    handle('clear-downloads', scope => controller.clearDownloads(scope));
    mainWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    mainWindow.webContents.on('will-navigate', (event, url) => { if ((event.url || url).split('#')[0] !== SHELL_URL) event.preventDefault(); });
    mainWindow.webContents.on('will-attach-webview', event => event.preventDefault());
    mainWindow.webContents.on('preload-error', (_event, _file, error) => console.error('Preload:', error));
    mainWindow.on('resize', () => { controller.applyBounds(); scheduleWindowBoundsSave(); });
    mainWindow.on('move', scheduleWindowBoundsSave);
    mainWindow.on('maximize', scheduleWindowBoundsSave);
    mainWindow.on('unmaximize', scheduleWindowBoundsSave);
    mainWindow.on('minimize', () => { for (const entry of controller.entries.values()) entry.view.setVisible(false); });
    mainWindow.on('restore', () => controller.applyBounds());
    mainWindow.on('close', event => {
      if (exiting) return;
      event.preventDefault(); exiting = true;
      clearTimeout(boundsSaveTimer);
      persistWindowBounds();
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
