(function (root) {
  'use strict';
  const GROUPS = ['常用', '工作', '个人'];
  const COLORS = ['blue', 'peach', 'lilac', 'sage', 'rose', 'slate'];
  const STORAGE_KEY = 'doubao-desk.prototype.v1';
  function createInitialState() {
    return { version: 1, selectedAccountId: 'demo-01', density: 'comfortable', sortOrder: 'pinned', accounts: [
      { id: 'demo-01', name: '日常灵感', group: '常用', note: '装下随手的想法，也装下生活里的小问题。', status: 'ready', color: 'blue', pinned: true },
      { id: 'demo-02', name: '工作助手', group: '工作', note: '文档、方案与工作沟通，留在专注的空间。', status: 'ready', color: 'peach', pinned: true },
      { id: 'demo-03', name: '内容创作', group: '工作', note: '从一个标题开始，慢慢长出新的故事。', status: 'ready', color: 'lilac', pinned: false },
      { id: 'demo-04', name: '学习笔记', group: '个人', note: '把不懂的问清楚，把学到的留下来。', status: 'ready', color: 'sage', pinned: false },
      { id: 'demo-05', name: '项目协作', group: '工作', note: '给下一个项目，预留一个独立的小天地。', status: 'signin', color: 'rose', pinned: false },
      { id: 'demo-06', name: '备用空间', group: '个人', note: '暂时留白，也是一种准备。', status: 'signin', color: 'slate', pinned: false }
    ] };
  }
  function sanitizeAccount(account) {
    if (!account || typeof account !== 'object') return null;
    const id = typeof account.id === 'string' ? account.id.trim().slice(0, 80) : '';
    const name = typeof account.name === 'string' ? account.name.trim().slice(0, 24) : '';
    if (!id || !name) return null;
    return { id, name, group: GROUPS.includes(account.group) ? account.group : '常用', note: typeof account.note === 'string' ? account.note.trim().slice(0, 80) : '', status: account.status === 'signin' ? 'signin' : 'ready', color: COLORS.includes(account.color) ? account.color : 'blue', pinned: account.pinned === true };
  }
  function loadState(raw) {
    try {
      const data = JSON.parse(raw);
      if (!data || data.version !== 1 || !Array.isArray(data.accounts)) return createInitialState();
      const seen = new Set();
      const accounts = data.accounts.slice(0, 200).map(sanitizeAccount).filter(account => {
        if (!account || seen.has(account.id)) return false;
        seen.add(account.id); return true;
      });
      return { version: 1, accounts, selectedAccountId: accounts.some(a => a.id === data.selectedAccountId) ? data.selectedAccountId : (accounts[0]?.id ?? null), density: data.density === 'compact' ? 'compact' : 'comfortable', sortOrder: ['pinned', 'recent', 'name', 'group'].includes(data.sortOrder) ? data.sortOrder : 'pinned' };
    } catch { return createInitialState(); }
  }
  function serializeState(state) { return JSON.stringify(loadState(JSON.stringify(state))); }
  function sortAccounts(accounts, order = 'pinned') {
    const validOrder = ['pinned', 'recent', 'name', 'group'].includes(order) ? order : 'pinned';
    return [...accounts].sort((a, b) => {
      if (validOrder === 'recent') return (Date.parse(b.lastUsedAt || '') || 0) - (Date.parse(a.lastUsedAt || '') || 0) || Number(b.pinned) - Number(a.pinned);
      if (validOrder === 'name') return a.name.localeCompare(b.name, 'zh-CN') || Number(b.pinned) - Number(a.pinned);
      if (validOrder === 'group') return a.group.localeCompare(b.group, 'zh-CN') || Number(b.pinned) - Number(a.pinned) || a.name.localeCompare(b.name, 'zh-CN');
      return Number(b.pinned) - Number(a.pinned);
    });
  }
  function filterAccounts(accounts, query = '', group = '全部', order = 'pinned') {
    const needle = String(query).trim().toLocaleLowerCase();
    return sortAccounts(accounts.filter(account => (group === '全部' || account.group === group) && (!needle || `${account.name} ${account.note} ${account.group}`.toLocaleLowerCase().includes(needle))), order);
  }
  function upsertAccount(state, account) {
    const clean = sanitizeAccount(account);
    if (!clean) throw new Error('请输入有效的账号名称。');
    const exists = state.accounts.some(a => a.id === clean.id);
    if (!exists && state.accounts.length >= 200) throw new Error('本原型最多保留 200 个演示账号。');
    return { ...state, selectedAccountId: state.selectedAccountId || clean.id, accounts: exists ? state.accounts.map(a => a.id === clean.id ? clean : a) : [...state.accounts, clean] };
  }
  function removeAccount(state, id) {
    const accounts = state.accounts.filter(a => a.id !== id);
    return { ...state, accounts, selectedAccountId: accounts.some(a => a.id === state.selectedAccountId) ? state.selectedAccountId : (accounts[0]?.id ?? null) };
  }
  const api = { GROUPS, COLORS, STORAGE_KEY, createInitialState, sanitizeAccount, loadState, serializeState, sortAccounts, filterAccounts, upsertAccount, removeAccount };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.PrototypeModel = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
