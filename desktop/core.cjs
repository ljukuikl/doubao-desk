'use strict';
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { DEFAULT_THEME, normalizeTheme, isThemeId } = require('../themes.js');

const GROUPS = ['常用', '工作', '个人'];
const COLORS = ['blue', 'peach', 'lilac', 'sage', 'rose', 'slate'];
const ACCOUNT_ID = /^acc-[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const DOWNLOAD_ID = /^dl-[a-f0-9-]{36}$/;
function emptyState() { return { version: 2, accounts: [], selectedAccountId: null, density: 'comfortable' }; }
function requireAccountId(id) {
  if (typeof id !== 'string' || !ACCOUNT_ID.test(id)) throw new Error('账号标识无效。');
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
  return { version: 2, accounts, selectedAccountId: accounts.some(a => a.id === data.selectedAccountId) ? data.selectedAccountId : (accounts[0]?.id ?? null), density: data.density === 'compact' ? 'compact' : 'comfortable' };
}
function atomicWrite(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const temporary = `${file}.${crypto.randomUUID()}.tmp`;
  let fd;
  try {
    fd = fs.openSync(temporary, 'wx', 0o600);
    fs.writeFileSync(fd, JSON.stringify(value, null, 2), 'utf8');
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
  constructor(directory, defaultDownloadsPath) {
    this.directory = directory;
    this.accountsFile = path.join(directory, 'accounts-v2.json');
    this.downloadsFile = path.join(directory, 'downloads-v1.json');
    this.preferencesFile = path.join(directory, 'preferences-v1.json');
    this.warnings = [];
    fs.mkdirSync(directory, { recursive: true });
    this.state = this.read(this.accountsFile, sanitizeState, emptyState());
    this.downloads = this.read(this.downloadsFile, data => {
      if (!Array.isArray(data)) throw new Error('下载记录格式无效。');
      return data.slice(0, 1000).filter(d => d && DOWNLOAD_ID.test(d.id) && ACCOUNT_ID.test(d.accountId) && typeof d.path === 'string' && path.isAbsolute(d.path) && typeof d.filename === 'string').map(d => ({ id: d.id, accountId: d.accountId, accountName: String(d.accountName || '').slice(0, 24), filename: safeFilename(d.filename), path: d.path, state: d.state === 'progressing' ? 'interrupted' : (['completed', 'cancelled', 'interrupted'].includes(d.state) ? d.state : 'interrupted'), receivedBytes: Math.max(0, Number(d.receivedBytes) || 0), totalBytes: Math.max(0, Number(d.totalBytes) || 0), startedAt: typeof d.startedAt === 'string' ? d.startedAt : '' }));
    }, []);
    const preferences = this.read(this.preferencesFile, data => {
      if (!data || typeof data.downloadsPath !== 'string' || !path.isAbsolute(data.downloadsPath)) throw new Error('下载路径无效。');
      return { downloadsPath: data.downloadsPath, theme: normalizeTheme(data.theme) };
    }, { downloadsPath: defaultDownloadsPath, theme: DEFAULT_THEME });
    this.downloadsPath = preferences.downloadsPath;
    this.theme = preferences.theme;
  }
  read(file, validate, fallback) {
    if (!fs.existsSync(file)) return fallback;
    try { return validate(JSON.parse(fs.readFileSync(file, 'utf8'))); }
    catch (error) {
      const backup = `${file}.invalid-${Date.now()}.bak`;
      fs.copyFileSync(file, backup);
      this.warnings.push(`发现不可读的数据文件，已备份到 ${backup}。${error.message}`);
      return fallback;
    }
  }
  commit(next) { const valid = sanitizeState(next); atomicWrite(this.accountsFile, valid); this.state = valid; return this.state; }
  find(id) { const valid = requireAccountId(id); const account = this.state.accounts.find(a => a.id === valid); if (!account) throw new Error('账号不存在，可能已移除。'); return account; }
  create(input) {
    if (this.state.accounts.length >= 200) throw new Error('最多可管理 200 个账号空间。');
    const account = cleanAccount(input, `acc-${crypto.randomUUID()}`);
    this.commit({ ...this.state, accounts: [...this.state.accounts, account], selectedAccountId: this.state.selectedAccountId || account.id });
    return account;
  }
  update(input) { const old = this.find(input?.id); const clean = cleanAccount({ ...old, ...input }, old.id); this.commit({ ...this.state, accounts: this.state.accounts.map(a => a.id === old.id ? clean : a) }); return clean; }
  remove(id) { this.find(id); const accounts = this.state.accounts.filter(a => a.id !== id); this.commit({ ...this.state, accounts, selectedAccountId: accounts.some(a => a.id === this.state.selectedAccountId) ? this.state.selectedAccountId : (accounts[0]?.id ?? null) }); }
  select(id) { this.find(id); this.commit({ ...this.state, selectedAccountId: id }); }
  setDensity(density) { if (!['compact', 'comfortable'].includes(density)) throw new Error('布局密度无效。'); this.commit({ ...this.state, density }); }
  setTheme(theme) { if (!isThemeId(theme)) throw new Error('主题无效，请选择列表中的主题。'); atomicWrite(this.preferencesFile, { downloadsPath: this.downloadsPath, theme }); this.theme = theme; }
  setDownloadDirectory(directory) { if (typeof directory !== 'string' || !path.isAbsolute(directory)) throw new Error('下载目录必须是绝对路径。'); fs.mkdirSync(directory, { recursive: true }); atomicWrite(this.preferencesFile, { downloadsPath: directory, theme: this.theme }); this.downloadsPath = directory; }
  saveDownloads() { atomicWrite(this.downloadsFile, this.downloads.slice(0, 1000)); }
}
module.exports = { GROUPS, COLORS, ACCOUNT_ID, DOWNLOAD_ID, DesktopStore, emptyState, requireAccountId, partitionFor, cleanAccount, sanitizeState, atomicWrite, safeFilename, uniqueDownloadPath, isWebUrl, clampBounds };
