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
  // Desktop data belongs to the main process. Never read or migrate demo storage here.
  if (window.doubaoDesktop) { startDesktop(window.doubaoDesktop); return; }
  bindThemePicker(id => { localStorage.setItem(T.STORAGE_KEY, id); });
  let storageAvailable = true;
  let raw = null;
  try { raw = localStorage.getItem(M.STORAGE_KEY); } catch { storageAvailable = false; }
  let state = M.loadState(raw);
  let activeGroup = '全部';
  let query = '';
  let listView = false;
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
    const accounts = M.filterAccounts(state.accounts, query, activeGroup);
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
      case 'delete':
        if (account) showInfo('移除这个演示账号？', `<p>将移除「${esc(account.name)}」的原型资料。</p><p>这里只操作演示数据，不会退出、注销或删除任何真实豆包账号。</p>`, () => { state = M.removeAccount(state, id); save(); render(); toast('演示账号已移除。'); });
        break;
      case 'reset': showInfo('恢复最初的演示数据？', '<p>你添加和修改的演示账号将被清除，恢复为最初的六个示例；卡片密度也会恢复。</p><p>此操作不影响任何真实豆包账号。</p>', () => { state = M.createInitialState(); query = ''; activeGroup = '全部'; $('account-search').value = ''; save(); render(); toast('已恢复初始演示。'); }); break;
      case 'confirm': { const callback = confirmation; confirmation = null; motion.closeDialog($('info-dialog')); if (callback) callback(); break; }
      case 'close-dialog': motion.closeDialog(target.closest('dialog')); confirmation = null; break;
    }
  });
  $('account-search').addEventListener('input', event => { query = event.target.value; renderCards(); });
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
    if (event.key === '/' && !event.ctrlKey && !event.metaKey && !event.altKey && !document.querySelector('dialog[open]') && !/INPUT|TEXTAREA|SELECT/.test(event.target.tagName) && !$('page-overview').hidden) { event.preventDefault(); $('account-search').focus(); }
    if (event.key === 'Escape') document.querySelectorAll('.card-menu[open]').forEach(menu => menu.removeAttribute('open'));
  });
  $('info-dialog').addEventListener('close', () => { confirmation = null; });
  document.querySelectorAll('dialog').forEach(dialog => dialog.addEventListener('cancel', event => {
    event.preventDefault();
    motion.closeDialog(dialog);
  }));
  window.addEventListener('hashchange', navigate);
  render(); navigate();

  function startDesktop(bridge) {
    const pages = { overview: '账号总览', workspace: '网页工作台', downloads: '下载中心', settings: '偏好设置' };
    const phaseLabels = { idle: '尚未打开', loading: '页面加载中', loaded: '页面已加载', error: '加载失败' };
    let snapshot = { state: { version: 2, accounts: [], selectedAccountId: null, density: 'comfortable' }, runtime: {}, downloads: [], app: {} };
    let ready = false;
    let readError = '';
    let fetching = false;
    let revision = 0;
    let group = '全部';
    let search = '';
    let useList = false;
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
    let workspaceSignature = '';
    let accountSelectorSignature = '';
    let downloadSignature = '';
    let settingsSignature = '';
    let accountRailVisible = false;
    let workspaceTransitioning = false;
    let navigationGeneration = 0;
    const pending = new Set();
    const canvas = document.querySelector('.web-canvas');

    const accounts = () => snapshot.state.accounts;
    const selected = () => accounts().find(account => account.id === snapshot.state.selectedAccountId);
    const runtime = id => snapshot.runtime?.[id] || {};
    const phase = id => Object.hasOwn(phaseLabels, runtime(id).phase) ? runtime(id).phase : 'idle';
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
    function acceptSnapshot(next) {
      if (!next || next.state?.version !== 2 || !Array.isArray(next.state.accounts)) throw new Error('无法读取桌面账号数据，请重试。');
      if (disposed) return;
      const resumeWorkspace = !ready && !location.hash && next.state.accounts.some(account => account.id === next.state.selectedAccountId);
      const previousId = snapshot.state.selectedAccountId;
      const wasError = phase(previousId) === 'error';
      snapshot = next;
      ready = true;
      readError = '';
      revision += 1;
      renderDesktop();
      // Existing users return to the actual working page, not another mostly
      // empty management screen. Explicit navigation and first-run stay intact.
      if (resumeWorkspace) location.replace('#workspace');
      // Runtime/download events need not resend identical native bounds.
      if (previousId !== snapshot.state.selectedAccountId || wasError !== (phase(snapshot.state.selectedAccountId) === 'error')) scheduleWorkspace();
    }

    // Coalesce layout events and serialize native operations. A stale queued show
    // cannot bring the view back over a dialog or a newer account selection.
    let workspaceQueue = Promise.resolve();
    let workspaceRequest = workspaceQueue;
    let workspaceKey = null;
    let workspaceGeneration = 0;
    function workspacePayload() {
      const account = selected();
      if (!ready || disposed || modalPending || switching || suspended || workspaceTransitioning || document.hidden || $('page-workspace').hidden || document.querySelector('dialog[open]') || !account || phase(account.id) === 'error') return null;
      const rect = canvas.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0 || rect.bottom <= 0 || rect.right <= 0 || rect.top >= innerHeight || rect.left >= innerWidth) return null;
      return { accountId: account.id, bounds: { x: rect.x, y: rect.y, width: rect.width, height: rect.height }, visible: true };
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
        if (payload && workspacePayload()?.accountId !== payload.accountId) {
          if (generation === workspaceGeneration) workspaceKey = null;
          return;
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

    function desktopCard(account) {
      const id = esc(account.id);
      const accountPhase = phase(account.id);
      return `<article class="account-card" data-account-id="${id}"><div class="card-top">${avatar(account)}<div class="account-name-wrap"><h3 class="account-name" title="${esc(account.name)}">${esc(account.name)}</h3><div class="account-status phase-${accountPhase}"><span class="status-dot"></span>${phaseLabels[accountPhase]}</div></div><div class="account-actions"><button class="icon-button pin-button ${account.pinned ? 'pinned' : ''}" data-action="pin" data-id="${id}" aria-label="${account.pinned ? '取消置顶' : '置顶'}：${esc(account.name)}" aria-pressed="${!!account.pinned}" title="${account.pinned ? '取消置顶' : '置顶'}">${icon('star')}</button><details class="card-menu"><summary class="icon-button" aria-label="${esc(account.name)}的更多操作">${icon('more')}</summary><div class="menu-content"><button data-action="edit" data-id="${id}">${icon('edit')}编辑账号</button><button data-action="clear-account-data" data-id="${id}">${icon('lock')}清除本机登录资料</button><button data-action="delete" data-id="${id}" class="danger-text">${icon('trash')}移除账号</button></div></details></div></div><p class="card-note" ${account.note ? '' : 'hidden'}>${esc(account.note || '')}</p><div class="card-bottom"><span class="group-tag">${icon('folder')}${esc(account.group)}</span><button class="open-account" data-action="open" data-id="${id}" aria-label="打开账号：${esc(account.name)}">打开账号${icon('arrow')}</button></div></article>`;
    }
    function renderDesktopFilters() {
      $('group-filters').innerHTML = ['全部', ...groups()].map(name => {
        const count = name === '全部' ? accounts().length : accounts().filter(account => account.group === name).length;
        return `<button class="filter-tab ${name === group ? 'active' : ''}" data-action="filter" data-group="${esc(name)}" aria-pressed="${name === group}">${esc(name)}<span>${count}</span></button>`;
      }).join('');
    }
    function renderDesktopCards() {
      const filtered = M.filterAccounts(accounts(), search, group);
      $('account-grid').classList.toggle('list-view', useList);
      $('account-grid').classList.toggle('compact', snapshot.state.density === 'compact');
      $('result-count').textContent = filtered.length;
      if (!ready) {
        $('account-grid').innerHTML = `<div class="no-results">${icon('layers')}<h3>${readError ? '暂时无法读取账号' : '正在读取本机账号'}</h3><p>${esc(readError || '仅加载桌面数据，不导入浏览器演示账号。')}</p>${readError ? '<button class="button button-secondary button-small" data-action="retry-state">重试读取</button>' : ''}</div>`;
      } else {
        $('account-grid').innerHTML = filtered.length ? filtered.map(desktopCard).join('') : `<div class="no-results">${icon(accounts().length ? 'search' : 'plus')}<h3>${accounts().length ? '没有找到匹配的账号' : '新建第一个账号空间'}</h3><p>${accounts().length ? '试试其他关键词，或切换账号分组。' : '创建后在豆包网页中登录，账号资料保存在本机。'}</p><button class="button button-secondary button-small" data-action="${accounts().length ? 'clear-filter' : 'add'}">${accounts().length ? '清除筛选' : '新建账号'}</button></div>`;
      }
      ['grid', 'list'].forEach(view => {
        const button = document.querySelector(`[data-action="view-${view}"]`);
        const active = useList === (view === 'list');
        button.classList.toggle('selected', active);
        button.setAttribute('aria-pressed', String(active));
      });
    }
    function renderDesktopWorkspace() {
      const account = selected();
      $('workspace-accounts').innerHTML = accounts().length ? M.filterAccounts(accounts()).map(item => `<button class="rail-account ${item.id === snapshot.state.selectedAccountId ? 'selected' : ''}" data-action="select-account" data-id="${esc(item.id)}" aria-pressed="${item.id === snapshot.state.selectedAccountId}">${avatar(item)}<span><strong>${esc(item.name)}</strong><small>${esc(item.group)} · ${phaseLabels[phase(item.id)]}</small></span></button>`).join('') : '<p class="rail-empty">还没有账号，点击上方加号新建独立空间。</p>';
      const selectorKey = JSON.stringify(accounts().map(item => [item.id, item.name, item.group]));
      const selector = $('workspace-account-select');
      if (selectorKey !== accountSelectorSignature) {
        accountSelectorSignature = selectorKey;
        selector.innerHTML = accounts().length ? M.filterAccounts(accounts()).map(item => `<option value="${esc(item.id)}">${esc(item.name)} · ${esc(item.group)}</option>`).join('') : '<option value="">尚未创建账号</option>';
      }
      if (selector.value !== (account?.id || '')) selector.value = account?.id || '';
      selector.disabled = !ready || !account;
      selector.title = account ? `切换账号：${account.name}` : '请先新建账号';
      $('workspace-selected-avatar').innerHTML = account ? avatar(account) : icon('layers');
      $('workspace-create-account').hidden = !!account;
      $('workspace-status').textContent = account ? phaseLabels[phase(account.id)] : '尚未打开';
      document.querySelectorAll('[data-action="reload-account"], [data-action="open-account-window"]').forEach(button => { button.disabled = !ready || !account; });
      const accountPhase = account ? phase(account.id) : 'idle';
      $('workspace-fallback-title').textContent = !account ? '选择账号，打开独立空间' : accountPhase === 'error' ? '页面加载失败，请重试' : phaseLabels[accountPhase];
      $('workspace-fallback-description').textContent = !account ? '新建账号后即可在这里登录豆包。' : accountPhase === 'error' ? `${runtime(account.id).error || '网页暂时无法打开。'} 请重试，或使用独立窗口。` : '正在打开豆包网页，登录状态以网页为准。';
      $('workspace-retry').hidden = !account || accountPhase !== 'error';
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
      $('downloads-count').textContent = `${downloads.length} 个真实下载`;
      $('desktop-downloads').innerHTML = downloads.length ? `<div class="download-list">${downloads.map(item => {
        const total = Math.max(0, Number(item.totalBytes) || 0);
        const received = Math.max(0, Number(item.receivedBytes) || 0);
        const percent = total ? Math.min(100, Math.round(received / total * 100)) : null;
        const size = `${formatBytes(received)} / ${total ? formatBytes(total) : '大小未知'}`;
        const progress = item.state === 'progressing' ? `<progress ${total ? `value="${Math.min(received, total)}" max="${total}"` : ''} aria-label="${esc(item.filename)}下载进度"></progress>` : '';
        const date = new Date(item.startedAt);
        const started = Number.isNaN(date.getTime()) ? '' : date.toLocaleString('zh-CN');
        return `<article class="download-item"><span class="stat-icon blue">${icon('download')}</span><div class="download-details"><h2 title="${esc(item.filename)}">${esc(item.filename)}</h2><p>${esc(item.accountName || '已移除的账号')}<span> · ${esc(labels[item.state] || '状态未知')}${item.state === 'progressing' && percent !== null ? ` ${percent}%` : ''}</span></p>${progress}<small>${esc(size)}${started ? ` · ${esc(started)}` : ''}</small></div><button class="button button-secondary button-small" data-action="reveal-download" data-id="${esc(item.id)}" ${item.path ? '' : 'disabled'} aria-label="打开${esc(item.filename)}所在位置">打开位置</button></article>`;
      }).join('')}</div>` : `<div class="empty-panel"><span class="empty-illustration">${icon('download')}</span><div class="empty-copy"><h2>${ready ? '还没有下载记录' : readError ? '暂时无法读取下载记录' : '正在读取下载记录'}</h2><p>${ready ? '从豆包网页下载的文件会自动按账号归档。' : esc(readError || '正在读取本机记录。')}</p></div><button class="button button-secondary" data-action="${readError && !ready ? 'retry-state' : 'go-workspace'}">${readError && !ready ? '重试读取' : '打开网页工作台'}${icon('arrow')}</button></div>`;
    }
    function renderDesktop() {
      document.body.classList.toggle('accounts-empty', ready && accounts().length === 0);
      $('nav-count').textContent = accounts().length;
      $('stat-total').textContent = accounts().length;
      $('stat-ready').textContent = accounts().filter(account => phase(account.id) === 'loaded').length;
      $('stat-groups').textContent = new Set(accounts().map(account => account.group)).size;
      const accountKey = JSON.stringify([snapshot.state.accounts, snapshot.state.density, accounts().map(account => phase(account.id)), ready, readError]);
      if (accountKey !== accountSignature) { accountSignature = accountKey; renderDesktopFilters(); renderDesktopCards(); }
      // Workspace markup only displays phase/error metadata. Page title and URL
      // changes are frequent in an SPA and should not rebuild the full account rail.
      const selectedRuntimeError = runtime(snapshot.state.selectedAccountId).error || '';
      const workspaceState = JSON.stringify([snapshot.state.accounts, snapshot.state.selectedAccountId, accounts().map(account => phase(account.id)), selectedRuntimeError, ready]);
      if (workspaceState !== workspaceSignature) { workspaceSignature = workspaceState; renderDesktopWorkspace(); }
      const downloadsKey = JSON.stringify([snapshot.downloads, ready, readError]);
      if (downloadsKey !== downloadSignature) { downloadSignature = downloadsKey; renderDownloads(); }
      const settingsKey = JSON.stringify([snapshot.app, ready, readError]);
      if (settingsKey !== settingsSignature) {
        settingsSignature = settingsKey;
        themeReady = ready;
        renderTheme(snapshot.app?.theme);
        $('data-directory').textContent = snapshot.app?.dataPath || '尚未读取';
        $('downloads-directory').textContent = snapshot.app?.downloadsPath || '尚未读取';
        $('desktop-storage-status').textContent = ready ? '主进程本机持久化' : readError ? '读取失败' : '正在读取';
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
      const { action, id } = target.dataset;
      const account = accounts().find(item => item.id === id);
      if (action === 'open' || action === 'select-account') {
        if (account) await chooseWorkspaceAccount(id, action === 'open');
        return;
      }
      const key = `${action}:${id || ''}`;
      if (pending.has(key)) return;
      pending.add(key);
      try {
        switch (action) {
          case 'add': await accountDialog(); break;
          case 'edit': if (account) await accountDialog(id); break;
          case 'pin': if (account) await persist('updateAccount', { id: account.id, name: account.name, group: account.group, note: account.note, color: account.color, pinned: !account.pinned }); break;
          case 'toggle-account-rail':
            await requestWorkspace(null, true);
            accountRailVisible = !accountRailVisible;
            document.body.classList.toggle('workspace-rail-open', accountRailVisible);
            $('account-rail-toggle').setAttribute('aria-expanded', String(accountRailVisible));
            $('account-rail-toggle').setAttribute('aria-label', accountRailVisible ? '收起账号列表' : '展开账号列表');
            $('account-rail-toggle').title = accountRailVisible ? '收起账号列表' : '展开账号列表';
            scheduleWorkspace();
            break;
          case 'filter': group = target.dataset.group; renderDesktopFilters(); renderDesktopCards(); motion.refresh($('account-grid')); break;
          case 'clear-filter': group = '全部'; search = ''; $('account-search').value = ''; renderDesktopFilters(); renderDesktopCards(); motion.refresh($('account-grid')); break;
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
          case 'reload-account':
            if (selected()) { await call('reloadAccount', selected().id); scheduleWorkspace(); }
            break;
          case 'open-account-window': if (selected()) await call('openAccountWindow', selected().id); break;
          case 'choose-download-directory': await withoutWorkspace(() => persist('chooseDownloadDirectory')); break;
          case 'open-downloads-directory': await call('openDownloadsDirectory'); break;
          case 'open-data-directory': await call('openDataDirectory'); break;
          case 'reveal-download': await call('revealDownload', id); break;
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
      const fields = { name, group: $('form-group').value, note: $('form-note').value, color: old?.color || M.COLORS[accounts().length % M.COLORS.length] };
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
    document.querySelector('.prototype-badge').innerHTML = `<span></span>桌面版 · 独立账号空间${icon('info')}`;
    $('overview-title').textContent = '账号总览';
    document.querySelector('.filter-toolbar').append(document.querySelector('.view-switch'));
    document.querySelectorAll('.nav-item').forEach(link => { const label = pages[link.dataset.page]; link.title = label; link.setAttribute('aria-label', label); });
    document.querySelector('.account-rail').id = 'workspace-account-rail';
    document.querySelector('.web-toolbar').insertAdjacentHTML('afterbegin', `<button id="account-rail-toggle" class="icon-button account-rail-toggle" data-action="toggle-account-rail" aria-label="展开账号列表" title="展开账号列表" aria-controls="workspace-account-rail" aria-expanded="false">${icon('list')}</button>`);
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
    $('storage-status').closest('.settings-card').innerHTML = `<div class="settings-card-heading"><span class="stat-icon blue">${icon('lock')}</span><div><h2>本机数据与下载</h2><p>独立空间保存在本机，登录状态以网页为准。</p></div></div><div class="setting-row"><div><h3>账号与布局保存</h3><p>由桌面主进程持久化，不读取浏览器演示数据。</p></div><span class="subtle-badge" id="desktop-storage-status">正在读取</span></div><div class="setting-row directory-setting"><div><h3>本地数据目录</h3><p class="directory-path" id="data-directory">尚未读取</p><p>包含账号配置和独立空间资料，请妥善保管。</p></div><button class="button button-secondary button-small" data-action="open-data-directory">打开数据目录</button></div><div class="setting-row directory-setting"><div><h3>下载根目录</h3><p class="directory-path" id="downloads-directory">尚未读取</p></div><div class="directory-actions"><button class="button button-secondary button-small" data-action="choose-download-directory">选择下载目录</button><button class="button button-secondary button-small" data-action="open-downloads-directory">打开下载目录</button></div></div>`;
    document.querySelector('.settings-note p').textContent = '移除管理项不会注销远端账号。清除本机登录资料需确认；登录、退出登录与账号状态以豆包网页为准。';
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
    $('workspace-account-select').addEventListener('change', event => { chooseWorkspaceAccount(event.target.value).catch(report); });
    $('account-form').addEventListener('submit', event => { event.preventDefault(); submitDesktopAccount().catch(report); });
    document.addEventListener('keydown', event => {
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
    refreshState().catch(report);
    window.addEventListener('beforeunload', () => {
      disposed = true;
      if (frame) cancelAnimationFrame(frame);
      clearTimeout(notificationTimer);
      resizeObserver.disconnect();
      dialogObserver.disconnect();
      if (unsubscribe) Promise.resolve().then(unsubscribe).catch(() => {});
      // Main also owns lifecycle cleanup; do not leave rejected teardown IPCs.
      Promise.resolve().then(() => bridge.hideWorkspace()).catch(() => {});
    }, { once: true });
  }
})();
