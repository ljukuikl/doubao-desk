'use strict';
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { DEFAULT_THEME, normalizeTheme, isThemeId } = require('../themes.js');

const GROUPS = ['常用', '工作', '个人'];
const COLORS = ['blue', 'peach', 'lilac', 'sage', 'rose', 'slate'];
const ACCOUNT_ID = /^acc-[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const DOWNLOAD_ID = /^dl-[a-f0-9-]{36}$/;
const MAX_ACTIVE_VIEW_OPTIONS = Object.freeze([2, 3, 4, 6]);
const DEFAULT_MAX_ACTIVE_VIEWS = 3;
const MIN_SPLIT_RATIO = 0.25;
const MAX_SPLIT_RATIO = 0.75;
const DEFAULT_SPLIT_RATIO = 0.5;
const MIN_ZOOM_FACTOR = 0.75;
const MAX_ZOOM_FACTOR = 1.5;
const DEFAULT_ZOOM_FACTOR = 1;
const BACKUP_FORMAT = 'doubao-desk-backup';
const BACKUP_VERSION = 1;
const MAX_BACKUP_BYTES = 5 * 1024 * 1024;
const SORT_ORDERS = Object.freeze(['pinned', 'recent', 'name', 'group']);
const MAX_ACCOUNTS = 200;
const MIN_WINDOW_WIDTH = 1050;
const MIN_WINDOW_HEIGHT = 720;
const PRESET_ID = /^preset-[a-f0-9-]{36}$/;
const MAX_WORKSPACE_PRESETS = 20;
function emptyState() { return { version: 2, accounts: [], selectedAccountId: null, density: 'comfortable', sortOrder: 'pinned' }; }
function emptyWorkspace() {
  return {
    version: 1,
    splitEnabled: false,
    secondaryAccountId: null,
    splitRatio: DEFAULT_SPLIT_RATIO,
    maxActiveViews: DEFAULT_MAX_ACTIVE_VIEWS,
    windowBounds: null,
    accountSettings: {},
    presets: [],
    lastUsedAt: {},
  };
}
function clampSplitRatio(value) {
  const number = Number(value);
  if (!Number.isFinite(number)) return DEFAULT_SPLIT_RATIO;
  return Math.round(Math.max(MIN_SPLIT_RATIO, Math.min(MAX_SPLIT_RATIO, number)) * 10000) / 10000;
}
function clampZoomFactor(value) {
  const number = Number(value);
  if (!Number.isFinite(number)) return DEFAULT_ZOOM_FACTOR;
  return Math.round(Math.max(MIN_ZOOM_FACTOR, Math.min(MAX_ZOOM_FACTOR, number)) * 100) / 100;
}
function normalizeStartUrl(value, allowLocal = false) {
  if (value === undefined || value === null || value === '') return '';
  if (typeof value !== 'string') throw new Error('专属入口网址需要是有效的 https:// 网址。');
  const trimmed = value.trim();
  if (!trimmed) return '';
  if (trimmed.length > 2000 || !isWebUrl(trimmed, allowLocal)) throw new Error('专属入口网址需要是有效的 https:// 网址。');
  return new URL(trimmed).href;
}
function sanitizeWindowBounds(input) {
  if (!input || typeof input !== 'object') return null;
  const width = Math.round(Number(input.width));
  const height = Math.round(Number(input.height));
  if (!Number.isFinite(width) || !Number.isFinite(height)) return null;
  if (width < MIN_WINDOW_WIDTH || width > 10000 || height < MIN_WINDOW_HEIGHT || height > 10000) return null;
  const hasPosition = input.x !== undefined && input.x !== null && input.y !== undefined && input.y !== null;
  const x = hasPosition ? Math.round(Number(input.x)) : null;
  const y = hasPosition ? Math.round(Number(input.y)) : null;
  if (hasPosition && (!Number.isFinite(x) || !Number.isFinite(y) || Math.abs(x) > 30000 || Math.abs(y) > 30000)) return null;
  return {
    ...(hasPosition ? { x, y } : {}),
    width,
    height,
    maximized: input.maximized === true,
  };
}
function fitWindowBoundsToDisplays(input, workAreas = []) {
  const bounds = sanitizeWindowBounds(input);
  if (!bounds) return null;
  const areas = Array.isArray(workAreas)
    ? workAreas.filter(area => area && ['x', 'y', 'width', 'height'].every(key => Number.isFinite(area[key])) && area.width > 0 && area.height > 0)
    : [];
  if (!areas.length) return bounds;
  if (typeof bounds.x === 'number' && typeof bounds.y === 'number') {
    const visible = areas.some(area => {
      const overlapX = Math.min(bounds.x + bounds.width, area.x + area.width) - Math.max(bounds.x, area.x);
      const overlapY = Math.min(bounds.y + bounds.height, area.y + area.height) - Math.max(bounds.y, area.y);
      return overlapX >= 120 && overlapY >= 80;
    });
    if (visible) return bounds;
  }
  const primary = areas[0];
  const width = Math.min(bounds.width, Math.max(MIN_WINDOW_WIDTH, Math.round(primary.width)));
  const height = Math.min(bounds.height, Math.max(MIN_WINDOW_HEIGHT, Math.round(primary.height)));
  const x = Math.round(primary.x + Math.max(0, (primary.width - width) / 2));
  const y = Math.round(primary.y + Math.max(0, (primary.height - height) / 2));
  return { x, y, width, height, maximized: bounds.maximized };
}
function sanitizeWorkspace(data, validAccountIds = null, allowLocal = false) {
  if (!data || typeof data !== 'object' || data.version !== 1) throw new Error('工作台配置版本或结构无效。');
  const hasId = id => typeof id === 'string' && ACCOUNT_ID.test(id) && (!validAccountIds || validAccountIds.has(id));
  const accountSettings = {};
  if (data.accountSettings && typeof data.accountSettings === 'object' && !Array.isArray(data.accountSettings)) {
    for (const [id, raw] of Object.entries(data.accountSettings)) {
      if (!hasId(id) || !raw || typeof raw !== 'object') continue;
      let startUrl = '';
      try { startUrl = normalizeStartUrl(raw.startUrl, allowLocal); } catch { startUrl = ''; }
      const zoomFactor = clampZoomFactor(raw.zoomFactor);
      if (startUrl || zoomFactor !== DEFAULT_ZOOM_FACTOR) accountSettings[id] = { startUrl, zoomFactor };
    }
  }
  const lastUsedAt = {};
  if (data.lastUsedAt && typeof data.lastUsedAt === 'object' && !Array.isArray(data.lastUsedAt)) {
    for (const [id, value] of Object.entries(data.lastUsedAt)) {
      if (!hasId(id) || typeof value !== 'string' || !Number.isFinite(Date.parse(value))) continue;
      lastUsedAt[id] = new Date(value).toISOString();
    }
  }
  const secondaryAccountId = hasId(data.secondaryAccountId) ? data.secondaryAccountId : null;
  const maxActiveViews = MAX_ACTIVE_VIEW_OPTIONS.includes(Number(data.maxActiveViews))
    ? Number(data.maxActiveViews)
    : DEFAULT_MAX_ACTIVE_VIEWS;
  const splitEnabled = data.splitEnabled === true && (!validAccountIds || validAccountIds.size >= 2);
  const presets = [];
  if (Array.isArray(data.presets)) {
    const seenPresetIds = new Set();
    for (const raw of data.presets.slice(0, MAX_WORKSPACE_PRESETS)) {
      if (!raw || typeof raw !== 'object' || typeof raw.name !== 'string') continue;
      const id = typeof raw.id === 'string' && PRESET_ID.test(raw.id) ? raw.id : null;
      const name = raw.name.trim();
      if (!id || !name || name.length > 32 || seenPresetIds.has(id)) continue;
      const primaryAccountId = hasId(raw.primaryAccountId) ? raw.primaryAccountId : null;
      let presetSecondaryId = hasId(raw.secondaryAccountId) ? raw.secondaryAccountId : null;
      const presetSplitEnabled = raw.splitEnabled === true && Boolean(primaryAccountId && presetSecondaryId && primaryAccountId !== presetSecondaryId);
      if (!presetSplitEnabled) presetSecondaryId = null;
      seenPresetIds.add(id);
      presets.push({ id, name, primaryAccountId, splitEnabled: presetSplitEnabled, secondaryAccountId: presetSecondaryId, splitRatio: clampSplitRatio(raw.splitRatio) });
    }
  }
  return {
    version: 1,
    splitEnabled,
    secondaryAccountId,
    splitRatio: clampSplitRatio(data.splitRatio),
    maxActiveViews,
    windowBounds: sanitizeWindowBounds(data.windowBounds),
    accountSettings,
    presets,
    lastUsedAt,
  };
}
function requireAccountId(id) {
  if (typeof id !== 'string' || !ACCOUNT_ID.test(id)) throw new Error('账号标识无效。');
  return id;
}
function requireDownloadId(id) {
  if (typeof id !== 'string' || !DOWNLOAD_ID.test(id)) throw new Error('下载记录标识无效。');
  return id;
}
function partitionFor(id) { return `persist:doubao-${requireAccountId(id)}`; }
function cleanAccount(input, id) {
  if (!input || typeof input !== 'object') throw new Error('账号资料无效。');
  const name = typeof input.name === 'string' ? input.name.trim() : '';
  if (!name || name.length > 24) throw new Error('账号名称需要 1–24 个字符。');
  const note = typeof input.note === 'string' ? input.note.trim() : '';
  if (note.length > 80) throw new Error('备注不能超过 80 个字符。');
  return { id: requireAccountId(id), name, group: GROUPS.includes(input.group) ? input.group : '常用', note, color: COLORS.includes(input.color) ? input.color : 'blue', pinned: input.pinned === true };
}
function sanitizeState(data) {
  if (!data || data.version !== 2 || !Array.isArray(data.accounts)) throw new Error('本地账号资料版本或结构无效。');
  if (data.accounts.length > 200) throw new Error('本地账号数量超出上限。');
  const seen = new Set();
  const accounts = data.accounts.map(account => {
    const clean = cleanAccount(account, account.id);
    if (seen.has(clean.id)) throw new Error('本地账号标识重复。');
    seen.add(clean.id); return clean;
  });
  return { version: 2, accounts, selectedAccountId: accounts.some(a => a.id === data.selectedAccountId) ? data.selectedAccountId : (accounts[0]?.id ?? null), density: data.density === 'compact' ? 'compact' : 'comfortable', sortOrder: SORT_ORDERS.includes(data.sortOrder) ? data.sortOrder : 'pinned' };
}
function atomicWrite(file, value) {
  atomicWriteBytes(file, JSON.stringify(value, null, 2));
}
function atomicWriteBytes(file, bytes) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const temporary = `${file}.${crypto.randomUUID()}.tmp`;
  let fd;
  try {
    fd = fs.openSync(temporary, 'wx', 0o600);
    fs.writeFileSync(fd, bytes, 'utf8');
    fs.fsyncSync(fd); fs.closeSync(fd); fd = undefined;
    fs.renameSync(temporary, file);
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
    if (fs.existsSync(temporary)) fs.unlinkSync(temporary);
  }
}
function safeFilename(value) {
  let name = path.win32.basename(String(value || 'download.bin')).replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').slice(0, 160).replace(/[. ]+$/g, '');
  if (!name) name = 'download.bin';
  if (/^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\.|$)/i.test(name)) name = `_${name}`;
  return name;
}
function uniqueDownloadPath(directory, filename, reserved = new Set()) {
  const name = safeFilename(filename);
  const extension = path.extname(name);
  const stem = path.basename(name, extension);
  for (let index = 0; index < 10000; index++) {
    const candidate = path.join(directory, index ? `${stem} (${index})${extension}` : name);
    if (!fs.existsSync(candidate) && !reserved.has(candidate.toLocaleLowerCase())) return candidate;
  }
  throw new Error('无法分配不重复的下载文件名。');
}
function isWebUrl(value, allowLocal = false) {
  try { const url = new URL(value); return url.protocol === 'https:' || (allowLocal && url.protocol === 'http:' && ['127.0.0.1', 'localhost'].includes(url.hostname)); } catch { return false; }
}
function clampBounds(input, content) {
  if (!Number.isFinite(content?.width) || !Number.isFinite(content?.height) || content.width < 0 || content.height < 0) return null;
  if (!input || !['x', 'y', 'width', 'height'].every(key => Number.isFinite(input[key]))) return null;
  const originalX = Math.round(input.x), originalY = Math.round(input.y);
  const x = Math.max(0, Math.min(content.width, originalX));
  const y = Math.max(0, Math.min(content.height, originalY));
  const width = Math.max(0, Math.min(content.width, originalX + Math.round(input.width)) - x);
  const height = Math.max(0, Math.min(content.height, originalY + Math.round(input.height)) - y);
  return width > 8 && height > 8 ? { x, y, width, height } : null;
}
class DesktopStore {
  constructor(directory, defaultDownloadsPath, options = {}) {
    this.directory = directory;
    this.allowLocal = options.allowLocal === true;
    this.accountsFile = path.join(directory, 'accounts-v2.json');
    this.downloadsFile = path.join(directory, 'downloads-v1.json');
    this.preferencesFile = path.join(directory, 'preferences-v1.json');
    this.workspaceFile = path.join(directory, 'workspace-v1.json');
    this.restoreUndoFile = path.join(directory, '.restore-undo.json');
    this.automaticBackupsDirectory = path.join(directory, 'automatic-backups');
    this.maxAutomaticBackups = 20;
    this.warnings = [];
    fs.mkdirSync(directory, { recursive: true });
    this.state = this.read(this.accountsFile, sanitizeState, emptyState());
    this.downloads = this.read(this.downloadsFile, data => {
      if (!Array.isArray(data)) throw new Error('下载记录格式无效。');
      return data.slice(0, 1000).filter(d => d && DOWNLOAD_ID.test(d.id) && ACCOUNT_ID.test(d.accountId) && typeof d.path === 'string' && path.isAbsolute(d.path) && typeof d.filename === 'string').map(d => ({ id: d.id, accountId: d.accountId, accountName: String(d.accountName || '').slice(0, 24), filename: safeFilename(d.filename), path: d.path, state: d.state === 'progressing' ? 'interrupted' : (['completed', 'cancelled', 'interrupted'].includes(d.state) ? d.state : 'interrupted'), receivedBytes: Math.max(0, Number(d.receivedBytes) || 0), totalBytes: Math.max(0, Number(d.totalBytes) || 0), startedAt: typeof d.startedAt === 'string' ? d.startedAt : '', error: d.state === 'progressing' ? '应用关闭时下载尚未完成；请回到原账号网页重新下载。' : (d.state === 'interrupted' && d.canResume ? '应用重启后续传信息已失效；请回到原账号网页重新下载。' : typeof d.error === 'string' ? d.error.slice(0, 240) : ''), canResume: false }));
    }, []);
    const preferences = this.read(this.preferencesFile, data => {
      if (!data || typeof data.downloadsPath !== 'string' || !path.isAbsolute(data.downloadsPath)) throw new Error('下载路径无效。');
      return { downloadsPath: data.downloadsPath, theme: normalizeTheme(data.theme) };
    }, { downloadsPath: defaultDownloadsPath, theme: DEFAULT_THEME });
    this.downloadsPath = preferences.downloadsPath;
    this.theme = preferences.theme;
    this.workspace = this.read(this.workspaceFile, data => this.reconcileWorkspace(data), emptyWorkspace());
  }
  read(file, validate, fallback) {
    if (!fs.existsSync(file)) return fallback;
    try { return validate(JSON.parse(fs.readFileSync(file, 'utf8'))); }
    catch (error) {
      let backup = `${file}.invalid-${Date.now()}.bak`;
      for (let suffix = 1; fs.existsSync(backup); suffix++) backup = `${file}.invalid-${Date.now()}-${suffix}.bak`;
      fs.copyFileSync(file, backup, fs.constants.COPYFILE_EXCL);
      this.warnings.push(`发现不可读的数据文件，已备份到 ${backup}。${error.message}`);
      return fallback;
    }
  }
  reconcileWorkspace(workspace, state = this.state) {
    const { accounts, selectedAccountId } = state;
    const validIds = new Set(accounts.map(a => a.id));
    const next = sanitizeWorkspace(workspace, validIds, this.allowLocal);
    if (next.secondaryAccountId === selectedAccountId) next.secondaryAccountId = null;
    if (next.splitEnabled && !next.secondaryAccountId) {
      next.secondaryAccountId = accounts.find(a => a.id !== selectedAccountId)?.id ?? null;
      if (!next.secondaryAccountId) next.splitEnabled = false;
    }
    return next;
  }
  automaticBackupDigest(state = this.state, preferences = { downloadsPath: this.downloadsPath, theme: this.theme }, workspace = this.workspace) {
    const stableWorkspace = { ...workspace, lastUsedAt: {}, windowBounds: null };
    return crypto.createHash('sha256').update(JSON.stringify({ state, preferences, workspace: stableWorkspace })).digest('hex');
  }
  listAutomaticBackups() {
    if (!fs.existsSync(this.automaticBackupsDirectory)) return [];
    return fs.readdirSync(this.automaticBackupsDirectory, { withFileTypes: true })
      .filter(entry => entry.isFile() && /^auto-\d{8}T\d{9}Z-[a-f0-9]{12}\.json$/.test(entry.name))
      .map(entry => {
        try {
          const file = path.join(this.automaticBackupsDirectory, entry.name);
          const preview = this.previewBackup(file);
          const stat = fs.statSync(file);
          const timestamp = entry.name.slice(5, 24);
          const createdAt = `${timestamp.slice(0, 4)}-${timestamp.slice(4, 6)}-${timestamp.slice(6, 8)}T${timestamp.slice(9, 11)}:${timestamp.slice(11, 13)}:${timestamp.slice(13, 15)}.${timestamp.slice(15, 18)}Z`;
          return { id: entry.name.slice(0, -5), createdAt, accounts: preview.accounts, theme: preview.theme, presets: preview.presets, bytes: stat.size };
        } catch { return null; }
      })
      .filter(Boolean)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }
  createAutomaticBackup(options = {}) {
    if (!this.state.accounts.length) return null;
    const force = options.force === true;
    const currentDigest = this.automaticBackupDigest();
    const existing = this.listAutomaticBackups();
    if (!force && existing.length) {
      const newest = this.readBackup(path.join(this.automaticBackupsDirectory, `${existing[0].id}.json`));
      if (this.automaticBackupDigest(newest.state, newest.preferences, newest.workspace) === currentDigest) return existing[0];
    }
    fs.mkdirSync(this.automaticBackupsDirectory, { recursive: true });
    let timestamp = new Date();
    let id;
    let file;
    do {
      id = `auto-${timestamp.toISOString().replace(/[-:]/g, '').replace('.', '')}-${currentDigest.slice(0, 12)}`;
      file = path.join(this.automaticBackupsDirectory, `${id}.json`);
      if (fs.existsSync(file)) timestamp = new Date(timestamp.getTime() + 1);
    } while (fs.existsSync(file));
    this.createBackup(file);
    const backups = this.listAutomaticBackups();
    for (const stale of backups.slice(this.maxAutomaticBackups)) {
      const staleFile = path.join(this.automaticBackupsDirectory, `${stale.id}.json`);
      if (path.dirname(staleFile) === this.automaticBackupsDirectory) fs.rmSync(staleFile, { force: true });
    }
    return this.listAutomaticBackups().find(backup => backup.id === id) || null;
  }
  removeAutomaticBackup(id) {
    if (typeof id !== 'string' || !/^auto-\d{8}T\d{9}Z-[a-f0-9]{12}$/.test(id)) throw new Error('自动备份标识无效。');
    const file = path.join(this.automaticBackupsDirectory, `${id}.json`);
    if (path.dirname(file) !== this.automaticBackupsDirectory || !fs.existsSync(file)) throw new Error('自动备份不存在或已过期。');
    fs.rmSync(file);
    return this.listAutomaticBackups();
  }
  commit(next) {
    const valid = sanitizeState(next);
    if (JSON.stringify(valid) !== JSON.stringify(this.state)) this.createAutomaticBackup();
    atomicWrite(this.accountsFile, valid);
    this.state = valid;
    return this.state;
  }
  commitWorkspace(next) {
    const valid = this.reconcileWorkspace(next);
    if (this.automaticBackupDigest(this.state, { downloadsPath: this.downloadsPath, theme: this.theme }, valid)
      !== this.automaticBackupDigest(this.state, { downloadsPath: this.downloadsPath, theme: this.theme }, this.workspace)) this.createAutomaticBackup();
    atomicWrite(this.workspaceFile, valid);
    this.workspace = valid;
    return this.workspace;
  }
  find(id) { const valid = requireAccountId(id); const account = this.state.accounts.find(a => a.id === valid); if (!account) throw new Error('账号不存在，可能已移除。'); return account; }
  create(input) {
    if (this.state.accounts.length >= 200) throw new Error('最多可管理 200 个账号空间。');
    const account = cleanAccount(input, `acc-${crypto.randomUUID()}`);
    this.commit({ ...this.state, accounts: [...this.state.accounts, account], selectedAccountId: this.state.selectedAccountId || account.id });
    return account;
  }
  update(input) { const old = this.find(input?.id); const clean = cleanAccount({ ...old, ...input }, old.id); this.commit({ ...this.state, accounts: this.state.accounts.map(a => a.id === old.id ? clean : a) }); return clean; }
  duplicate(id) {
    const source = this.find(id);
    if (this.state.accounts.length >= 200) throw new Error('最多可管理 200 个账号空间。');
    const copyName = `${Array.from(source.name).slice(0, 20).join('')} - 副本`.slice(0, 24);
    const account = this.create({ ...source, name: copyName, pinned: false });
    const sourceSettings = this.getAccountSettings(id);
    const lastUsedAt = this.workspace.lastUsedAt?.[id];
    if (sourceSettings.startUrl || sourceSettings.zoomFactor !== DEFAULT_ZOOM_FACTOR || lastUsedAt) {
      const nextSettings = { ...this.workspace.accountSettings, ...(sourceSettings.startUrl || sourceSettings.zoomFactor !== DEFAULT_ZOOM_FACTOR ? { [account.id]: { startUrl: sourceSettings.startUrl, zoomFactor: sourceSettings.zoomFactor } } : {}) };
      const nextLastUsedAt = { ...this.workspace.lastUsedAt, ...(lastUsedAt ? { [account.id]: lastUsedAt } : {}) };
      this.commitWorkspace({ ...this.workspace, accountSettings: nextSettings, lastUsedAt: nextLastUsedAt });
    }
    return account;
  }
  markAccountUsed(id, usedAt = new Date().toISOString()) {
    this.find(id);
    if (typeof usedAt !== 'string' || !Number.isFinite(Date.parse(usedAt))) throw new Error('最近使用时间无效。');
    const timestamp = new Date(usedAt);
    if (!Number.isFinite(timestamp.getTime())) throw new Error('最近使用时间无效。');
    const lastUsedAt = timestamp.toISOString();
    if (this.workspace.lastUsedAt?.[id] === lastUsedAt) return this.workspace;
    return this.commitWorkspace({ ...this.workspace, lastUsedAt: { ...this.workspace.lastUsedAt, [id]: lastUsedAt } });
  }
  setSortOrder(order) {
    if (!SORT_ORDERS.includes(order)) throw new Error('账号排序方式无效。');
    if (this.state.sortOrder === order) return this.state;
    return this.commit({ ...this.state, sortOrder: order });
  }
  remove(id) {
    this.find(id);
    const accounts = this.state.accounts.filter(a => a.id !== id);
    const previousWorkspace = JSON.stringify(this.workspace);
    this.commit({ ...this.state, accounts, selectedAccountId: accounts.some(a => a.id === this.state.selectedAccountId) ? this.state.selectedAccountId : (accounts[0]?.id ?? null) });
    const nextSettings = { ...this.workspace.accountSettings };
    delete nextSettings[id];
    const nextLastUsedAt = { ...this.workspace.lastUsedAt };
    delete nextLastUsedAt[id];
    const nextWorkspace = this.reconcileWorkspace({
      ...this.workspace,
      secondaryAccountId: this.workspace.secondaryAccountId === id ? null : this.workspace.secondaryAccountId,
      accountSettings: nextSettings,
      lastUsedAt: nextLastUsedAt,
    });
    if (JSON.stringify(nextWorkspace) !== previousWorkspace) {
      if (fs.existsSync(this.workspaceFile)) this.commitWorkspace(nextWorkspace);
      else this.workspace = nextWorkspace;
    }
  }
  select(id) {
    this.find(id);
    const previousPrimary = this.state.selectedAccountId;
    const swapSecondary = this.workspace.splitEnabled && this.workspace.secondaryAccountId === id && previousPrimary && previousPrimary !== id;
    this.commit({ ...this.state, selectedAccountId: id });
    this.markAccountUsed(id);
    if (swapSecondary) {
      this.commitWorkspace({ ...this.workspace, secondaryAccountId: previousPrimary });
    } else if (this.workspace.secondaryAccountId === id) {
      const nextSecondary = this.workspace.splitEnabled
        ? (this.state.accounts.find(a => a.id !== id)?.id ?? null)
        : null;
      if (fs.existsSync(this.workspaceFile) || this.workspace.splitEnabled) {
        this.commitWorkspace({ ...this.workspace, secondaryAccountId: nextSecondary });
      } else {
        this.workspace = this.reconcileWorkspace({ ...this.workspace, secondaryAccountId: nextSecondary });
      }
    }
  }
  setSecondaryAccount(id) {
    this.find(id);
    if (this.state.accounts.length < 2) throw new Error('至少需要 2 个账号才能在副屏切换不同账号。');
    if (id === this.state.selectedAccountId) {
      const nextPrimary = (this.workspace.secondaryAccountId && this.workspace.secondaryAccountId !== id && this.state.accounts.some(a => a.id === this.workspace.secondaryAccountId))
        ? this.workspace.secondaryAccountId
        : this.state.accounts.find(a => a.id !== id)?.id;
      if (!nextPrimary) throw new Error('至少需要 2 个账号才能在副屏切换不同账号。');
      this.commit({ ...this.state, selectedAccountId: nextPrimary });
    }
    this.markAccountUsed(this.state.selectedAccountId);
    return this.commitWorkspace({ ...this.workspace, secondaryAccountId: id });
  }
  swapSplitAccounts() {
    if (!this.workspace.splitEnabled || !this.state.selectedAccountId || !this.workspace.secondaryAccountId) {
      throw new Error('请先开启分屏双开。');
    }
    const primary = this.state.selectedAccountId;
    const secondary = this.workspace.secondaryAccountId;
    if (primary === secondary) return this.workspace;
    this.commit({ ...this.state, selectedAccountId: secondary });
    this.markAccountUsed(secondary);
    return this.commitWorkspace({ ...this.workspace, secondaryAccountId: primary });
  }
  setSplitConfig(input = {}) {
    if (!input || typeof input !== 'object') throw new Error('分屏参数无效。');
    const enabled = input.enabled === undefined ? this.workspace.splitEnabled : input.enabled === true;
    if (enabled && this.state.accounts.length < 2) throw new Error('至少需要 2 个账号才能开启分屏双开。');
    let secondaryAccountId = this.workspace.secondaryAccountId;
    if (input.secondaryAccountId !== undefined) {
      secondaryAccountId = input.secondaryAccountId === null ? null : this.find(input.secondaryAccountId).id;
    }
    if (enabled && (!secondaryAccountId || secondaryAccountId === this.state.selectedAccountId)) {
      secondaryAccountId = this.state.accounts.find(a => a.id !== this.state.selectedAccountId)?.id ?? null;
    }
    let splitRatio = this.workspace.splitRatio;
    if (input.ratio !== undefined) {
      if (!Number.isFinite(Number(input.ratio))) throw new Error('分屏比例无效。');
      splitRatio = clampSplitRatio(input.ratio);
    }
    return this.commitWorkspace({ ...this.workspace, splitEnabled: enabled, secondaryAccountId, splitRatio });
  }
  setMaxActiveViews(value) {
    if (!Number.isInteger(value) || !MAX_ACTIVE_VIEW_OPTIONS.includes(value)) {
      throw new Error(`后台保活数量仅支持 ${MAX_ACTIVE_VIEW_OPTIONS.join(' / ')} 个。`);
    }
    return this.commitWorkspace({ ...this.workspace, maxActiveViews: value });
  }
  setWindowBounds(bounds) {
    const clean = sanitizeWindowBounds(bounds);
    if (!clean) throw new Error('窗口尺寸或位置无效。');
    return this.commitWorkspace({ ...this.workspace, windowBounds: clean });
  }
  saveWorkspacePreset(name) {
    if (typeof name !== 'string' || !name.trim() || name.trim().length > 32) throw new Error('预设名称需要 1–32 个字符。');
    if (this.workspace.presets.length >= MAX_WORKSPACE_PRESETS) throw new Error(`最多保存 ${MAX_WORKSPACE_PRESETS} 个工作台预设。`);
    const preset = {
      id: `preset-${crypto.randomUUID()}`,
      name: name.trim(),
      primaryAccountId: this.state.selectedAccountId,
      splitEnabled: this.workspace.splitEnabled,
      secondaryAccountId: this.workspace.splitEnabled ? this.workspace.secondaryAccountId : null,
      splitRatio: this.workspace.splitRatio,
    };
    if (!preset.primaryAccountId) throw new Error('请先创建并选择一个账号，再保存工作台预设。');
    return this.commitWorkspace({ ...this.workspace, presets: [...this.workspace.presets, preset] });
  }
  applyWorkspacePreset(id) {
    const preset = this.workspace.presets.find(item => item.id === id);
    if (!preset) throw new Error('工作台预设不存在。');
    if (!preset.primaryAccountId || !this.state.accounts.some(account => account.id === preset.primaryAccountId)) {
      throw new Error('预设中的主账号已移除，请删除该预设或重新保存。');
    }
    const splitEnabled = preset.splitEnabled && Boolean(preset.secondaryAccountId && this.state.accounts.some(account => account.id === preset.secondaryAccountId) && preset.secondaryAccountId !== preset.primaryAccountId);
    this.commit({ ...this.state, selectedAccountId: preset.primaryAccountId });
    this.markAccountUsed(preset.primaryAccountId);
    return this.commitWorkspace({ ...this.workspace, splitEnabled, secondaryAccountId: splitEnabled ? preset.secondaryAccountId : null, splitRatio: preset.splitRatio });
  }
  removeWorkspacePreset(id) {
    if (!this.workspace.presets.some(item => item.id === id)) throw new Error('工作台预设不存在。');
    return this.commitWorkspace({ ...this.workspace, presets: this.workspace.presets.filter(item => item.id !== id) });
  }
  createBackup(file) {
    const payload = {
      format: BACKUP_FORMAT,
      version: BACKUP_VERSION,
      exportedAt: new Date().toISOString(),
      note: '不包含 Cookie、网站登录会话、下载文件或下载历史。',
      state: this.state,
      preferences: { downloadsPath: this.downloadsPath, theme: this.theme },
      workspace: this.workspace,
    };
    const bytes = Buffer.byteLength(JSON.stringify(payload, null, 2), 'utf8');
    if (bytes > MAX_BACKUP_BYTES) throw new Error(`备份内容超过 ${MAX_BACKUP_BYTES / 1024 / 1024} MB。`);
    atomicWrite(file, payload);
    return { file, bytes };
  }
  readBackup(file) {
    const stat = fs.statSync(file);
    if (!stat.isFile() || stat.size > MAX_BACKUP_BYTES) throw new Error(`备份文件无效或超过 ${MAX_BACKUP_BYTES / 1024 / 1024} MB。`);
    const bytes = fs.readFileSync(file);
    if (bytes.length > MAX_BACKUP_BYTES) throw new Error(`备份文件无效或超过 ${MAX_BACKUP_BYTES / 1024 / 1024} MB。`);
    const payload = JSON.parse(bytes.toString('utf8'));
    if (!payload || payload.format !== BACKUP_FORMAT || payload.version !== BACKUP_VERSION) throw new Error('备份文件格式或版本不受支持。');
    const state = sanitizeState(payload.state);
    const preferences = payload.preferences;
    if (!preferences || typeof preferences.downloadsPath !== 'string' || !path.isAbsolute(preferences.downloadsPath) || !isThemeId(preferences.theme)) throw new Error('备份中的偏好设置无效。');
    const workspace = this.reconcileWorkspace(payload.workspace, state);
    const digest = crypto.createHash('sha256').update(bytes).digest('hex');
    return { state, preferences, workspace, digest };
  }
  previewBackup(file) {
    const { state, preferences, workspace, digest } = this.readBackup(file);
    return { accounts: state.accounts.length, theme: preferences.theme, downloadsPath: preferences.downloadsPath, presets: workspace.presets.length, digest };
  }
  restoreBackup(file, expectedDigest = null) {
    const { state, preferences, workspace, digest } = this.readBackup(file);
    if (expectedDigest !== null && digest !== expectedDigest) throw new Error('确认后备份文件已更改，请重新选择并确认。');
    fs.mkdirSync(preferences.downloadsPath, { recursive: true });
    const updates = [
      [this.accountsFile, state],
      [this.preferencesFile, { downloadsPath: preferences.downloadsPath, theme: preferences.theme }],
      [this.workspaceFile, workspace],
    ];
    const originals = updates.map(([target]) => fs.existsSync(target) ? fs.readFileSync(target) : null);
    const committed = [];
    try {
      for (const [target, value] of updates) {
        atomicWrite(target, value);
        committed.push(target);
      }
    } catch (error) {
      const rollbackErrors = [];
      for (let index = committed.length - 1; index >= 0; index--) {
        const target = committed[index];
        const originalIndex = updates.findIndex(([file]) => file === target);
        let temp;
        try {
          if (originals[originalIndex] === null) fs.rmSync(target, { force: true });
          else {
            temp = `${target}.${crypto.randomUUID()}.rollback`;
            fs.writeFileSync(temp, originals[originalIndex], { flag: 'wx' });
            fs.renameSync(temp, target);
            temp = null;
          }
        } catch (rollbackError) { rollbackErrors.push(rollbackError); }
        finally { if (temp && fs.existsSync(temp)) fs.unlinkSync(temp); }
      }
      if (rollbackErrors.length) throw new AggregateError([error, ...rollbackErrors], '恢复备份失败，且无法完整回滚配置文件。');
      throw error;
    }
    this.state = state;
    this.downloadsPath = preferences.downloadsPath;
    this.theme = preferences.theme;
    this.workspace = workspace;
    return { accounts: state.accounts.length, theme: this.theme, downloadsPath: this.downloadsPath };
  }
  getAccountSettings(id) {
    const entry = this.workspace.accountSettings[id];
    return {
      startUrl: entry?.startUrl || '',
      zoomFactor: entry?.zoomFactor ?? DEFAULT_ZOOM_FACTOR,
    };
  }
  setAccountStartUrl(id, url, allowLocal = this.allowLocal) {
    this.find(id);
    const startUrl = normalizeStartUrl(url, allowLocal);
    const current = this.getAccountSettings(id);
    if (startUrl === current.startUrl) return this.workspace;
    const nextSettings = { ...this.workspace.accountSettings };
    if (!startUrl && current.zoomFactor === DEFAULT_ZOOM_FACTOR) delete nextSettings[id];
    else nextSettings[id] = { startUrl, zoomFactor: current.zoomFactor };
    return this.commitWorkspace({ ...this.workspace, accountSettings: nextSettings });
  }
  setAccountZoom(id, zoomFactor) {
    this.find(id);
    if (!Number.isFinite(Number(zoomFactor))) throw new Error('缩放比例无效。');
    const cleanZoom = clampZoomFactor(zoomFactor);
    const current = this.getAccountSettings(id);
    if (cleanZoom === current.zoomFactor) return this.workspace;
    const nextSettings = { ...this.workspace.accountSettings };
    if (!current.startUrl && cleanZoom === DEFAULT_ZOOM_FACTOR) delete nextSettings[id];
    else nextSettings[id] = { startUrl: current.startUrl, zoomFactor: cleanZoom };
    return this.commitWorkspace({ ...this.workspace, accountSettings: nextSettings });
  }
  setDensity(density) { if (!['compact', 'comfortable'].includes(density)) throw new Error('布局密度无效。'); this.commit({ ...this.state, density }); }
  setTheme(theme) {
    if (!isThemeId(theme)) throw new Error('主题无效，请选择列表中的主题。');
    if (theme !== this.theme) this.createAutomaticBackup();
    atomicWrite(this.preferencesFile, { downloadsPath: this.downloadsPath, theme });
    this.theme = theme;
  }
  setDownloadDirectory(directory) {
    if (typeof directory !== 'string' || !path.isAbsolute(directory)) throw new Error('下载目录必须是绝对路径。');
    if (directory !== this.downloadsPath) this.createAutomaticBackup();
    fs.mkdirSync(directory, { recursive: true });
    atomicWrite(this.preferencesFile, { downloadsPath: directory, theme: this.theme });
    this.downloadsPath = directory;
  }
  saveDownloads() { atomicWrite(this.downloadsFile, this.downloads.slice(0, 1000)); }
  removeDownload(id) {
    const valid = requireDownloadId(id);
    const index = this.downloads.findIndex(item => item.id === valid);
    if (index === -1) throw new Error('下载记录不存在。');
    if (this.downloads[index].state === 'progressing' || this.downloads[index].canResume === true) throw new Error('请先结束正在进行或可续传的下载，再移除记录。');
    const previous = this.downloads;
    this.downloads = previous.filter(item => item.id !== valid);
    try { this.saveDownloads(); } catch (error) { this.downloads = previous; throw error; }
    return this.downloads;
  }
  clearDownloads(predicate) {
    const previous = this.downloads;
    const next = previous.filter(item => item.state === 'progressing' || item.canResume === true || !predicate(item));
    const removed = previous.length - next.length;
    if (removed === 0) return 0;
    this.downloads = next;
    try { this.saveDownloads(); } catch (error) { this.downloads = previous; throw error; }
    return removed;
  }
}
module.exports = {
  GROUPS, COLORS, ACCOUNT_ID, DOWNLOAD_ID,
  MAX_ACTIVE_VIEW_OPTIONS, DEFAULT_MAX_ACTIVE_VIEWS, SORT_ORDERS, BACKUP_FORMAT, BACKUP_VERSION, MAX_BACKUP_BYTES,
  MIN_SPLIT_RATIO, MAX_SPLIT_RATIO, DEFAULT_SPLIT_RATIO,
  MIN_ZOOM_FACTOR, MAX_ZOOM_FACTOR, DEFAULT_ZOOM_FACTOR,
  MIN_WINDOW_WIDTH, MIN_WINDOW_HEIGHT,
  DesktopStore, emptyState, emptyWorkspace, requireAccountId, requireDownloadId, partitionFor,
  cleanAccount, sanitizeState, sanitizeWorkspace, sanitizeWindowBounds,
  fitWindowBoundsToDisplays, clampSplitRatio, clampZoomFactor, normalizeStartUrl,
  atomicWrite, safeFilename, uniqueDownloadPath, isWebUrl, clampBounds,
  PRESET_ID, MAX_WORKSPACE_PRESETS,
};
