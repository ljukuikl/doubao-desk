(function () {
  'use strict';
  const M = window.PrototypeModel;
  const $ = id => document.getElementById(id);
  const esc = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
  const icon = name => `<svg class="icon" aria-hidden="true"><use href="#i-${name}"/></svg>`;
  const T = window.DeskThemes;
  const motion = window.DeskMotion.createMotion(window, document);
  window.addEventListener('beforeunload', () => motion.dispose(), { once: true });
  const themePicker = $('theme-picker');
  let currentTheme = T.normalizeTheme(document.documentElement.dataset.theme);
  let themeSaving = false;
  let themeReady = !window.doubaoDesktop;
  $('theme-options').innerHTML = T.THEMES.map(theme => `<label class="theme-option" data-theme-option="${theme.id}"><input type="radio" name="desk-theme" value="${theme.id}" aria-describedby="theme-description-${theme.id}"><span class="theme-swatch theme-swatch-${theme.id}" aria-hidden="true"><i></i><b></b></span><span class="theme-option-copy"><strong>${esc(theme.name)}</strong><small id="theme-description-${theme.id}">${esc(theme.description)}</small></span></label>`).join('');
  function renderTheme(value) {
    const nextTheme = T.normalizeTheme(value);
    const apply = () => { currentTheme = T.applyTheme(nextTheme); };
    if (nextTheme !== currentTheme && themeReady && themeSaving) motion.changeTheme(apply);
    else apply();
    $('current-theme-label').textContent = T.getTheme(currentTheme).name;
    themePicker.querySelectorAll('input[name="desk-theme"]').forEach(input => { input.checked = input.value === currentTheme; });
    themePicker.disabled = !themeReady || themeSaving;
  }
  function themeStatus(message, state = '') {
    $('theme-save-status').textContent = message;
    $('theme-save-status').dataset.state = state;
  }
  function bindThemePicker(saveTheme) {
    themePicker.addEventListener('change', async event => {
      const id = event.target.value;
      if (!event.target.matches('input[name="desk-theme"]')) return;
      if (themeSaving || !themeReady || !T.isThemeId(id) || id === currentTheme) { renderTheme(currentTheme); return; }
      const previous = currentTheme;
      const restoreFocus = document.activeElement === event.target;
      themeSaving = true;
      themePicker.disabled = true;
      themePicker.setAttribute('aria-busy', 'true');
      themeStatus('正在保存主题…');
      try {
        await saveTheme(id);
        renderTheme(id);
        themeStatus(`已切换为「${T.getTheme(id).name}」，下次启动仍会保留。`, 'success');
      } catch (error) {
        renderTheme(previous);
        themeStatus(`主题保存失败，已保留「${T.getTheme(previous).name}」。${error?.message || '请重试。'}`, 'error');
      } finally {
        themeSaving = false;
        themePicker.disabled = !themeReady;
        themePicker.removeAttribute('aria-busy');
        if (restoreFocus) themePicker.querySelector('input:checked')?.focus({ preventScroll: true });
      }
    });
  }
  renderTheme(currentTheme);
  function createQuickSwitcher({ getAccounts, getSelectedId, getPhaseLabel, openDialog, closeDialog, onSelectAccount, onNavigate, onAddAccount, extraPages = [] }) {
    const dialog = $('quick-switcher');
    const input = $('quick-switch-input');
    const list = $('quick-switch-list');
    let activeIndex = 0;
    let items = [];
    const navEntries = [
      { id: 'overview', label: '账号总览', hint: '管理全部账号空间', icon: 'grid' },
      ...extraPages,
      { id: 'workspace', label: '网页工作台', hint: '进入当前账号网页', icon: 'chat' },
      { id: 'downloads', label: '下载中心', hint: '查看按账号归档的文件', icon: 'download' },
      { id: 'settings', label: '偏好设置', hint: '主题外观与本机目录', icon: 'settings' },
    ];
    function buildItems(rawQuery) {
      const q = String(rawQuery || '').trim().toLocaleLowerCase();
      const sortedAccounts = M.filterAccounts(getAccounts());
      const accountItems = [];
      sortedAccounts.forEach((account, index) => {
        const hay = `${account.name} ${account.group} ${account.note || ''}`.toLocaleLowerCase();
        if (q && !hay.includes(q)) return;
        accountItems.push({
          kind: 'account',
          account,
          shortcut: index < 9 ? `Ctrl+${index + 1}` : '',
          selected: account.id === getSelectedId(),
          subtitle: `${account.group}${getPhaseLabel ? ` · ${getPhaseLabel(account.id)}` : ''}${account.note ? ` · ${account.note}` : ''}`,
        });
      });
      const actionItems = navEntries
        .filter(entry => !q || `${entry.label} ${entry.hint} ${entry.id}`.toLocaleLowerCase().includes(q))
        .map(entry => ({ kind: 'page', ...entry }));
      if (!q || '新建账号 添加账号 创建空间 add new'.includes(q)) {
        actionItems.push({ kind: 'add', id: 'add', label: '新建账号', hint: '创建新的独立本机空间', icon: 'plus' });
      }
      return { accountItems, actionItems };
    }
    function renderList() {
      const { accountItems, actionItems } = buildItems(input.value);
      items = [...accountItems, ...actionItems];
      if (!items.length) {
        activeIndex = -1;
        list.innerHTML = '<div class="quick-switch-empty">没有匹配的账号或页面，换个关键词试试。</div>';
        return;
      }
      if (activeIndex < 0 || activeIndex >= items.length) activeIndex = 0;
      const chunks = [];
      let index = 0;
      if (accountItems.length) {
        chunks.push('<div class="quick-switch-section">账号空间</div>');
        for (const item of accountItems) {
          const i = index++;
          const acc = item.account;
          const badge = item.selected ? '当前' : '';
          chunks.push(`<button type="button" class="quick-switch-item ${i === activeIndex ? 'active' : ''}" role="option" aria-selected="${i === activeIndex}" data-quick-index="${i}"><span class="avatar avatar-${esc(acc.color)}" aria-hidden="true">${esc(Array.from(acc.name)[0])}</span><span class="quick-switch-copy"><strong>${esc(acc.name)}</strong><small>${esc(item.subtitle)}</small></span><span class="quick-switch-meta">${badge ? `<span>${badge}</span>` : ''}${item.shortcut ? `<kbd>${item.shortcut}</kbd>` : ''}</span></button>`);
        }
      }
      if (actionItems.length) {
        chunks.push('<div class="quick-switch-section">页面与操作</div>');
        for (const item of actionItems) {
          const i = index++;
          chunks.push(`<button type="button" class="quick-switch-item ${i === activeIndex ? 'active' : ''}" role="option" aria-selected="${i === activeIndex}" data-quick-index="${i}">${icon(item.icon)}<span class="quick-switch-copy"><strong>${esc(item.label)}</strong><small>${esc(item.hint)}</small></span></button>`);
        }
      }
      list.innerHTML = chunks.join('');
    }
    function move(delta) {
      if (!items.length) return;
      activeIndex = (activeIndex + delta + items.length) % items.length;
      list.querySelectorAll('.quick-switch-item').forEach((node, idx) => {
        const active = idx === activeIndex;
        node.classList.toggle('active', active);
        node.setAttribute('aria-selected', String(active));
        if (active) node.scrollIntoView({ block: 'nearest' });
      });
    }
    async function activate(index) {
      const item = items[index];
      if (!item || dialog.classList.contains('is-closing')) return;
      await closeDialog(dialog);
      if (item.kind === 'account') await onSelectAccount(item.account.id);
      else if (item.kind === 'page') onNavigate(item.id);
      else if (item.kind === 'add') await onAddAccount();
    }
    input.addEventListener('input', () => { activeIndex = 0; renderList(); });
    input.addEventListener('keydown', event => {
      if (event.key === 'ArrowDown') { event.preventDefault(); move(1); }
      else if (event.key === 'ArrowUp') { event.preventDefault(); move(-1); }
      else if (event.key === 'Enter') { event.preventDefault(); activate(activeIndex); }
    });
    list.addEventListener('click', event => {
      const button = event.target.closest('[data-quick-index]');
      if (!button) return;
      activate(Number(button.dataset.quickIndex));
    });
    return {
      async open() {
        if (dialog.open) { await closeDialog(dialog); return; }
        if (document.querySelector('dialog[open]')) return;
        input.value = '';
        activeIndex = 0;
        renderList();
        const opened = await openDialog(dialog);
        if (opened !== false) input.focus();
      },
    };
  }
  // Desktop data belongs to the main process. Never read or migrate demo storage here.
  if (window.doubaoDesktop) { startDesktop(window.doubaoDesktop); return; }
  document.body.classList.add('studio-ui');
  bindThemePicker(id => { localStorage.setItem(T.STORAGE_KEY, id); });
  let storageAvailable = true;
  let raw = null;
  try { raw = localStorage.getItem(M.STORAGE_KEY); } catch { storageAvailable = false; }
  let state = M.loadState(raw);
  let activeGroup = '全部';
  let query = '';
  let listView = true;
  let toastTimer;
  let confirmation = null;
  const pageNames = { overview: '账号总览', workspace: '网页工作台', downloads: '下载中心', settings: '偏好设置' };

  function toast(message) {
    clearTimeout(toastTimer);
    $('toast').textContent = message;
    $('toast').hidden = false;
    toastTimer = setTimeout(() => { $('toast').hidden = true; }, 3200);
  }
  function save() {
    try { localStorage.setItem(M.STORAGE_KEY, M.serializeState(state)); storageAvailable = true; }
    catch { storageAvailable = false; toast('浏览器无法保存数据，本轮修改仅在当前页面有效。'); }
    $('storage-status').textContent = storageAvailable ? '浏览器本地存储' : '仅当前页面有效';
  }
  function avatar(account) { return `<span class="avatar avatar-${esc(account.color)}" aria-hidden="true">${esc(Array.from(account.name)[0])}</span>`; }
  function accountCard(account) {
    const id = esc(account.id);
    return `<article class="account-card" data-account-id="${id}"><div class="card-top">${avatar(account)}<div class="account-name-wrap"><h3 class="account-name" title="${esc(account.name)}">${esc(account.name)}</h3><div class="account-status ${account.status === 'signin' ? 'signin' : ''}"><span class="status-dot"></span>${account.status === 'signin' ? '待登录' : '可用'} · 演示</div></div><div class="account-actions"><button class="icon-button pin-button ${account.pinned ? 'pinned' : ''}" data-action="pin" data-id="${id}" aria-label="${account.pinned ? '取消置顶' : '置顶'}：${esc(account.name)}" aria-pressed="${account.pinned}" title="${account.pinned ? '取消置顶' : '置顶'}">${icon('star')}</button><details class="card-menu"><summary class="icon-button" aria-label="${esc(account.name)}的更多操作">${icon('more')}</summary><div class="menu-content"><button data-action="edit" data-id="${id}">${icon('edit')}编辑演示账号</button><button data-action="delete" data-id="${id}" class="danger-text">${icon('trash')}移除演示账号</button></div></details></div></div><p class="card-note">${esc(account.note || '还没有备注，给这个空间添一点说明吧。')}</p><div class="card-bottom"><span class="group-tag">${icon('folder')}${esc(account.group)}</span><button class="open-account" data-action="open" data-id="${id}" aria-label="打开${esc(account.name)}的工作台预览">打开预览${icon('arrow')}</button></div></article>`;
  }
  function renderFilters() {
    $('group-filters').innerHTML = ['全部', ...M.GROUPS].map(group => {
      const count = group === '全部' ? state.accounts.length : state.accounts.filter(a => a.group === group).length;
      return `<button class="filter-tab ${group === activeGroup ? 'active' : ''}" data-action="filter" data-group="${group}" aria-pressed="${group === activeGroup}">${group}<span>${count}</span></button>`;
    }).join('');
  }
  function renderCards() {
    const accounts = M.filterAccounts(state.accounts, query, activeGroup, state.sortOrder);
    $('page-overview').dataset.sortOrder = state.sortOrder;
    if ($('account-sort-order')) $('account-sort-order').value = state.sortOrder;
    $('account-grid').classList.toggle('list-view', listView);
    $('account-grid').classList.toggle('compact', state.density === 'compact');
    $('result-count').textContent = accounts.length;
    $('account-grid').innerHTML = accounts.length ? accounts.map(accountCard).join('') : `<div class="no-results">${icon('search')}<h3>${state.accounts.length ? '没有找到匹配的账号' : '你的第一个空间，从这里开始'}</h3><p>${state.accounts.length ? '试试其他关键词，或切换账号分组。' : '新建一个演示账号，预览管理与切换体验。'}</p><button class="button button-secondary button-small" data-action="${state.accounts.length ? 'clear-filter' : 'add'}">${state.accounts.length ? '清除筛选' : '新建演示账号'}</button></div>`;
    document.querySelector('[data-action="view-grid"]').setAttribute('aria-pressed', String(!listView));
    document.querySelector('[data-action="view-grid"]').classList.toggle('selected', !listView);
    document.querySelector('[data-action="view-list"]').setAttribute('aria-pressed', String(listView));
    document.querySelector('[data-action="view-list"]').classList.toggle('selected', listView);
  }
  function renderWorkspace() {
    const accounts = M.filterAccounts(state.accounts);
    $('workspace-accounts').innerHTML = accounts.length ? accounts.map(account => `<button class="rail-account ${state.selectedAccountId === account.id ? 'selected' : ''}" data-action="select-account" data-id="${esc(account.id)}" aria-pressed="${state.selectedAccountId === account.id}">${avatar(account)}<span><strong>${esc(account.name)}</strong><small>${esc(account.group)} · 演示账号</small></span></button>`).join('') : '<p class="rail-empty">还没有演示账号，点击上方加号添加。</p>';
    const current = state.accounts.find(account => account.id === state.selectedAccountId);
    $('current-account').innerHTML = current ? `<span class="current-account-name">${avatar(current)}${esc(current.name)}</span>` : '<span class="current-account-name">尚未选择账号</span>';
  }
  function render() {
    $('nav-count').textContent = state.accounts.length;
    $('stat-total').textContent = state.accounts.length;
    $('stat-ready').textContent = state.accounts.filter(a => a.status === 'ready').length;
    $('stat-groups').textContent = new Set(state.accounts.map(a => a.group)).size;
    renderFilters(); renderCards(); renderWorkspace();
    ['comfortable', 'compact'].forEach(density => {
      const button = document.querySelector(`[data-action="density-${density}"]`);
      button.classList.toggle('selected', state.density === density);
      button.setAttribute('aria-pressed', String(state.density === density));
    });
    $('storage-status').textContent = storageAvailable ? '浏览器本地存储' : '仅当前页面有效';
  }
  function navigate() {
    const requested = location.hash.slice(1);
    const page = Object.hasOwn(pageNames, requested) ? requested : 'overview';
    Object.keys(pageNames).forEach(name => { $(`page-${name}`).hidden = page !== name; });
    document.querySelectorAll('.nav-item').forEach(link => {
      const active = link.dataset.page === page;
      link.classList.toggle('active', active);
      if (active) link.setAttribute('aria-current', 'page'); else link.removeAttribute('aria-current');
    });
    $('breadcrumb').textContent = pageNames[page];
    document.title = `${pageNames[page]} · 豆包工作台原型`;
    motion.page($(`page-${page}`));
  }
  function openAccountDialog(id) {
    document.querySelectorAll('.card-menu[open]').forEach(menu => menu.removeAttribute('open'));
    const account = state.accounts.find(a => a.id === id);
    $('account-form').reset();
    $('form-error').textContent = '';
    $('edit-id').value = account?.id ?? '';
    $('form-name').value = account?.name ?? '';
    $('form-group').value = account?.group ?? (M.GROUPS.includes(activeGroup) ? activeGroup : '常用');
    $('form-status').value = account?.status ?? 'ready';
    $('form-note').value = account?.note ?? '';
    $('account-dialog-title').textContent = account ? '编辑演示账号' : '新建演示账号';
    motion.openDialog($('account-dialog'));
    $('form-name').focus();
  }
  function showInfo(title, body, action) {
    confirmation = action || null;
    $('info-title').textContent = title;
    $('info-body').innerHTML = body;
    $('info-actions').innerHTML = action ? '<button class="button button-secondary" data-action="close-dialog">取消</button><button class="button button-primary" data-action="confirm">确认</button>' : '<button class="button button-primary" data-action="close-dialog">知道了</button>';
    motion.openDialog($('info-dialog'));
  }
  function showAbout() {
    showInfo('把界面先做好，再连接真实能力', '<p><strong>五种主题 · 可随时切换。</strong>这是本地交互原型，非豆包官方产品。</p><h3>现在可以体验</h3><ul><li>账号卡片 / 列表、搜索、分组筛选与置顶。</li><li>添加、编辑、移除演示账号，以及工作台账号切换。</li><li>浏览器本地保存、主题和卡片密度切换。</li></ul><h3>尚未实现</h3><p>真实账号登录、独立浏览器会话、豆包网页加载、上传下载、EXE 打包。界面中的状态均为演示，不代表已登录。</p><p>所有资源随页面提供，不需要外部字体或 CDN。</p>');
  }
  const browserQuickSwitcher = createQuickSwitcher({
    getAccounts: () => state.accounts,
    getSelectedId: () => state.selectedAccountId,
    getPhaseLabel: id => {
      const acc = state.accounts.find(item => item.id === id);
      return acc?.status === 'signin' ? '待登录' : '可用';
    },
    openDialog: dialog => { motion.openDialog(dialog); return true; },
    closeDialog: dialog => motion.closeDialog(dialog),
    onSelectAccount: id => { state = { ...state, selectedAccountId: id }; save(); renderWorkspace(); location.hash = 'workspace'; },
    onNavigate: page => { location.hash = page; },
    onAddAccount: () => openAccountDialog(),
  });

  document.addEventListener('click', event => {
    const target = event.target.closest('[data-action]');
    if (!target) { document.querySelectorAll('.card-menu[open]').forEach(menu => { if (!menu.contains(event.target)) menu.removeAttribute('open'); }); return; }
    if (target.closest('dialog.is-closing')) return;
    const { action, id } = target.dataset;
    const account = state.accounts.find(a => a.id === id);
    switch (action) {
      case 'add': openAccountDialog(); break;
      case 'edit': if (account) openAccountDialog(id); break;
      case 'pin': if (account) { state = M.upsertAccount(state, { ...account, pinned: !account.pinned }); save(); render(); } break;
      case 'open':
      case 'select-account': if (account) { state = { ...state, selectedAccountId: id }; save(); renderWorkspace(); if (action === 'open') location.hash = 'workspace'; } break;
      case 'filter': activeGroup = target.dataset.group; renderFilters(); renderCards(); motion.refresh($('account-grid')); break;
      case 'clear-filter': activeGroup = '全部'; query = ''; $('account-search').value = ''; renderFilters(); renderCards(); motion.refresh($('account-grid')); break;
      case 'view-grid': listView = false; renderCards(); motion.refresh($('account-grid')); break;
      case 'view-list': listView = true; renderCards(); motion.refresh($('account-grid')); break;
      case 'go-workspace': location.hash = 'workspace'; break;
      case 'density-comfortable':
      case 'density-compact': state = { ...state, density: action.replace('density-', '') }; save(); render(); toast('卡片密度已更新，可回账号总览查看。'); break;
      case 'about': showAbout(); break;
      case 'open-quick-switch': browserQuickSwitcher.open(); break;
      case 'delete':
        if (account) showInfo('移除这个演示账号？', `<p>将移除「${esc(account.name)}」的原型资料。</p><p>这里只操作演示数据，不会退出、注销或删除任何真实豆包账号。</p>`, () => { state = M.removeAccount(state, id); save(); render(); toast('演示账号已移除。'); });
        break;
      case 'reset': showInfo('恢复最初的演示数据？', '<p>你添加和修改的演示账号将被清除，恢复为最初的六个示例；卡片密度也会恢复。</p><p>此操作不影响任何真实豆包账号。</p>', () => { state = M.createInitialState(); query = ''; activeGroup = '全部'; $('account-search').value = ''; save(); render(); toast('已恢复初始演示。'); }); break;
      case 'confirm': { const callback = confirmation; confirmation = null; motion.closeDialog($('info-dialog')); if (callback) callback(); break; }
      case 'close-dialog': motion.closeDialog(target.closest('dialog')); confirmation = null; break;
    }
  });
  $('account-search').addEventListener('input', event => { query = event.target.value; renderCards(); });
  $('account-sort-order').addEventListener('change', event => {
    if (!['pinned', 'recent', 'name', 'group'].includes(event.target.value)) return;
    state = { ...state, sortOrder: event.target.value };
    save(); renderCards();
  });
  $('account-form').addEventListener('submit', event => {
    event.preventDefault();
    if ($('account-dialog').classList.contains('is-closing')) return;
    const name = $('form-name').value.trim();
    if (!name) { $('form-error').textContent = '账号名称不能只包含空格。'; $('form-name').focus(); return; }
    const old = state.accounts.find(a => a.id === $('edit-id').value);
    const id = old?.id || `demo-${globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`}`;
    try {
      state = M.upsertAccount(state, { id, name, group: $('form-group').value, note: $('form-note').value, status: $('form-status').value, color: old?.color ?? M.COLORS[state.accounts.length % M.COLORS.length], pinned: old?.pinned ?? false });
      if (!old) { query = ''; activeGroup = '全部'; $('account-search').value = ''; }
      save(); render(); motion.closeDialog($('account-dialog')); toast(old ? '演示账号已更新。' : '演示账号已创建，尚未连接真实登录。');
    } catch (error) { $('form-error').textContent = error.message; }
  });
  document.addEventListener('keydown', event => {
    if ((event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey && event.key.toLowerCase() === 'k') { event.preventDefault(); browserQuickSwitcher.open(); return; }
    if (event.key === '/' && !event.ctrlKey && !event.metaKey && !event.altKey && !document.querySelector('dialog[open]') && !/INPUT|TEXTAREA|SELECT/.test(event.target.tagName) && !$('page-overview').hidden) { event.preventDefault(); $('account-search').focus(); }
    if (event.key === 'Escape') document.querySelectorAll('.card-menu[open]').forEach(menu => menu.removeAttribute('open'));
  });
  $('info-dialog').addEventListener('close', () => { confirmation = null; });
  document.querySelectorAll('dialog').forEach(dialog => dialog.addEventListener('cancel', event => {
    event.preventDefault();
    motion.closeDialog(dialog);
  }));
  window.addEventListener('hashchange', navigate);
  // The shell is restyled before the first populated frame is painted.
  render(); navigate();

  function startDesktop(bridge) {
    const pages = { overview: '账号总览', health: '空间状态', workspace: '网页工作台', downloads: '下载中心', settings: '偏好设置' };
    const phaseLabels = { idle: '尚未打开', loading: '页面加载中', loaded: '页面已加载', error: '加载失败' };
    const emptyWorkspace = () => ({ version: 1, splitEnabled: false, secondaryAccountId: null, splitRatio: 0.5, maxActiveViews: 3, windowBounds: null, accountSettings: {}, presets: [], activeViewIds: [] });
    let snapshot = { state: { version: 2, accounts: [], selectedAccountId: null, density: 'comfortable', sortOrder: 'pinned' }, runtime: {}, downloads: [], workspace: emptyWorkspace(), app: {} };
    let ready = false;
    let readError = '';
    let fetching = false;
    let revision = 0;
    let group = '全部';
    let search = '';
    let useList = true;
    let notificationTimer;
    let confirmAction = null;
    let saving = false;
    let confirming = false;
    let modalPending = false;
    let switching = false;
    let accountSelectionQueue = Promise.resolve();
    let accountSelectionGeneration = 0;
    let suspended = 0;
    let frame = 0;
    let disposed = false;
    let unsubscribe = null;
    let accountSignature = '';
    let railSignature = '';
    let workspaceSignature = '';
    let accountSelectorSignature = '';
    let downloadSignature = '';
    let settingsSignature = '';
    let accountRailVisible = false;
    let workspaceTransitioning = false;
    let navigationGeneration = 0;
    let draggingSplit = false;
    let draftSplitRatio = null;
    let downloadAccountFilter = 'all';
    let downloadStateFilter = 'all';
    let downloadSearch = '';
    let pendingDownloads = new Set();
    let unsubscribeShortcut = null;
    const pending = new Set();
    const canvas = $('primary-web-canvas') || document.querySelector('.web-canvas');
    const secondaryCanvas = $('secondary-web-canvas');

    const accounts = () => snapshot.state.accounts;
    const workspace = () => snapshot.workspace || emptyWorkspace();
    const selected = () => accounts().find(account => account.id === snapshot.state.selectedAccountId);
    const secondary = () => accounts().find(account => account.id === workspace().secondaryAccountId);
    const isSplitActive = () => Boolean(workspace().splitEnabled && accounts().length >= 2 && selected() && secondary() && selected().id !== secondary().id);
    const runtime = id => snapshot.runtime?.[id] || {};
    const phase = id => Object.hasOwn(phaseLabels, runtime(id).phase) ? runtime(id).phase : 'idle';
    const isHibernated = id => Boolean(runtime(id).hibernated);
    const activeViews = () => new Set(workspace().activeViewIds || []);
    const accountSettings = id => workspace().accountSettings?.[id] || { startUrl: '', zoomFactor: 1 };
    const paneAccount = pane => pane === 'secondary' ? secondary() : selected();
    const groups = () => [...new Set([...M.GROUPS, ...accounts().map(account => account.group)])];

    function notify(message) {
      clearTimeout(notificationTimer);
      $('toast').textContent = message;
      $('toast').hidden = false;
      notificationTimer = setTimeout(() => { $('toast').hidden = true; }, 4200);
    }
    function report(error) { if (!disposed) notify(error?.message || String(error || '操作未完成，请重试。')); }
    async function call(method, ...args) {
      if (typeof bridge[method] !== 'function') throw new Error(`桌面接口不可用：${method}。请重新启动应用。`);
      return bridge[method](...args);
    }
    async function persist(method, ...args) { acceptSnapshot(await call(method, ...args)); }
    function layoutSyncKey() {
      const ws = workspace();
      const primaryId = snapshot.state.selectedAccountId;
      const secondaryId = ws.secondaryAccountId;
      return JSON.stringify([
        primaryId,
        phase(primaryId) === 'error',
        isHibernated(primaryId),
        ws.splitEnabled,
        secondaryId,
        phase(secondaryId) === 'error',
        isHibernated(secondaryId),
        ws.splitRatio,
      ]);
    }
    function acceptSnapshot(next) {
      if (!next || next.state?.version !== 2 || !Array.isArray(next.state.accounts)) throw new Error('无法读取桌面账号数据，请重试。');
      if (disposed) return;
      const resumeWorkspace = !ready && !location.hash && next.state.accounts.some(account => account.id === next.state.selectedAccountId);
      const previousSyncKey = layoutSyncKey();
      snapshot = { ...next, workspace: next.workspace || emptyWorkspace() };
      ready = true;
      readError = '';
      revision += 1;
      renderDesktop();
      // Existing users return to the actual working page, not another mostly
      // empty management screen. Explicit navigation and first-run stay intact.
      if (resumeWorkspace) location.replace('#workspace');
      // Runtime/download events need not resend identical native bounds.
      if (previousSyncKey !== layoutSyncKey()) scheduleWorkspace();
    }

    // Coalesce layout events and serialize native operations. A stale queued show
    // cannot bring the view back over a dialog or a newer account selection.
    let workspaceQueue = Promise.resolve();
    let workspaceRequest = workspaceQueue;
    let workspaceKey = null;
    let workspaceGeneration = 0;
    function measureCanvas(element) {
      if (!element) return null;
      const rect = element.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0 || rect.bottom <= 0 || rect.right <= 0 || rect.top >= innerHeight || rect.left >= innerWidth) return null;
      return { x: rect.x, y: rect.y, width: rect.width, height: rect.height };
    }
    function workspacePayload() {
      if (!ready || disposed || modalPending || switching || suspended || workspaceTransitioning || draggingSplit || document.hidden || $('page-workspace').hidden || document.querySelector('dialog[open]')) return null;
      const panes = [];
      const primary = selected();
      if (primary && phase(primary.id) !== 'error' && !isHibernated(primary.id)) {
        const bounds = measureCanvas(canvas);
        if (bounds) panes.push({ accountId: primary.id, bounds });
      }
      if (isSplitActive()) {
        const second = secondary();
        if (second && second.id !== primary?.id && phase(second.id) !== 'error' && !isHibernated(second.id)) {
          const bounds = measureCanvas(secondaryCanvas);
          if (bounds) panes.push({ accountId: second.id, bounds });
        }
      }
      if (!panes.length) return null;
      return { accountId: panes[0].accountId, bounds: panes[0].bounds, panes, visible: true };
    }
    function requestWorkspace(payload, force = false) {
      const key = payload ? JSON.stringify(payload) : 'hidden';
      if (!force && key === workspaceKey) return workspaceRequest;
      workspaceKey = key;
      const generation = ++workspaceGeneration;
      const task = workspaceQueue.then(async () => {
        // Hides are queue entries too: an obsolete hide must not run after a
        // newer show, especially when a modal closes during a navigation.
        if (disposed || generation !== workspaceGeneration) return;
        if (payload) {
          const live = workspacePayload();
          const samePanes = live && live.panes?.length === payload.panes?.length
            && live.panes.every((pane, index) => pane.accountId === payload.panes[index].accountId);
          if (!samePanes) {
            if (generation === workspaceGeneration) workspaceKey = null;
            return;
          }
        }
        if (payload) await call('showWorkspace', payload); else await call('hideWorkspace');
      });
      workspaceRequest = task.catch(error => {
        if (generation === workspaceGeneration) workspaceKey = null;
        throw error;
      });
      // Keep the queue usable after a rejection; every caller still sees its error.
      workspaceQueue = workspaceRequest.catch(() => {});
      return workspaceRequest;
    }
    function scheduleWorkspace() {
      if (frame || disposed) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        requestWorkspace(workspacePayload()).catch(report);
      });
    }
    async function withoutWorkspace(action) {
      suspended += 1;
      try { await requestWorkspace(null, true); return await action(); }
      finally { suspended -= 1; scheduleWorkspace(); }
    }
    async function showDialog(dialog) {
      if (modalPending || document.querySelector('dialog[open]')) return false;
      modalPending = true;
      try {
        // Wait for hiding (including any earlier show IPC) before entering top layer.
        await requestWorkspace(null, true);
        if (disposed) return false;
        motion.openDialog(dialog);
        return true;
      } finally { modalPending = false; scheduleWorkspace(); }
    }

    function statusText(id) {
      return isHibernated(id) ? '已休眠' : phaseLabels[phase(id)];
    }
    function statusClass(id) {
      return isHibernated(id) ? 'phase-hibernated' : `phase-${phase(id)}`;
    }
    function desktopCard(account) {
      const id = esc(account.id);
      const live = activeViews().has(account.id);
      return `<article class="account-card" data-account-id="${id}"><div class="card-top">${avatar(account)}<div class="account-name-wrap"><h3 class="account-name" title="${esc(account.name)}">${esc(account.name)}</h3><div class="account-status ${statusClass(account.id)}"><span class="status-dot"></span>${statusText(account.id)}</div></div><div class="account-actions"><button class="icon-button pin-button ${account.pinned ? 'pinned' : ''}" data-action="pin" data-id="${id}" aria-label="${account.pinned ? '取消置顶' : '置顶'}：${esc(account.name)}" aria-pressed="${!!account.pinned}" title="${account.pinned ? '取消置顶' : '置顶'}">${icon('star')}</button><details class="card-menu"><summary class="icon-button" aria-label="${esc(account.name)}的更多操作">${icon('more')}</summary><div class="menu-content"><button data-action="edit" data-id="${id}">${icon('edit')}编辑账号</button><button data-action="hibernate-account" data-id="${id}" ${live ? '' : 'disabled'}>${icon('sleep')}休眠释放内存</button><button data-action="clear-account-data" data-id="${id}">${icon('lock')}清除本机登录资料</button><button data-action="delete" data-id="${id}" class="danger-text">${icon('trash')}移除账号</button></div></details></div></div><p class="card-note" ${account.note ? '' : 'hidden'}>${esc(account.note || '')}</p><div class="card-bottom"><span class="group-tag">${icon('folder')}${esc(account.group)}</span><button class="open-account" data-action="open" data-id="${id}" aria-label="打开账号：${esc(account.name)}">打开账号${icon('arrow')}</button></div></article>`;
    }
    function renderDesktopFilters() {
      $('group-filters').innerHTML = ['全部', ...groups()].map(name => {
        const count = name === '全部' ? accounts().length : accounts().filter(account => account.group === name).length;
        return `<button class="filter-tab ${name === group ? 'active' : ''}" data-action="filter" data-group="${esc(name)}" aria-pressed="${name === group}">${esc(name)}<span>${count}</span></button>`;
      }).join('');
    }
    function shouldShowStartGuide() {
      try { return localStorage.getItem('doubao-desktop-guide-dismissed-v1') !== '1'; }
      catch { return true; }
    }
    function renderDesktopCards() {
      const filtered = M.filterAccounts(accounts(), search, group, snapshot.state.sortOrder || 'pinned');
      $('account-grid').classList.toggle('list-view', useList);
      $('account-grid').classList.toggle('compact', snapshot.state.density === 'compact');
      $('page-overview').dataset.sortOrder = snapshot.state.sortOrder || 'pinned';
      const sortSelect = $('account-sort-order');
      if (sortSelect && sortSelect.value !== (snapshot.state.sortOrder || 'pinned')) sortSelect.value = snapshot.state.sortOrder || 'pinned';
      if (sortSelect) sortSelect.disabled = !ready;
      $('result-count').textContent = filtered.length;
      if (!ready) {
        $('account-grid').innerHTML = `<div class="no-results">${icon('layers')}<h3>${readError ? '暂时无法读取账号' : '正在读取本机账号'}</h3><p>${esc(readError || '仅加载桌面数据，不导入浏览器演示账号。')}</p>${readError ? '<button class="button button-secondary button-small" data-action="retry-state">重试读取</button>' : ''}</div>`;
      } else {
        $('account-grid').innerHTML = filtered.length ? filtered.map(desktopCard).join('') : !accounts().length && shouldShowStartGuide() ? `<section class="desktop-start-guide" id="desktop-start-guide"><span class="eyebrow">QUICK START</span><h2>欢迎使用豆包工作台</h2><p>先创建独立的本机空间，再打开豆包网页登录。空间不等于豆包账号，登录状态以网页为准。</p><ol class="start-guide-steps"><li><strong>新建账号空间</strong><span>填写一个便于识别的名称。</span></li><li><strong>打开账号网页</strong><span>每个空间拥有独立的网页登录资料。</span></li><li><strong>在网页内登录</strong><span>页面加载完成不代表已登录。</span></li></ol><div class="directory-actions"><button class="button button-primary" data-action="add">新建账号空间</button><button class="button button-secondary" data-action="start-guide">查看详细说明</button><button class="button button-secondary button-small" data-action="dismiss-start-guide">以后再说</button></div></section>` : `<div class="no-results">${icon(accounts().length ? 'search' : 'plus')}<h3>${accounts().length ? '没有找到匹配的账号' : '新建第一个账号空间'}</h3><p>${accounts().length ? '试试其他关键词，或切换账号分组。' : '创建后在豆包网页中登录，账号资料保存在本机。'}</p><button class="button button-secondary button-small" data-action="${accounts().length ? 'clear-filter' : 'add'}">${accounts().length ? '清除筛选' : '新建账号'}</button></div>`;
      }
      ['grid', 'list'].forEach(view => {
        const button = document.querySelector(`[data-action="view-${view}"]`);
        const active = useList === (view === 'list');
        button.classList.toggle('selected', active);
        button.setAttribute('aria-pressed', String(active));
      });
    }
    function renderPaneControls(paneName, account) {
      const isPrimary = paneName === 'primary';
      const meta = account ? runtime(account.id) : {};
      const settings = account ? accountSettings(account.id) : { startUrl: '', zoomFactor: 1 };
      const zoom = Number(settings.zoomFactor) || 1;
      const live = Boolean(account && activeViews().has(account.id));
      const hibernated = Boolean(account && isHibernated(account.id));
      const accountPhase = account ? phase(account.id) : 'idle';
      const root = isPrimary ? document.querySelector('.primary-pane') : $('secondary-pane');
      if (!root) return;
      const setDisabled = (action, disabled) => {
        root.querySelectorAll(`[data-action="${action}"][data-pane="${paneName}"]`).forEach(button => { button.disabled = disabled; });
      };
      setDisabled('nav-back', !ready || !account || !meta.canGoBack);
      setDisabled('nav-forward', !ready || !account || !meta.canGoForward);
      setDisabled('nav-home', !ready || !account);
      setDisabled('zoom-out', !ready || !account || zoom <= 0.751);
      setDisabled('zoom-in', !ready || !account || zoom >= 1.499);
      setDisabled('zoom-reset', !ready || !account);
      setDisabled('copy-url', !ready || !account || !(meta.url || settings.startUrl));
      setDisabled('hibernate-pane', !ready || !account || !live);
      setDisabled('reload-account', !ready || !account);
      setDisabled('open-account-window', !ready || !account);
      const zoomLabel = $(isPrimary ? 'primary-zoom-label' : 'secondary-zoom-label');
      if (zoomLabel) zoomLabel.textContent = `${Math.round(zoom * 100)}%`;
      const statusEl = $(isPrimary ? 'workspace-status' : 'secondary-status');
      if (statusEl) statusEl.textContent = account ? statusText(account.id) : '尚未打开';
      const titleEl = $(isPrimary ? 'workspace-fallback-title' : 'secondary-fallback-title');
      const descEl = $(isPrimary ? 'workspace-fallback-description' : 'secondary-fallback-description');
      const retryEl = $(isPrimary ? 'workspace-retry' : 'secondary-retry');
      const wakeEl = $(isPrimary ? 'workspace-wake' : 'secondary-wake');
      if (!account) {
        if (titleEl) titleEl.textContent = isPrimary ? '选择账号，打开独立空间' : '选择副屏账号';
        if (descEl) descEl.textContent = isPrimary ? '新建账号后即可在这里登录豆包。' : '在上方选择一个账号，即可与左侧并排使用。';
      } else if (hibernated) {
        if (titleEl) titleEl.textContent = `「${account.name}」已休眠`;
        if (descEl) descEl.textContent = '已关闭页面以释放内存，本机登录态仍保留。点击下方按钮随时唤醒。';
      } else if (accountPhase === 'error') {
        if (titleEl) titleEl.textContent = '页面加载失败，请重试';
        if (descEl) descEl.textContent = `${meta.error || '网页暂时无法打开。'} 请重试，或使用独立窗口。`;
      } else {
        if (titleEl) titleEl.textContent = phaseLabels[accountPhase];
        if (descEl) descEl.textContent = '正在打开豆包网页，登录状态以网页为准。';
      }
      if (retryEl) retryEl.hidden = !account || hibernated || accountPhase !== 'error';
      if (wakeEl) wakeEl.hidden = !account || !hibernated;
    }
    function renderDesktopRail() {
      const split = isSplitActive();
      const secondaryId = split ? secondary()?.id : null;
      $('workspace-accounts').innerHTML = accounts().length ? M.filterAccounts(accounts()).map(item => {
        const isPrimary = item.id === snapshot.state.selectedAccountId;
        const isSecond = item.id === secondaryId;
        const tag = isPrimary && split ? ' · 左屏' : isSecond ? ' · 右屏' : '';
        return `<button class="rail-account ${isPrimary ? 'selected' : ''}" data-action="select-account" data-id="${esc(item.id)}" aria-pressed="${isPrimary}">${avatar(item)}<span><strong>${esc(item.name)}</strong><small>${esc(item.group)} · ${statusText(item.id)}${tag}</small></span></button>`;
      }).join('') : '<p class="rail-empty">还没有账号，点击上方加号新建独立空间。</p>';
    }
    function renderDesktopWorkspace() {
      const account = selected();
      const secondAccount = secondary();
      const split = isSplitActive();
      const ratio = draftSplitRatio ?? workspace().splitRatio ?? 0.5;
      document.body.classList.toggle('workspace-split-open', split);
      $('workspace-panes').style.setProperty('--split-ratio', String(ratio));
      $('workspace-splitter').hidden = !split;
      $('secondary-pane').hidden = !split;
      $('workspace-splitter').setAttribute('aria-valuenow', String(Math.round(ratio * 100)));
      $('split-swap-button').hidden = !split;
      $('split-toggle-button').setAttribute('aria-pressed', String(split));
      $('split-toggle-button').disabled = !ready || accounts().length < 2;
      $('split-toggle-button').title = accounts().length < 2 ? '至少需要 2 个账号才能开启分屏双开' : (split ? '关闭分屏双开' : '开启左右分屏双开');
      const selectorKey = JSON.stringify(accounts().map(item => [item.id, item.name, item.group]));
      const selector = $('workspace-account-select');
      const secondarySelector = $('secondary-account-select');
      if (selectorKey !== accountSelectorSignature) {
        accountSelectorSignature = selectorKey;
        const options = accounts().length ? M.filterAccounts(accounts()).map(item => `<option value="${esc(item.id)}">${esc(item.name)} · ${esc(item.group)}</option>`).join('') : '<option value="">尚未创建账号</option>';
        selector.innerHTML = options;
        secondarySelector.innerHTML = options;
      }
      if (selector.value !== (account?.id || '')) selector.value = account?.id || '';
      selector.disabled = !ready || !account;
      selector.title = account ? `切换账号：${account.name}` : '请先新建账号';
      $('workspace-selected-avatar').innerHTML = account ? avatar(account) : icon('layers');
      $('workspace-create-account').hidden = !!account;
      if (secondarySelector.value !== (secondAccount?.id || '')) secondarySelector.value = secondAccount?.id || '';
      secondarySelector.disabled = !ready || !split || !secondAccount;
      secondarySelector.title = secondAccount ? `切换副屏账号：${secondAccount.name}` : '请先新建账号';
      $('secondary-selected-avatar').innerHTML = secondAccount ? avatar(secondAccount) : icon('layers');
      renderPaneControls('primary', account);
      renderPaneControls('secondary', secondAccount);
    }
    function formatBytes(value) {
      let bytes = Math.max(0, Number(value) || 0);
      const units = ['B', 'KB', 'MB', 'GB', 'TB'];
      let unit = 0;
      while (bytes >= 1024 && unit < units.length - 1) { bytes /= 1024; unit += 1; }
      return `${unit ? bytes.toFixed(1) : Math.floor(bytes)} ${units[unit]}`;
    }
    function renderDownloads() {
      const downloads = snapshot.downloads || [];
      const labels = { progressing: '下载中', completed: '已完成', cancelled: '已取消', interrupted: '已中断' };
      const container = $('desktop-downloads');
      $('downloads-count').textContent = `${downloads.length} 个真实下载`;
      if (!downloads.length) {
        downloadAccountFilter = 'all';
        downloadStateFilter = 'all';
        downloadSearch = '';
        container.innerHTML = `<div class="empty-panel"><span class="empty-illustration">${icon('download')}</span><div class="empty-copy"><h2>${ready ? '还没有下载记录' : readError ? '暂时无法读取下载记录' : '正在读取下载记录'}</h2><p>${ready ? '从豆包网页下载的文件会自动按账号归档。' : esc(readError || '正在读取本机记录。')}</p></div><button class="button button-secondary" data-action="${readError && !ready ? 'retry-state' : 'go-workspace'}">${readError && !ready ? '重试读取' : '打开网页工作台'}${icon('arrow')}</button></div>`;
        return;
      }
      if (!$('download-list-body')) {
        container.innerHTML = `<div class="download-toolbar"><div class="download-filters-stack"><div id="download-state-filters" class="filter-tabs" role="group" aria-label="按下载状态筛选"></div><div id="download-filters" class="filter-tabs" role="group" aria-label="按账号筛选下载"></div></div><div class="download-toolbar-right"><label class="search-field">${icon('search')}<input id="download-search" type="search" autocomplete="off" maxlength="100" placeholder="搜索文件名或账号" aria-label="搜索文件名或账号"></label><div id="download-clear-actions" class="download-item-actions"></div></div></div><div id="download-list-body"></div>`;
        $('download-search').addEventListener('input', event => { downloadSearch = event.target.value; renderDownloads(); });
      }
      const searchInput = $('download-search');
      if (searchInput && searchInput.value !== downloadSearch) searchInput.value = downloadSearch;
      const accountBuckets = new Map();
      for (const item of downloads) {
        const current = accountBuckets.get(item.accountId);
        if (current) current.count += 1;
        else accountBuckets.set(item.accountId, { id: item.accountId, name: item.accountName || '已移除的账号', count: 1 });
      }
      if (downloadAccountFilter !== 'all' && !accountBuckets.has(downloadAccountFilter)) downloadAccountFilter = 'all';
      const accountIds = new Set(accounts().map(account => account.id));
      const needsAttention = item => ['interrupted', 'cancelled'].includes(item.state) || (item.state === 'completed' && item.fileExists === false);
      const stateCounts = {
        all: downloads.length,
        needs: downloads.filter(item => (needsAttention(item) || (item.state === 'completed' && item.fileExists === false)) && accountIds.has(item.accountId)).length,
        progressing: downloads.filter(item => item.state === 'progressing').length,
        completed: downloads.filter(item => item.state === 'completed' && item.fileExists !== false).length,
      };
      if (!Object.hasOwn(stateCounts, downloadStateFilter)) downloadStateFilter = 'all';
      $('download-state-filters').innerHTML = [
        ['all', '全部'], ['needs', '需处理'], ['progressing', '下载中'], ['completed', '已完成'],
      ].map(([key, label]) => `<button class="filter-tab ${downloadStateFilter === key ? 'active' : ''}" data-action="download-state-filter" data-state="${key}" aria-pressed="${downloadStateFilter === key}">${label}<span>${stateCounts[key]}</span></button>`).join('');
      $('download-filters').innerHTML = [
        `<button class="filter-tab ${downloadAccountFilter === 'all' ? 'active' : ''}" data-action="download-filter" data-account="all" aria-pressed="${downloadAccountFilter === 'all'}">全部账号<span>${downloads.length}</span></button>`,
        ...[...accountBuckets.values()].map(bucket => `<button class="filter-tab ${downloadAccountFilter === bucket.id ? 'active' : ''}" data-action="download-filter" data-account="${esc(bucket.id)}" aria-pressed="${downloadAccountFilter === bucket.id}">${esc(bucket.name)}<span>${bucket.count}</span></button>`),
      ].join('');
      const hasFinished = downloads.some(item => item.state !== 'progressing' && !item.canResume);
      const hasMissing = downloads.some(item => item.state !== 'progressing' && !item.canResume && item.fileExists === false);
      $('download-clear-actions').innerHTML = `${hasMissing ? '<button class="button button-secondary button-small" data-action="clear-downloads" data-scope="missing">清理失效</button>' : ''}${hasFinished ? '<button class="button button-secondary button-small" data-action="clear-downloads" data-scope="finished">清理已完成</button>' : ''}`;
      const q = downloadSearch.trim().toLocaleLowerCase();
      const filtered = downloads.filter(item => {
        if (downloadAccountFilter !== 'all' && item.accountId !== downloadAccountFilter) return false;
        if (downloadStateFilter === 'needs' && (!(needsAttention(item) || (item.state === 'completed' && item.fileExists === false)) || !accountIds.has(item.accountId))) return false;
        if (downloadStateFilter === 'progressing' && item.state !== 'progressing') return false;
        if (downloadStateFilter === 'completed' && (item.state !== 'completed' || item.fileExists === false)) return false;
        if (!q) return true;
        return `${item.filename} ${item.accountName || ''} ${item.error || ''}`.toLocaleLowerCase().includes(q);
      });
      $('download-list-body').innerHTML = filtered.length ? `<div class="download-list">${filtered.map(item => {
        const total = Math.max(0, Number(item.totalBytes) || 0);
        const received = Math.max(0, Number(item.receivedBytes) || 0);
        const percent = total ? Math.min(100, Math.round(received / total * 100)) : null;
        const size = `${formatBytes(received)} / ${total ? formatBytes(total) : '大小未知'}`;
        const progress = item.state === 'progressing' ? `<progress ${total ? `value="${Math.min(received, total)}" max="${total}"` : ''} aria-label="${esc(item.filename)}下载进度"></progress>` : '';
        const date = new Date(item.startedAt);
        const started = Number.isNaN(date.getTime()) ? '' : date.toLocaleString('zh-CN');
        const missing = item.state !== 'progressing' && item.fileExists === false;
        const accountAvailable = accounts().some(account => account.id === item.accountId);
        const canRetry = (['interrupted', 'cancelled'].includes(item.state) || (item.state === 'completed' && missing)) && accountAvailable;
        const statusText = `${labels[item.state] || '状态未知'}${item.state === 'progressing' && percent !== null ? ` ${percent}%` : ''}`;
        const failure = item.error || (item.state === 'cancelled' ? '下载已取消；可回到原账号网页重新下载。' : item.state === 'interrupted' ? (item.canResume ? '连接中断；可尝试续传，失败时可重新下载。' : '连接中断；此下载不可续传，请回到原账号网页重新下载。') : missing ? '下载文件已移动或删除。' : '');
        const pending = pendingDownloads.has(item.id);
        const actions = item.state === 'progressing'
          ? `<button class="button button-secondary button-small" data-action="cancel-download" data-id="${esc(item.id)}" ${pending ? 'disabled' : ''} aria-label="取消下载${esc(item.filename)}">${pending ? '正在取消…' : '取消下载'}</button>`
          : `${item.state === 'completed' && !missing ? `<button class="button button-secondary button-small" data-action="open-download" data-id="${esc(item.id)}" aria-label="打开文件${esc(item.filename)}">打开文件</button>` : ''}${item.state === 'interrupted' && item.canResume ? `<button class="button button-secondary button-small" data-action="resume-download" data-id="${esc(item.id)}" ${pending ? 'disabled' : ''} aria-label="继续下载${esc(item.filename)}">${pending ? '正在继续…' : '继续下载'}</button>` : ''}${canRetry ? `<button class="button button-primary button-small" data-action="retry-download" data-id="${esc(item.id)}" aria-label="重新下载${esc(item.filename)}">回到网页重试</button>` : ''}<button class="button button-secondary button-small" data-action="reveal-download" data-id="${esc(item.id)}" ${item.path && !missing ? '' : 'disabled'} aria-label="打开${esc(item.filename)}所在位置">打开位置</button><button class="icon-button" data-action="remove-download" data-id="${esc(item.id)}" aria-label="移除${esc(item.filename)}的记录" title="移除记录">${icon('trash')}</button>`;
        return `<article class="download-item ${failure ? 'download-item-attention' : ''}"><span class="stat-icon ${failure ? 'sand' : 'blue'}">${icon('download')}</span><div class="download-details"><h2 title="${esc(item.filename)}">${esc(item.filename)}</h2><p>${esc(item.accountName || '已移除的账号')}<span> · ${esc(statusText)}</span>${missing ? '<span class="download-missing-tag"> · 文件已移动或删除</span>' : ''}</p>${progress}${failure ? `<small class="download-error">${esc(failure)}</small>` : ''}<small>${esc(size)}${started ? ` · ${esc(started)}` : ''}</small></div><div class="download-item-actions">${actions}</div></article>`;
      }).join('')}</div>` : `<div class="no-results">${icon('search')}<h3>没有匹配的下载记录</h3><p>试试其他关键词，或切换账号筛选。</p><button class="button button-secondary button-small" data-action="clear-download-filter">清除筛选</button></div>`;
    }
    function healthInfo(account) {
      const meta = runtime(account.id);
      const currentPhase = phase(account.id);
      if (isHibernated(account.id)) return { key: 'hibernated', label: '已休眠', detail: '网页已关闭以释放内存；本机登录资料保留。', action: 'health-wake', actionLabel: '唤醒页面' };
      if (currentPhase === 'error') return { key: 'error', label: '加载失败', detail: meta.error || '网页暂时无法打开，可重新加载。', action: 'health-retry', actionLabel: '重试加载' };
      if (currentPhase === 'loading') return { key: 'loading', label: '正在加载', detail: '网页正在启动；如果长时间没有完成，可到工作台刷新。', action: '', actionLabel: '正在加载' };
      if (currentPhase === 'loaded') return { key: 'loaded', label: '页面已加载', detail: meta.title || '网页内容已就绪；登录状态请以页面显示为准。', action: 'health-open', actionLabel: '打开工作台' };
      return { key: 'idle', label: '尚未打开', detail: '打开账号空间后即可加载网页。', action: 'health-open', actionLabel: '打开工作台' };
    }
    function renderDesktopHealth() {
      const states = accounts().map(account => ({ account, info: healthInfo(account) }));
      const signature = JSON.stringify([states.map(({ account, info }) => [account.id, account.name, account.group, account.color, info.key, info.detail]), ready, readError, snapshot.state.sortOrder]);
      if ($('health-account-list').dataset.renderKey === signature) return;
      $('health-account-list').dataset.renderKey = signature;
      const counts = Object.fromEntries(['loaded', 'loading', 'idle', 'hibernated', 'error'].map(key => [key, states.filter(item => item.info.key === key).length]));
      $('health-loaded-count').textContent = counts.loaded;
      $('health-loading-count').textContent = counts.loading;
      $('health-idle-count').textContent = counts.idle;
      $('health-hibernated-count').textContent = counts.hibernated;
      $('health-error-count').textContent = counts.error;
      $('health-list-count').textContent = ready ? states.length : '—';
      const errorBadge = $('health-count');
      errorBadge.textContent = counts.error;
      errorBadge.hidden = counts.error === 0;
      const hero = $('health-hero');
      hero.classList.toggle('has-errors', counts.error > 0);
      const healthLabel = counts.error ? `空间状态，有 ${counts.error} 个账号空间加载失败` : '空间状态';
      const healthLink = document.querySelector('.nav-item[data-page="health"]');
      healthLink.setAttribute('aria-label', healthLabel);
      healthLink.title = healthLabel;
      $('health-overall-title').textContent = !ready
        ? (readError ? '无法读取账号空间状态' : '正在读取空间状态')
        : counts.error ? `${counts.error} 个空间需要处理` : states.length ? '未发现加载异常' : '还没有账号空间';
      $('health-overall-description').textContent = !ready
        ? (readError || '正在读取本机账号和网页容器状态。')
        : counts.error ? '失败原因和重试入口已列在下方；其余空间仍可正常使用。'
          : states.length ? '所有空间目前都没有加载错误。网页已加载不代表账号已登录。' : '创建账号空间后，这里会显示页面运行状态和恢复操作。';
      if (!ready) {
        $('health-account-list').innerHTML = `<div class="no-results">${icon('layers')}<h3>${readError ? '暂时无法读取账号' : '正在读取账号'}</h3><p>${esc(readError || '请稍候，本机状态读取完成后会显示账号空间。')}</p><button class="button button-secondary button-small" data-action="retry-state" ${readError ? '' : 'disabled'}>重试读取</button></div>`;
        return;
      }
      if (!states.length) {
        $('health-account-list').innerHTML = `<div class="empty-panel health-empty"><span class="empty-illustration">${icon('plus')}</span><div class="empty-copy"><h2>先创建一个账号空间</h2><p>创建后即可在这里查看网页加载状态，并快速恢复休眠或失败的空间。</p></div><button class="button button-primary" data-action="add">${icon('plus')}新建账号</button></div>`;
        return;
      }
      const sorted = M.filterAccounts(accounts(), '', '全部', snapshot.state.sortOrder || 'pinned');
      const statePriority = { error: 0, loading: 1, idle: 2, hibernated: 3, loaded: 4 };
      sorted.sort((left, right) => statePriority[healthInfo(left).key] - statePriority[healthInfo(right).key]);
      $('health-account-list').innerHTML = `<div class="health-account-rows">${sorted.map(account => {
        const info = healthInfo(account);
        const action = info.action
          ? `<button class="button ${info.key === 'error' ? 'button-primary' : 'button-secondary'} button-small" data-action="${info.action}" data-id="${esc(account.id)}">${esc(info.actionLabel)}</button>`
          : `<button class="button button-secondary button-small" disabled>${esc(info.actionLabel)}</button>`;
        return `<article class="health-account-row"><div class="health-account-identity">${avatar(account)}<div><h3>${esc(account.name)}</h3><p>${esc(account.group)}</p></div></div><div class="health-state health-state-${info.key}"><span class="health-state-dot"></span><strong>${esc(info.label)}</strong><p title="${esc(info.detail)}">${esc(info.detail)}</p></div><div class="health-row-actions">${action}</div></article>`;
      }).join('')}</div>`;
    }
    function renderDesktop() {
      const ws = workspace();
      document.body.classList.toggle('accounts-empty', ready && accounts().length === 0);
      $('nav-count').textContent = accounts().length;
      $('stat-total').textContent = accounts().length;
      $('stat-ready').textContent = accounts().filter(account => phase(account.id) === 'loaded').length;
      $('stat-groups').textContent = new Set(accounts().map(account => account.group)).size;
      renderDesktopHealth();
      const accountKey = JSON.stringify([snapshot.state.accounts, snapshot.state.density, accounts().map(account => [phase(account.id), isHibernated(account.id), activeViews().has(account.id)]), ready, readError]);
      if (accountKey !== accountSignature) { accountSignature = accountKey; renderDesktopFilters(); renderDesktopCards(); }
      // Workspace markup only displays phase/error metadata. Page title and URL
      // changes are frequent in an SPA and should not rebuild the full account rail.
      const railKey = JSON.stringify([snapshot.state.accounts, snapshot.state.selectedAccountId, ws.splitEnabled, ws.secondaryAccountId, accounts().map(account => [phase(account.id), isHibernated(account.id)]), ready]);
      if (railKey !== railSignature) { railSignature = railKey; renderDesktopRail(); }
      const primaryMeta = runtime(snapshot.state.selectedAccountId);
      const secondaryMeta = runtime(ws.secondaryAccountId);
      const workspaceKeyState = JSON.stringify([
        snapshot.state.accounts,
        snapshot.state.selectedAccountId,
        ws.splitEnabled,
        ws.secondaryAccountId,
        ws.splitRatio,
        ws.accountSettings,
        ws.activeViewIds,
        phase(snapshot.state.selectedAccountId),
        isHibernated(snapshot.state.selectedAccountId),
        primaryMeta.error || '',
        Boolean(primaryMeta.canGoBack),
        Boolean(primaryMeta.canGoForward),
        Boolean(primaryMeta.url),
        phase(ws.secondaryAccountId),
        isHibernated(ws.secondaryAccountId),
        secondaryMeta.error || '',
        Boolean(secondaryMeta.canGoBack),
        Boolean(secondaryMeta.canGoForward),
        Boolean(secondaryMeta.url),
        ready,
      ]);
      if (workspaceKeyState !== workspaceSignature) { workspaceSignature = workspaceKeyState; renderDesktopWorkspace(); }
      renderWorkspacePresets();
      const downloadsKey = JSON.stringify([snapshot.downloads, ready, readError]);
      if (downloadsKey !== downloadSignature) { downloadSignature = downloadsKey; renderDownloads(); }
      const settingsKey = JSON.stringify([snapshot.app, ws.maxActiveViews, ws.presets, ws.activeViewIds?.length || 0, ready, readError]);
      if (settingsKey !== settingsSignature) {
        settingsSignature = settingsKey;
        themeReady = ready;
        renderTheme(snapshot.app?.theme);
        $('data-directory').textContent = snapshot.app?.dataPath || '尚未读取';
        $('downloads-directory').textContent = snapshot.app?.downloadsPath || '尚未读取';
        $('desktop-storage-status').textContent = ready ? '主进程本机持久化' : readError ? '读取失败' : '正在读取';
        const canUndoRestore = ready && snapshot.app?.canUndoRestore === true;
        $('undo-restore-button').disabled = !canUndoRestore;
        $('restore-undo-description').textContent = canUndoRestore ? '已安全保留恢复前的账号配置、主题和布局；点击撤销可还原。' : '尚无可撤销的恢复操作。';
        const keepaliveUsage = $('desktop-keepalive-usage');
        if (keepaliveUsage) keepaliveUsage.textContent = `当前运行 ${ws.activeViewIds?.length || 0} / ${ws.maxActiveViews || 3} 个网页；超出上限自动释放最早未使用的网页内存，保留登录态。`;
        document.querySelectorAll('[data-action="set-max-views"]').forEach(button => {
          const active = Number(button.dataset.limit) === (ws.maxActiveViews || 3);
          button.classList.toggle('selected', active);
          button.setAttribute('aria-pressed', String(active));
          button.disabled = !ready;
        });
      }
      document.querySelectorAll('[data-action="add"]').forEach(button => { button.disabled = !ready; });
      ['comfortable', 'compact'].forEach(density => {
        const button = document.querySelector(`[data-action="density-${density}"]`);
        const active = snapshot.state.density === density;
        button.classList.toggle('selected', active);
        button.setAttribute('aria-pressed', String(active));
        button.disabled = !ready;
      });
    }
    function navigateDesktop() {
      navigationGeneration += 1;
      const requested = location.hash.slice(1);
      const page = Object.hasOwn(pages, requested) ? requested : 'overview';
      const previousPage = document.body.dataset.page || null;
      const crossesWorkspace = !!previousPage && previousPage !== page
        && (previousPage === 'workspace' || page === 'workspace');
      const generation = navigationGeneration;
      const nativeHide = crossesWorkspace ? requestWorkspace(null, true) : Promise.resolve();
      if (crossesWorkspace) nativeHide.catch(report);
      if (crossesWorkspace) workspaceTransitioning = true;

      const updatePage = () => {
        document.body.dataset.page = page;
        Object.keys(pages).forEach(name => { $(`page-${name}`).hidden = name !== page; });
        document.querySelectorAll('.nav-item').forEach(link => {
          const active = link.dataset.page === page;
          link.classList.toggle('active', active);
          if (active) link.setAttribute('aria-current', 'page'); else link.removeAttribute('aria-current');
        });
        $('breadcrumb').textContent = pages[page];
        document.title = `${pages[page]} · 豆包工作台`;
      };
      let shellMotion = null;
      const startPageMotion = () => {
        if (generation !== navigationGeneration) return Promise.resolve();
        if (!shellMotion) shellMotion = motion.page($(`page-${page}`), updatePage);
        return shellMotion;
      };
      // Hide native contents before changing shell geometry. Otherwise an IPC
      // round-trip can leave the old-size web page covering the first frames.
      const transition = crossesWorkspace ? nativeHide.then(startPageMotion) : startPageMotion();
      Promise.resolve(transition).catch(report);

      if (page !== 'workspace') requestWorkspace(null).catch(report);
      if (crossesWorkspace || workspaceTransitioning) {
        const layoutSettled = crossesWorkspace
          ? nativeHide.then(() => {
            const motion = startPageMotion();
            return shellMotion?.layoutSettled || motion;
          })
          : Promise.resolve(shellMotion?.layoutSettled || shellMotion);
        Promise.all([nativeHide, layoutSettled]).then(() => {
          if (generation !== navigationGeneration) return;
          workspaceTransitioning = false;
          requestWorkspace(workspacePayload()).catch(report);
        }).catch(report);
      } else scheduleWorkspace();
    }
    async function chooseWorkspaceAccount(id, openPage = false) {
      if (!ready || disposed || !accounts().some(account => account.id === id)) return;
      if (!switching && snapshot.state.selectedAccountId === id) {
        if (openPage && isHibernated(id)) await persist('wakeAccount', id);
        if (openPage) location.hash = 'workspace';
        $('workspace-account-select').value = id;
        scheduleWorkspace(); return;
      }
      const generation = ++accountSelectionGeneration;
      switching = true;
      $('workspace-account-select').setAttribute('aria-busy', 'true');
      const task = accountSelectionQueue.then(async () => {
        if (disposed || generation !== accountSelectionGeneration) return;
        try {
          await requestWorkspace(null, true);
          if (disposed || generation !== accountSelectionGeneration) return;
          if (snapshot.state.selectedAccountId !== id) await persist('selectAccount', id);
          if (openPage && isHibernated(id)) await persist('wakeAccount', id);
          if (generation === accountSelectionGeneration && openPage) location.hash = 'workspace';
        } finally {
          if (generation === accountSelectionGeneration) {
            switching = false;
            // A rejected save produces no snapshot; restore the actual selection
            // explicitly before showing its native page again.
            $('workspace-account-select').value = selected()?.id || '';
            $('workspace-account-select').removeAttribute('aria-busy');
            scheduleWorkspace();
          }
        }
      });
      // Keep only the newest queued choice, and let later choices recover from
      // a rejected IPC without ever showing an intermediate account's page.
      accountSelectionQueue = task.catch(() => {});
      return task;
    }
    async function chooseSecondaryAccount(id) {
      if (!ready || disposed || !accounts().some(account => account.id === id)) return;
      if (!switching && workspace().secondaryAccountId === id) {
        $('secondary-account-select').value = id;
        scheduleWorkspace(); return;
      }
      const generation = ++accountSelectionGeneration;
      switching = true;
      $('secondary-account-select').setAttribute('aria-busy', 'true');
      const task = accountSelectionQueue.then(async () => {
        if (disposed || generation !== accountSelectionGeneration) return;
        try {
          await requestWorkspace(null, true);
          if (disposed || generation !== accountSelectionGeneration) return;
          if (workspace().secondaryAccountId !== id) await persist('setSecondaryAccount', id);
        } finally {
          if (generation === accountSelectionGeneration) {
            switching = false;
            $('secondary-account-select').value = secondary()?.id || '';
            $('secondary-account-select').removeAttribute('aria-busy');
            scheduleWorkspace();
          }
        }
      });
      accountSelectionQueue = task.catch(() => {});
      return task;
    }
    function closeMenus() { document.querySelectorAll('.card-menu[open]').forEach(menu => menu.removeAttribute('open')); }
    async function accountDialog(id) {
      if (!ready) return;
      closeMenus();
      if (modalPending || document.querySelector('dialog[open]')) return;
      const account = accounts().find(item => item.id === id);
      $('account-form').reset();
      $('form-error').textContent = '';
      $('edit-id').value = account?.id || '';
      $('form-name').value = account?.name || '';
      $('form-group').innerHTML = groups().map(name => `<option>${esc(name)}</option>`).join('');
      $('form-group').value = account?.group || (groups().includes(group) ? group : '常用');
      if ($('form-start-url')) $('form-start-url').value = account ? accountSettings(account.id).startUrl : '';
      $('form-note').value = account?.note || '';
      $('account-dialog-title').textContent = account ? '编辑账号' : '新建账号';
      if (await showDialog($('account-dialog'))) $('form-name').focus();
    }
    async function infoDialog(title, body, action) {
      closeMenus();
      if (modalPending || document.querySelector('dialog[open]')) return;
      confirmAction = action || null;
      $('info-title').textContent = title;
      $('info-body').innerHTML = body;
      $('info-actions').innerHTML = action ? '<button class="button button-secondary" data-action="close-dialog">取消</button><button class="button button-primary" data-action="confirm">确认移除</button>' : '<button class="button button-primary" data-action="close-dialog">知道了</button>';
      await showDialog($('info-dialog'));
    }
    async function refreshState() {
      if (fetching) return;
      fetching = true;
      readError = '';
      renderDesktop();
      const before = revision;
      try {
        const next = await call('getState');
        // A subscription may already have delivered newer state while getState ran.
        if (before === revision) acceptSnapshot(next);
      } catch (error) {
        if (!ready) readError = error?.message || '请检查桌面连接后重试。';
        report(error);
      } finally { fetching = false; renderDesktop(); scheduleWorkspace(); }
    }
    async function handleDesktopAction(target) {
      const { action, id, pane } = target.dataset;
      const account = accounts().find(item => item.id === id);
      if (['resume-download', 'retry-download', 'cancel-download'].includes(action) && id) {
        if (pendingDownloads.has(id)) return;
        pendingDownloads.add(id);
        renderDownloads();
        try {
          if (action === 'resume-download') {
            const next = await call('resumeDownload', id);
            acceptSnapshot(next);
            notify('正在尝试续传下载。');
          } else if (action === 'cancel-download') {
            acceptSnapshot(await call('cancelDownload', id));
            notify('正在取消下载…');
          } else {
            const result = await call('retryDownload', id);
            acceptSnapshot(await call('getState'));
            await chooseWorkspaceAccount(result.accountId, true);
            if (result.phase === 'error') await call('reloadAccount', result.accountId);
            notify(`${result.createdAccount ? '原账号已移除，已为下载记录重建独立空间。' : ''}已打开「${result.accountName}」的网页工作台，请重新发起「${result.filename}」下载。`);
          }
        } finally {
          pendingDownloads.delete(id);
          renderDownloads();
        }
        return;
      }
      if (action === 'open' || action === 'select-account') {
        if (account) await chooseWorkspaceAccount(id, action === 'open');
        return;
      }
      const key = `${action}:${pane || ''}:${id || ''}`;
      if (pending.has(key)) return;
      pending.add(key);
      try {
        switch (action) {
          case 'add': await accountDialog(); break;
          case 'edit': if (account) await accountDialog(id); break;
          case 'pin': if (account) await persist('updateAccount', { id: account.id, name: account.name, group: account.group, note: account.note, color: account.color, pinned: !account.pinned }); break;
          case 'toggle-account-rail': {
            await requestWorkspace(null, true);
            const nextVisible = !accountRailVisible;
            workspaceTransitioning = true;
            try {
              await motion.rail($('workspace-account-rail'), nextVisible, () => {
                accountRailVisible = nextVisible;
                document.body.classList.toggle('workspace-rail-open', accountRailVisible);
                $('account-rail-toggle').setAttribute('aria-expanded', String(accountRailVisible));
                $('account-rail-toggle').setAttribute('aria-label', accountRailVisible ? '收起账号列表' : '展开账号列表');
                $('account-rail-toggle').title = accountRailVisible ? '收起账号列表 (Ctrl+B)' : '展开账号列表 (Ctrl+B)';
              });
            } finally {
              workspaceTransitioning = false;
              scheduleWorkspace();
            }
            break;
          }
          case 'open-quick-switch': await desktopQuickSwitcher.open(); break;
          case 'toggle-split':
            if (accounts().length < 2) { notify('至少需要 2 个账号才能开启分屏双开。'); break; }
            await requestWorkspace(null, true);
            await persist('setSplitConfig', { enabled: !isSplitActive() });
            scheduleWorkspace();
            break;
          case 'close-split':
            await requestWorkspace(null, true);
            await persist('setSplitConfig', { enabled: false });
            scheduleWorkspace();
            break;
          case 'swap-split':
            await requestWorkspace(null, true);
            await persist('swapSplitAccounts');
            scheduleWorkspace();
            break;
          case 'nav-back':
          case 'nav-forward':
          case 'nav-home': {
            const targetAccount = paneAccount(pane);
            if (!targetAccount) break;
            const navAction = action.slice(4);
            await persist('navigateAccount', { id: targetAccount.id, action: navAction });
            if (navAction === 'home') scheduleWorkspace();
            break;
          }
          case 'zoom-in':
          case 'zoom-out':
          case 'zoom-reset': {
            const targetAccount = paneAccount(pane);
            if (!targetAccount) break;
            const currentZoom = Number(accountSettings(targetAccount.id).zoomFactor) || 1;
            const nextZoom = action === 'zoom-reset'
              ? 1
              : Math.round(Math.max(0.75, Math.min(1.5, currentZoom + (action === 'zoom-in' ? 0.1 : -0.1))) * 100) / 100;
            await persist('setAccountZoom', { id: targetAccount.id, zoomFactor: nextZoom });
            break;
          }
          case 'copy-url': {
            const targetAccount = paneAccount(pane);
            if (!targetAccount) break;
            const url = runtime(targetAccount.id).url || accountSettings(targetAccount.id).startUrl;
            if (!url) { notify('当前页面还没有可复制的链接。'); break; }
            await call('copyText', url);
            notify('已复制当前页面链接。');
            break;
          }
          case 'hibernate-pane': {
            const targetAccount = paneAccount(pane);
            if (!targetAccount) break;
            await persist('hibernateAccount', targetAccount.id);
            scheduleWorkspace();
            notify(`已休眠「${targetAccount.name}」并释放内存，本机登录态已保留。`);
            break;
          }
          case 'hibernate-account':
            if (account) {
              closeMenus();
              await persist('hibernateAccount', id);
              notify(`已休眠「${account.name}」并释放内存，本机登录态已保留。`);
            }
            break;
          case 'wake-account': {
            const targetAccount = paneAccount(pane);
            if (!targetAccount) break;
            await persist('wakeAccount', targetAccount.id);
            scheduleWorkspace();
            break;
          }
          case 'health-open':
            if (account) await chooseWorkspaceAccount(account.id, true);
            break;
          case 'health-wake':
            if (account) await chooseWorkspaceAccount(account.id, true);
            break;
          case 'health-retry':
            if (account) {
              await chooseWorkspaceAccount(account.id, true);
              await call('reloadAccount', account.id);
              scheduleWorkspace();
              notify(`正在重新加载「${account.name}」。`);
            }
            break;
          case 'set-max-views': {
            const limit = Number(target.dataset.limit);
            if (ready && Number.isInteger(limit)) {
              await persist('setMaxActiveViews', limit);
              notify(`后台保活上限已调整为 ${limit} 个网页。`);
            }
            break;
          }
          case 'save-workspace-preset': {
            const name = $('workspace-preset-name').value.trim();
            if (!name) throw new Error('请先输入预设名称（最多 32 个字符）。');
            await persist('saveWorkspacePreset', name);
            $('workspace-preset-name').value = '';
            $('workspace-preset-status').textContent = '已保存当前工作台预设。';
            notify('工作台预设已保存。');
            break;
          }
          case 'apply-workspace-preset': {
            const presetId = $('workspace-preset-select').value;
            if (!presetId) break;
            await requestWorkspace(null, true);
            await persist('applyWorkspacePreset', presetId);
            scheduleWorkspace();
            $('workspace-preset-status').textContent = '已应用所选工作台预设。';
            notify('工作台预设已应用。');
            break;
          }
          case 'remove-workspace-preset': {
            const presetId = $('workspace-preset-select').value;
            if (!presetId) break;
            await persist('removeWorkspacePreset', presetId);
            $('workspace-preset-status').textContent = '已删除所选工作台预设。';
            break;
          }
          case 'create-backup': {
            const result = await withoutWorkspace(() => call('createBackup'));
            if (!result.canceled) notify(`本机设置备份已保存：${result.file}`);
            break;
          }
          case 'restore-backup': {
            const result = await withoutWorkspace(() => call('restoreBackup'));
            if (result.canceled) break;
            acceptSnapshot(result.snapshot);
            scheduleWorkspace();
            notify(`已恢复 ${result.accounts} 个账号配置与工作台设置；恢复前的配置可随时撤销。`);
            break;
          }
          case 'undo-restore': {
            const result = await withoutWorkspace(() => call('undoRestore'));
            if (result.canceled) break;
            acceptSnapshot(result.snapshot);
            scheduleWorkspace();
            notify(`已撤销最近一次恢复，恢复 ${result.accounts} 个账号空间。`);
            break;
          }
          case 'create-automatic-backup': {
            const result = await call('createAutomaticBackup');
            acceptSnapshot(result.snapshot);
            notify(result.backup ? '当前配置已保存到备份历史。' : '请先创建账号空间，再备份当前配置。');
            break;
          }
          case 'remove-automatic-backup': {
            const result = await withoutWorkspace(() => call('removeAutomaticBackup', id));
            if (!result.canceled) { acceptSnapshot(result); notify('已删除所选备份。'); }
            break;
          }
          case 'open-automatic-backups-directory': await call('openAutomaticBackupsDirectory'); break;
          case 'dismiss-start-guide':
            try { localStorage.setItem('doubao-desktop-guide-dismissed-v1', '1'); } catch { /* Guide can still be dismissed for this session. */ }
            renderDesktopCards();
            break;
          case 'start-guide':
            await infoDialog('从第一个独立空间开始', '<ol class="start-guide-steps"><li><strong>新建账号空间</strong><p>填写名称、分组和备注；此操作不会注册豆包账号。</p></li><li><strong>打开网页工作台</strong><p>在账号卡片上点击“打开账号”，进入该空间的豆包网页。</p></li><li><strong>在网页内登录</strong><p>每个空间独立保存网页登录资料；页面已加载不代表已登录。</p></li></ol><p>之后可用 Ctrl+K 快速切换，或在偏好设置查看快捷键与备份历史。</p>');
            break;
          case 'shortcut-help':
            await infoDialog('快捷键速查', '<p>在应用主窗口和内嵌网页中使用；弹窗打开时账号切换等操作暂不响应。</p><dl class="shortcut-help">' + [
              ['Ctrl+K', '打开快速切换'], ['Ctrl+1–9', '按默认排序切换前 9 个账号'], ['Ctrl+Tab / Ctrl+Shift+Tab', '切换下一个 / 上一个账号'], ['Ctrl+B', '在工作台展开 / 收起账号列表'], ['F5', '重新加载当前账号网页'], ['Ctrl+R', '网页获得焦点时重新加载'], ['Alt+← / Alt+→', '当前账号网页后退 / 前进'], ['Ctrl++ / Ctrl+-', '当前账号网页放大 / 缩小（75%–150%）'], ['Ctrl+0', '重置当前账号网页缩放'], ['Esc', '关闭弹窗或菜单'],
            ].map(([keys, description]) => `<div><dt><kbd>${keys}</kbd></dt><dd>${description}</dd></div>`).join('') + '</dl>');
            break;
          case 'restore-automatic-backup': {
            const result = await withoutWorkspace(() => call('restoreAutomaticBackup', id));
            if (result.canceled) break;
            acceptSnapshot(result.snapshot);
            scheduleWorkspace();
            notify(`已恢复 ${result.accounts} 个账号空间；原配置已保留，可从上方撤销。`);
            break;
          }
          case 'filter': group = target.dataset.group; renderDesktopFilters(); renderDesktopCards(); motion.refresh($('account-grid')); break;
          case 'clear-filter': group = '全部'; search = ''; $('account-search').value = ''; renderDesktopFilters(); renderDesktopCards(); motion.refresh($('account-grid')); break;
          case 'download-filter': downloadAccountFilter = target.dataset.account || 'all'; renderDownloads(); break;
          case 'download-state-filter': downloadStateFilter = target.dataset.state || 'all'; renderDownloads(); break;
          case 'clear-download-filter': downloadAccountFilter = 'all'; downloadStateFilter = 'all'; downloadSearch = ''; renderDownloads(); break;
          case 'view-grid': useList = false; renderDesktopCards(); motion.refresh($('account-grid')); break;
          case 'view-list': useList = true; renderDesktopCards(); motion.refresh($('account-grid')); break;
          case 'go-workspace': location.hash = 'workspace'; break;
          case 'density-comfortable':
          case 'density-compact': if (ready) { await persist('setDensity', action.replace('density-', '')); notify('卡片密度已更新。'); } break;
          case 'about':
            await infoDialog('关于豆包工作台', `<p><strong>${esc(T.getTheme(currentTheme).name)} · 桌面版${snapshot.app?.version ? ` ${esc(snapshot.app.version)}` : ''}</strong></p><p>一个账号对应一个独立本机空间。新建管理项不等于注册豆包账号，请打开账号后在豆包网页内完成实际登录。</p><p><strong>登录状态以网页为准。</strong>页面已加载仅说明网页加载完成，不表示已登录。</p><p>账号资料、布局偏好和主题由桌面主进程保存在本机。移除管理项不会注销远端账号；清除本机资料将由系统再次确认。</p>${snapshot.app?.warnings?.length ? `<h3>本机数据与备份提示</h3><ul>${snapshot.app.warnings.map(warning => `<li>${esc(warning)}</li>`).join('')}</ul>` : ''}<p>本软件非豆包官方产品。</p>`);
            break;
          case 'delete':
            if (account) await infoDialog('移除这个账号？', `<p>将从管理器中移除「${esc(account.name)}」。<strong>不会注销远端豆包账号。</strong></p><label class="clear-session-option"><input id="delete-clear-session" type="checkbox"><span>同时清除该账号本机登录资料</span></label><p>默认仅移除管理项，保留本机会话资料。新账号使用不同 ID 和独立空间，不会复用这些残留会话。</p>`, async () => {
              const clearSession = $('delete-clear-session').checked;
              await persist('removeAccount', { id, clearSession });
              if (accounts().some(item => item.id === id)) { notify('账号仍保留，管理项未移除。'); return; }
              notify(clearSession ? '账号管理项已移除，本机资料清理已提交。远端账号不会被注销。' : '账号管理项已移除；保留的本机会话不会被新账号复用。');
            });
            break;
          case 'clear-account-data':
            if (account) { closeMenus(); await withoutWorkspace(() => persist('clearAccountData', id)); }
            break;
          case 'reload-account': {
            const targetAccount = paneAccount(pane);
            if (targetAccount) { await call('reloadAccount', targetAccount.id); scheduleWorkspace(); }
            break;
          }
          case 'open-account-window': {
            const targetAccount = paneAccount(pane);
            if (targetAccount) await call('openAccountWindow', targetAccount.id);
            break;
          }
          case 'choose-download-directory': await withoutWorkspace(() => persist('chooseDownloadDirectory')); break;
          case 'open-downloads-directory': await call('openDownloadsDirectory'); break;
          case 'open-data-directory': await call('openDataDirectory'); break;
          case 'reveal-download': await call('revealDownload', id); break;
          case 'open-download': await call('openDownload', id); break;
          case 'remove-download': acceptSnapshot(await call('removeDownload', id)); notify('已移除该下载记录。'); break;
          case 'clear-downloads': {
            const scope = target.dataset.scope || 'finished';
            const result = await call('clearDownloads', scope);
            if (result?.snapshot) acceptSnapshot(result.snapshot);
            notify(result?.removed ? `已清理 ${result.removed} 条下载记录。` : '没有可清理的下载记录。');
            break;
          }
          case 'retry-state': await refreshState(); break;
          case 'reset': notify('桌面模式不提供原型数据恢复，不会导入演示账号。'); break;
          case 'confirm':
            if (confirmAction && !confirming) {
              const callback = confirmAction;
              confirming = true;
              target.disabled = true;
              try { await callback(); confirmAction = null; await motion.closeDialog($('info-dialog')); }
              finally { confirming = false; target.disabled = false; }
            }
            break;
          case 'close-dialog':
            if (!saving && !confirming) { await motion.closeDialog(target.closest('dialog')); confirmAction = null; }
            break;
        }
      } finally { pending.delete(key); }
    }
    async function submitDesktopAccount() {
      if (saving || !ready || $('account-dialog').classList.contains('is-closing')) return;
      const name = $('form-name').value.trim();
      if (!name) { $('form-error').textContent = '账号名称不能只包含空格。'; $('form-name').focus(); return; }
      const editId = $('edit-id').value;
      const old = accounts().find(account => account.id === editId);
      if (editId && !old) { $('form-error').textContent = '该账号已被移除，请关闭后重新操作。'; return; }
      const startUrl = $('form-start-url') ? $('form-start-url').value.trim() : '';
      const fields = { name, group: $('form-group').value, note: $('form-note').value, color: old?.color || M.COLORS[accounts().length % M.COLORS.length], startUrl };
      const button = document.querySelector('#account-form [type="submit"]');
      saving = true;
      button.disabled = true;
      $('form-error').textContent = '';
      try {
        if (old) await persist('updateAccount', { id: old.id, ...fields, pinned: !!old.pinned });
        else {
          await persist('createAccount', fields);
          group = '全部'; search = ''; $('account-search').value = ''; renderDesktopFilters(); renderDesktopCards();
        }
        await motion.closeDialog($('account-dialog'));
        notify(old ? '账号资料已更新。' : '账号已新建，独立空间已准备。请打开账号并在网页内登录。');
      } catch (error) { $('form-error').textContent = error?.message || '保存失败，请重试。'; report(error); }
      finally { saving = false; button.disabled = false; }
    }

    // Adapt labels and content only: keep the approved shell, cards and palette.
    document.body.classList.add('desktop-mode');
    document.querySelectorAll('[data-browser-only]').forEach(element => { element.hidden = true; });
    document.querySelectorAll('[data-desktop-only]').forEach(element => { element.hidden = false; });
    $('app-mode').textContent = '桌面';
    $('session-note').textContent = '独立本机会话 · 登录以网页为准';
    document.querySelector('.sidebar-footer [data-action="about"]').textContent = '关于应用';
    document.querySelector('.sidebar-footer [data-action="about"]').title = '关于豆包工作台';
    document.querySelector('.brand').title = '返回账号总览';
    document.querySelector('.prototype-badge').innerHTML = `<span></span>桌面版 · 独立账号空间${icon('info')}`;
    $('overview-title').textContent = '账号总览';
    document.querySelector('.filter-toolbar').append(document.querySelector('.view-switch'));
    document.querySelectorAll('.nav-item').forEach(link => { const label = pages[link.dataset.page]; link.title = label; link.setAttribute('aria-label', label); });
    document.querySelector('.account-rail').id = 'workspace-account-rail';
    document.querySelector('.web-toolbar').insertAdjacentHTML('afterbegin', `<button id="account-rail-toggle" class="icon-button account-rail-toggle" data-action="toggle-account-rail" aria-label="展开账号列表" title="展开账号列表 (Ctrl+B)" aria-controls="workspace-account-rail" aria-expanded="false">${icon('list')}</button>`);
    $('current-account').innerHTML = '<div class="current-account-name account-switcher"><span id="workspace-selected-avatar"></span><select id="workspace-account-select" aria-label="切换工作台账号" disabled><option value="">尚未创建账号</option></select></div>';
    $('workspace-status').title = '仅表示网页加载状态，不代表已登录';
    document.querySelector('.workspace-fallback').insertAdjacentHTML('beforeend', `<button id="workspace-create-account" class="button button-primary" data-action="add">${icon('plus')}新建账号</button>`);
    document.querySelectorAll('[data-action="add"]').forEach(button => {
      if (button.hasAttribute('aria-label')) button.setAttribute('aria-label', '新建账号');
      else button.innerHTML = `${icon('plus')}新建账号`;
    });
    document.querySelector('.stats-row').setAttribute('aria-label', '本机账号与页面概览');
    $('stat-spaces-description').textContent = '个独立本机空间';
    $('stat-ready-label').textContent = '已加载页面';
    $('stat-ready-description').textContent = '登录状态以网页为准';
    document.querySelector('.page-footnote > span').textContent = '新建账号即创建独立空间；实际登录请在豆包网页内完成。登录状态以网页为准。';
    document.querySelector('.page-footnote [data-action="about"]').innerHTML = `查看应用说明${icon('arrow')}`;
    $('workspace-mode-badge').textContent = '独立账号空间';
    $('form-status-field').hidden = true;
    $('form-status').disabled = true;
    document.querySelector('#account-dialog .form-columns').classList.add('single-column');
    document.querySelector('#account-dialog .eyebrow').textContent = 'ACCOUNT SPACE';
    document.querySelector('#account-dialog .dialog-description').textContent = '创建独立本机空间，不代替注册豆包账号。请在网页内登录，登录状态以网页为准。';
    document.querySelector('#account-form [type="submit"]').textContent = '保存账号';
    document.querySelector('#info-dialog .eyebrow').textContent = 'DOUBAO DESK';
    document.querySelector('[data-action="density-comfortable"]').closest('.setting-row').querySelector('p').textContent = '舒适与紧凑两种排列，偏好保存在本机。';
    $('storage-status').closest('.settings-card').innerHTML = `<div class="settings-card-heading"><span class="stat-icon blue">${icon('lock')}</span><div><h2>本机数据与工作台</h2><p>独立空间保存在本机，登录状态以网页为准。</p></div></div><div class="setting-row"><div><h3>账号与布局保存</h3><p>由桌面主进程持久化，不读取浏览器演示数据。</p></div><span class="subtle-badge" id="desktop-storage-status">正在读取</span></div><div class="setting-row"><div><h3>后台保活账号数</h3><p id="desktop-keepalive-usage">超出上限自动释放最早未使用的网页内存，保留登录态。</p></div><div class="keepalive-switch" role="group" aria-label="后台保活账号数"><button class="button button-small" data-action="set-max-views" data-limit="2">2</button><button class="button button-small" data-action="set-max-views" data-limit="3">3</button><button class="button button-small" data-action="set-max-views" data-limit="4">4</button><button class="button button-small" data-action="set-max-views" data-limit="6">6</button></div></div><div class="setting-row directory-setting"><div><h3>本地数据目录</h3><p class="directory-path" id="data-directory">尚未读取</p><p>包含账号配置和独立空间资料，请妥善保管。</p></div><button class="button button-secondary button-small" data-action="open-data-directory">打开数据目录</button></div><div class="setting-row directory-setting"><div><h3>下载根目录</h3><p class="directory-path" id="downloads-directory">尚未读取</p></div><div class="directory-actions"><button class="button button-secondary button-small" data-action="choose-download-directory">选择下载目录</button><button class="button button-secondary button-small" data-action="open-downloads-directory">打开下载目录</button></div></div>`;
    function renderDesktopDataTools() {
      const note = document.querySelector('.settings-note');
      if (!note || $('desktop-extra-settings')) return;
      note.insertAdjacentHTML('beforebegin', `<div id="desktop-extra-settings"><div class="settings-card"><div class="settings-card-heading"><span class="stat-icon blue">${icon('layers')}</span><div><h2>工作台预设</h2><p>保存主副屏账号与分屏比例，之后可快速恢复。</p></div></div><div class="setting-row"><label class="form-field preset-name-field">预设名称<input id="workspace-preset-name" maxlength="32" autocomplete="off" placeholder="例如：工作 / 日常"></label><button class="button button-secondary button-small" data-action="save-workspace-preset">保存当前布局</button></div><div class="setting-row"><label class="form-field preset-name-field">已保存预设<select id="workspace-preset-select"><option value="">选择一个预设</option></select></label><div class="directory-actions"><button class="button button-secondary button-small" data-action="apply-workspace-preset">应用</button><button class="button button-secondary button-small" data-action="remove-workspace-preset">删除</button></div></div><p class="settings-note-inline" id="workspace-preset-status" role="status" aria-live="polite"></p></div><div class="settings-card"><div class="settings-card-heading"><span class="stat-icon sage">${icon('lock')}</span><div><h2>备份与恢复</h2><p>导出账号配置、主题、工作台布局和预设；不会包含 Cookie、网页登录态、下载记录或下载文件。</p></div></div><div class="setting-row"><div><h3>本机设置备份</h3><p>恢复前会自动保留当前配置；不会改动网页登录态、Cookie、下载记录或文件。</p></div><div class="directory-actions"><button class="button button-secondary button-small" data-action="create-backup">导出备份</button><button class="button button-secondary button-small" data-action="restore-backup">恢复备份</button></div></div><div class="setting-row"><div><h3>撤销最近一次恢复</h3><p id="restore-undo-description">尚无可撤销的恢复操作。</p></div><button id="undo-restore-button" class="button button-secondary button-small" data-action="undo-restore" disabled>撤销恢复</button></div><div class="auto-backup-heading"><h3>自动备份历史</h3><span class="subtle-badge" id="automatic-backup-count">0 / 20</span></div><p class="auto-backup-note">更改账号资料、主题、下载目录或工作台设置前自动保存；最多保留 20 个版本，不含 Cookie、下载记录和文件。</p><div class="directory-actions auto-backup-actions"><button class="button button-secondary button-small" data-action="create-automatic-backup">立即备份</button><button class="button button-secondary button-small" data-action="open-automatic-backups-directory">打开备份目录</button></div><div id="automatic-backup-list" class="automatic-backup-list" role="list" aria-label="自动备份历史"></div><div class="setting-row"><div><h3>快捷键帮助</h3><p>查看账号切换、网页导航和缩放快捷键。</p></div><button class="button button-secondary button-small" data-action="shortcut-help">查看快捷键</button></div></div><div class="settings-card" id="data-health-card" hidden><div class="settings-card-heading"><span class="stat-icon sand">${icon('info')}</span><div><h2>数据文件自检</h2><p>启动时发现无法读取的配置文件时，会先保留原文件副本；可打开目录检查并恢复。</p></div></div><div id="data-health-messages" class="data-health-messages" role="status" aria-live="polite"></div><div class="setting-row"><div><h3>本机数据目录</h3><p>异常原文件以 <code>.invalid-时间戳.bak</code> 结尾保存。</p></div><button class="button button-secondary button-small" data-action="open-data-directory">打开数据目录</button></div></div></div>`);
      const select = $('workspace-preset-select');
      select.addEventListener('change', () => {
        $('workspace-preset-status').textContent = '';
        syncWorkspacePresetButtons();
      });
      $('workspace-preset-name').addEventListener('keydown', event => { if (event.key === 'Enter') { event.preventDefault(); document.querySelector('[data-action="save-workspace-preset"]').click(); } });
    }
    function syncWorkspacePresetButtons() {
      const select = $('workspace-preset-select');
      if (!select) return;
      const presets = workspace().presets || [];
      const selected = Boolean(select.value && presets.some(preset => preset.id === select.value));
      document.querySelector('[data-action="apply-workspace-preset"]').disabled = !ready || !selected;
      document.querySelector('[data-action="remove-workspace-preset"]').disabled = !ready || !selected;
      document.querySelector('[data-action="save-workspace-preset"]').disabled = !ready || !snapshot.state.selectedAccountId || presets.length >= 20;
      select.disabled = !ready || presets.length === 0;
    }
    function renderAutomaticBackups() {
      const container = $('automatic-backup-list');
      if (!container) return;
      const backups = snapshot.app?.automaticBackups || [];
      const limit = snapshot.app?.maxAutomaticBackups || 20;
      $('automatic-backup-count').textContent = `${backups.length} / ${limit}`;
      const renderKey = JSON.stringify([ready, backups, limit]);
      if (container.dataset.renderKey === renderKey) return;
      container.dataset.renderKey = renderKey;
      container.innerHTML = backups.length ? backups.map(backup => {
        const date = new Date(backup.createdAt);
        const label = Number.isNaN(date.getTime()) ? backup.createdAt : date.toLocaleString('zh-CN');
        const theme = T.getTheme(backup.theme).name;
        return `<article class="automatic-backup-row" role="listitem"><div class="automatic-backup-copy"><strong>${esc(label)}</strong><small>${backup.accounts} 个账号 · ${esc(theme)} · ${backup.presets} 个预设 · ${Math.max(1, Math.round(backup.bytes / 1024))} KB</small></div><div class="directory-actions"><button class="button button-secondary button-small" data-action="restore-automatic-backup" data-id="${esc(backup.id)}" ${ready ? '' : 'disabled'}>恢复此版本</button><button class="button button-secondary button-small" data-action="remove-automatic-backup" data-id="${esc(backup.id)}" ${ready ? '' : 'disabled'} aria-label="删除备份 ${esc(label)}">删除</button></div></article>`;
      }).join('') : '<p class="automatic-backup-empty">账号有变更后，会在这里留下可恢复的版本。</p>';
    }
    function renderWorkspacePresets() {
      const select = $('workspace-preset-select');
      if (!select) return;
      const presets = workspace().presets || [];
      const selectedId = select.value;
      const accountNames = accounts().map(account => [account.id, account.name]);
      const renderKey = JSON.stringify([ready, presets, accountNames]);
      if (select.dataset.renderKey !== renderKey) {
        select.innerHTML = `<option value="">选择一个预设</option>${presets.map(preset => {
          const primary = accounts().find(account => account.id === preset.primaryAccountId)?.name || '主账号已移除';
          const secondary = preset.splitEnabled ? (accounts().find(account => account.id === preset.secondaryAccountId)?.name || '副账号已移除') : '单屏';
          return `<option value="${esc(preset.id)}">${esc(preset.name)} · ${esc(primary)} / ${esc(secondary)}</option>`;
        }).join('')}`;
        select.dataset.renderKey = renderKey;
        if (presets.some(preset => preset.id === selectedId)) select.value = selectedId;
      }
      syncWorkspacePresetButtons();
      renderAutomaticBackups();
      const card = $('data-health-card');
      const warnings = snapshot.app?.warnings || [];
      card.hidden = warnings.length === 0;
      $('data-health-messages').innerHTML = warnings.map(message => `<p>${esc(message)}</p>`).join('');
    }
    document.querySelector('.settings-note p').textContent = '移除管理项不会注销远端账号。清除本机登录资料需确认；登录、退出登录与账号状态以豆包网页为准。';
    renderDesktopDataTools();
    bindThemePicker(async id => {
      const next = await call('setTheme', id);
      if (next?.app?.theme !== id) throw new Error('桌面主题保存结果无效，请重试。');
      acceptSnapshot(next);
    });

    document.addEventListener('click', event => {
      const target = event.target.closest('[data-action]');
      if (!target) { document.querySelectorAll('.card-menu[open]').forEach(menu => { if (!menu.contains(event.target)) menu.removeAttribute('open'); }); return; }
      if (target.closest('dialog.is-closing')) return;
      if (!target.disabled) handleDesktopAction(target).catch(report);
    });
    $('account-search').addEventListener('input', event => { search = event.target.value; renderDesktopCards(); });
    $('account-sort-order').addEventListener('change', event => {
      const value = event.target.value;
      if (!ready || !['pinned', 'recent', 'name', 'group'].includes(value)) return;
      persist('setSortOrder', value).catch(report);
    });
    $('workspace-account-select').addEventListener('change', event => { chooseWorkspaceAccount(event.target.value).catch(report); });
    $('secondary-account-select').addEventListener('change', event => { chooseSecondaryAccount(event.target.value).catch(report); });
    $('account-form').addEventListener('submit', event => { event.preventDefault(); submitDesktopAccount().catch(report); });
    const splitter = $('workspace-splitter');
    const panesContainer = $('workspace-panes');
    const updateSplitBadges = ratio => {
      const leftPct = Math.round(ratio * 100);
      const rightPct = 100 - leftPct;
      $('primary-split-badge').textContent = `${leftPct}%`;
      $('secondary-split-badge').textContent = `${rightPct}%`;
      panesContainer.style.setProperty('--split-ratio', String(ratio));
      splitter.setAttribute('aria-valuenow', String(leftPct));
    };
    const finishSplitDrag = async commit => {
      if (!draggingSplit) return;
      const finalRatio = draftSplitRatio;
      draggingSplit = false;
      draftSplitRatio = null;
      splitter.classList.remove('dragging');
      $('primary-split-badge').hidden = true;
      $('secondary-split-badge').hidden = true;
      try {
        if (commit && typeof finalRatio === 'number') await persist('setSplitConfig', { ratio: finalRatio });
        else updateSplitBadges(workspace().splitRatio ?? 0.5);
      } catch (error) { report(error); }
      finally { scheduleWorkspace(); }
    };
    splitter.addEventListener('pointerdown', event => {
      if (!isSplitActive() || event.button !== 0) return;
      event.preventDefault();
      draggingSplit = true;
      draftSplitRatio = workspace().splitRatio ?? 0.5;
      splitter.classList.add('dragging');
      splitter.setPointerCapture(event.pointerId);
      updateSplitBadges(draftSplitRatio);
      $('primary-split-badge').hidden = false;
      $('secondary-split-badge').hidden = false;
      requestWorkspace(null, true).catch(report);
    });
    splitter.addEventListener('pointermove', event => {
      if (!draggingSplit) return;
      const rect = panesContainer.getBoundingClientRect();
      if (rect.width <= 0) return;
      draftSplitRatio = Math.round(Math.max(0.25, Math.min(0.75, (event.clientX - rect.left) / rect.width)) * 1000) / 1000;
      updateSplitBadges(draftSplitRatio);
    });
    splitter.addEventListener('pointerup', () => { finishSplitDrag(true).catch(report); });
    splitter.addEventListener('pointercancel', () => { finishSplitDrag(false).catch(report); });
    splitter.addEventListener('dblclick', async () => {
      if (!isSplitActive()) return;
      try {
        await requestWorkspace(null, true);
        await persist('setSplitConfig', { ratio: 0.5 });
      } catch (error) { report(error); }
      finally { scheduleWorkspace(); }
    });
    splitter.addEventListener('keydown', async event => {
      if (!isSplitActive() || !['ArrowLeft', 'ArrowRight', 'Home'].includes(event.key)) return;
      event.preventDefault();
      const current = workspace().splitRatio ?? 0.5;
      const next = event.key === 'Home' ? 0.5 : Math.max(0.25, Math.min(0.75, Math.round((current + (event.key === 'ArrowRight' ? 0.05 : -0.05)) * 100) / 100));
      try {
        await requestWorkspace(null, true);
        await persist('setSplitConfig', { ratio: next });
      } catch (error) { report(error); }
      finally { scheduleWorkspace(); }
    });
    const desktopQuickSwitcher = createQuickSwitcher({
      extraPages: [{ id: 'health', label: pages.health, hint: '查看加载情况、重试或唤醒页面', icon: 'pulse' }],
      getAccounts: accounts,
      getSelectedId: () => snapshot.state.selectedAccountId,
      getPhaseLabel: id => (isHibernated(id) ? '已休眠' : phaseLabels[phase(id)]),
      openDialog: dialog => showDialog(dialog),
      closeDialog: dialog => motion.closeDialog(dialog),
      onSelectAccount: id => chooseWorkspaceAccount(id, true),
      onNavigate: page => { location.hash = page; },
      onAddAccount: () => accountDialog(),
    });
    function handleDesktopShortcut(payload) {
      if (!payload || disposed || !ready) return;
      const openDialog = document.querySelector('dialog[open]');
      if (payload.action === 'quick-switch') {
        if (!openDialog || openDialog.id === 'quick-switcher') desktopQuickSwitcher.open().catch(report);
        return;
      }
      if (openDialog || modalPending) return;
      const sorted = M.filterAccounts(accounts());
      switch (payload.action) {
        case 'select-index': {
          const target = sorted[payload.index];
          if (target) chooseWorkspaceAccount(target.id, true).catch(report);
          break;
        }
        case 'cycle-next':
        case 'cycle-prev': {
          if (sorted.length < 2) break;
          const idx = sorted.findIndex(item => item.id === snapshot.state.selectedAccountId);
          const step = payload.action === 'cycle-next' ? 1 : -1;
          const next = sorted[(Math.max(0, idx) + step + sorted.length) % sorted.length];
          if (next) chooseWorkspaceAccount(next.id, true).catch(report);
          break;
        }
        case 'toggle-rail':
          if (document.body.dataset.page === 'workspace') handleDesktopAction($('account-rail-toggle')).catch(report);
          break;
        case 'reload':
          if (document.body.dataset.page === 'workspace' && selected()) handleDesktopAction({ dataset: { action: 'reload-account', pane: 'primary' } }).catch(report);
          break;
        case 'go-back':
          if (document.body.dataset.page === 'workspace' && selected()) handleDesktopAction({ dataset: { action: 'nav-back', pane: 'primary' } }).catch(report);
          break;
        case 'go-forward':
          if (document.body.dataset.page === 'workspace' && selected()) handleDesktopAction({ dataset: { action: 'nav-forward', pane: 'primary' } }).catch(report);
          break;
        case 'zoom-in':
        case 'zoom-out':
        case 'zoom-reset':
          if (document.body.dataset.page === 'workspace' && selected()) handleDesktopAction({ dataset: { action: payload.action, pane: 'primary' } }).catch(report);
          break;
      }
    }
    document.addEventListener('keydown', event => {
      if (typeof bridge.onShortcut !== 'function') {
        const mod = event.ctrlKey || event.metaKey;
        if (mod && !event.altKey && !event.shiftKey && event.key.toLowerCase() === 'k') { event.preventDefault(); handleDesktopShortcut({ action: 'quick-switch' }); return; }
      }
      if (event.key === '/' && !event.ctrlKey && !event.metaKey && !event.altKey && !document.querySelector('dialog[open]') && !/INPUT|TEXTAREA|SELECT/.test(event.target.tagName) && !$('page-overview').hidden) { event.preventDefault(); $('account-search').focus(); }
      if (event.key === 'Escape') closeMenus();
    });
    const dialogs = [...document.querySelectorAll('dialog')];
    const dialogObserver = new MutationObserver(records => {
      if (records.some(record => record.target.open)) requestWorkspace(null, true).catch(report);
      scheduleWorkspace();
    });
    dialogs.forEach(dialog => {
      dialogObserver.observe(dialog, { attributes: true, attributeFilter: ['open'] });
      dialog.addEventListener('cancel', event => {
        event.preventDefault();
        if (!saving && !confirming) motion.closeDialog(dialog);
      });
      dialog.addEventListener('close', () => { if (dialog.id === 'info-dialog') confirmAction = null; scheduleWorkspace(); });
    });
    const resizeObserver = new ResizeObserver(scheduleWorkspace);
    resizeObserver.observe(canvas);
    if (secondaryCanvas) resizeObserver.observe(secondaryCanvas);
    window.addEventListener('resize', scheduleWorkspace);
    window.addEventListener('scroll', scheduleWorkspace, true);
    window.addEventListener('hashchange', navigateDesktop);
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) requestWorkspace(null).catch(report);
      else scheduleWorkspace();
    });
    renderDesktop();
    navigateDesktop();
    try {
      const subscription = bridge.subscribe(next => { try { acceptSnapshot(next); } catch (error) { report(error); } });
      const storeUnsubscribe = stop => {
        if (typeof stop !== 'function') return;
        if (disposed) { Promise.resolve().then(stop).catch(() => {}); } else unsubscribe = stop;
      };
      if (subscription && typeof subscription.then === 'function') subscription.then(storeUnsubscribe).catch(report);
      else storeUnsubscribe(subscription);
    } catch (error) { report(error); }
    try {
      if (typeof bridge.onShortcut === 'function') {
        const stopShortcut = bridge.onShortcut(payload => { try { handleDesktopShortcut(payload); } catch (error) { report(error); } });
        if (typeof stopShortcut === 'function') unsubscribeShortcut = stopShortcut;
      }
    } catch (error) { report(error); }
    refreshState().catch(report);
    window.addEventListener('beforeunload', () => {
      disposed = true;
      if (frame) cancelAnimationFrame(frame);
      clearTimeout(notificationTimer);
      resizeObserver.disconnect();
      dialogObserver.disconnect();
      if (unsubscribe) Promise.resolve().then(unsubscribe).catch(() => {});
      if (unsubscribeShortcut) Promise.resolve().then(unsubscribeShortcut).catch(() => {});
      // Main also owns lifecycle cleanup; do not leave rejected teardown IPCs.
      Promise.resolve().then(() => bridge.hideWorkspace()).catch(() => {});
    }, { once: true });
  }
})();
