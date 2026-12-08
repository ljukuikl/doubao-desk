import assert from 'node:assert/strict';

// Independent expectations from the approved themes.css, not from applied CSS variables.
const THEMES = [
  { id: 'cream', scheme: 'light', background: 'rgb(250, 249, 246)' },
  { id: 'graphite', scheme: 'dark', background: 'rgb(23, 27, 34)' },
  { id: 'blue', scheme: 'light', background: 'rgb(241, 246, 252)' },
  { id: 'sage', scheme: 'light', background: 'rgb(242, 247, 242)' },
  { id: 'violet', scheme: 'light', background: 'rgb(247, 243, 252)' },
];
const RADIO_SELECTOR = '#theme-picker input[type="radio"][name="desk-theme"]';

async function reloadThemeUi({ send, evaluate, until }, label) {
  const before = (await send('Page.getFrameTree')).frameTree.frame.loaderId;
  await send('Page.reload');
  // Do not let the old document satisfy a reload/persistence assertion.
  await until(async () => (await send('Page.getFrameTree')).frameTree.frame.loaderId !== before, `${label}: new document`);
  await until(() => evaluate(`document.readyState === 'complete' && Boolean(window.DeskThemes) && document.querySelectorAll(${JSON.stringify(RADIO_SELECTOR)}).length === 5`), label);
}

export async function runBrowserThemeChecks(context) {
  const { evaluate, send, until, screenshot, selectPage, assertNoOverflow, passed } = context;
  const screenshots = [];
  const ids = THEMES.map(theme => theme.id);
  const contract = await evaluate(`
    const picker = document.getElementById('theme-picker');
    const radios = [...document.querySelectorAll(${JSON.stringify(RADIO_SELECTOR)})];
    const api = window.DeskThemes;
    ({
      pickerTag: picker?.tagName,
      legend: picker?.querySelector('legend')?.textContent.trim(),
      statusRole: document.getElementById('theme-save-status')?.getAttribute('role'),
      radios: radios.map(radio => ({
        value: radio.value,
        enabled: !radio.disabled && !picker.disabled,
        labeledOption: [...(radio.labels || [])].some(label => radio.closest('.theme-option[data-theme-option]')?.contains(label)),
      })),
      api: api ? {
        defaultTheme: api.DEFAULT_THEME,
        storageKey: api.STORAGE_KEY,
        themes: Array.isArray(api.THEMES) ? api.THEMES.map(({ id, name, description, scheme, bg }) => ({ id, name, description, scheme, bg })) : null,
        methods: ['isThemeId', 'normalizeTheme', 'getTheme', 'applyTheme'].map(name => [name, typeof api[name]]),
      } : null,
    });
  `);
  assert.equal(contract.pickerTag, 'FIELDSET');
  assert.ok(contract.legend, 'theme picker needs a visible group label');
  assert.equal(contract.statusRole, 'status');
  assert.deepEqual(contract.radios.map(radio => radio.value).sort(), [...ids].sort());
  assert.ok(contract.radios.every(radio => radio.enabled && radio.labeledOption), 'each browser theme must have an enabled radio and an associated option label');
  assert.ok(contract.api, 'window.DeskThemes must be shared by the browser UI');
  assert.equal(contract.api.defaultTheme, 'cream');
  assert.ok(typeof contract.api.storageKey === 'string' && contract.api.storageKey.trim(), 'shared theme API must provide its storage key');
  const THEME_STORAGE_KEY = contract.api.storageKey;
  assert.deepEqual(contract.api.methods, ['isThemeId', 'normalizeTheme', 'getTheme', 'applyTheme'].map(name => [name, 'function']));
  assert.deepEqual(contract.api.themes?.map(theme => theme.id).sort(), [...ids].sort());
  for (const theme of contract.api.themes) {
    for (const field of ['name', 'description', 'bg']) assert.ok(typeof theme[field] === 'string' && theme[field].trim(), `${theme.id} needs ${field}`);
    assert.equal(theme.scheme, THEMES.find(expected => expected.id === theme.id).scheme);
  }
  const validation = await evaluate(`({
    valid: ${JSON.stringify(ids)}.map(id => window.DeskThemes.isThemeId(id) && window.DeskThemes.normalizeTheme(id) === id && window.DeskThemes.getTheme(id).id === id),
    invalid: ['not-a-theme', '__proto__', 'GRAPHITE', '"graphite"', '', null].map(id => !window.DeskThemes.isThemeId(id) && window.DeskThemes.normalizeTheme(id) === 'cream'),
  })`);
  assert.ok(validation.valid.every(Boolean));
  assert.ok(validation.invalid.every(Boolean));
  passed('shared theme API and five labeled, accessible browser theme radios match the contract');

  async function readTheme() {
    return evaluate(`
      const root = document.documentElement;
      const status = document.getElementById('theme-save-status');
      const style = getComputedStyle(root);
      ({
        id: root.dataset.theme,
        rootBackground: style.backgroundColor,
        bodyBackground: getComputedStyle(document.body).backgroundColor,
        transitioning: root.classList.contains('theme-transitioning'),
        backgroundAnimating: [root, document.body].some(element => element.getAnimations().some(animation => animation.effect.getKeyframes().some(frame => 'backgroundColor' in frame || 'background' in frame))),
        scheme: style.colorScheme,
        pickerDisabled: document.getElementById('theme-picker').disabled,
        pickerBusy: document.getElementById('theme-picker').getAttribute('aria-busy'),
        checked: [...document.querySelectorAll(${JSON.stringify(RADIO_SELECTOR + ':checked')})].map(radio => radio.value),
        label: document.getElementById('current-theme-label')?.textContent.trim(),
        stored: localStorage.getItem(${JSON.stringify(THEME_STORAGE_KEY)}),
        status: status ? {
          state: status.dataset.state,
          text: status.textContent.trim(),
          visible: !status.hidden && getComputedStyle(status).visibility !== 'hidden' && status.getClientRects().length > 0,
        } : null,
      });
    `);
  }
  async function assertTheme(id, { checkStorage = true } = {}) {
    const theme = THEMES.find(item => item.id === id);
    const name = contract.api.themes.find(item => item.id === id).name;
    await until(async () => {
      const current = await readTheme();
      return current.id === id && current.checked.length === 1 && current.checked[0] === id && current.label?.includes(name) && (!checkStorage || current.stored === id) ? current : false;
    }, `theme ${id}: applied, labeled, checked${checkStorage ? ' and saved as a plain id' : ''}`);
    // Palette/radio/storage update before the color transition has finished.
    const state = await until(async () => {
      const current = await readTheme();
      return current.id === id && !current.transitioning && !current.backgroundAnimating ? current : false;
    }, `theme ${id}: actual background transition finished`);
    assert.equal(state.rootBackground, theme.background, `${id}: actual html background`);
    assert.equal(state.bodyBackground, theme.background, `${id}: actual body background`);
    assert.equal(state.scheme, theme.scheme, `${id}: actual color-scheme`);
    return state;
  }
  async function assertSavedNotice(id) {
    await until(async () => {
      const state = await readTheme();
      return state.id === id && state.stored === id && state.status?.visible && state.status.text && state.status.state === 'success' && !state.pickerDisabled && state.pickerBusy !== 'true';
    }, `theme ${id}: successful save notification`);
  }
  async function clickTheme(id) {
    await evaluate(`document.querySelector(${JSON.stringify(`${RADIO_SELECTOR}[value="${id}"]`)}).labels[0].click()`);
  }
  async function selectTheme(id) {
    await clickTheme(id);
    await assertTheme(id);
    await assertSavedNotice(id);
  }
  async function preferences() {
    return evaluate(`({
      storage: Object.fromEntries(Object.keys(localStorage).filter(key => key !== ${JSON.stringify(THEME_STORAGE_KEY)}).sort().map(key => [key, localStorage.getItem(key)])),
      accounts: [...document.querySelectorAll('.account-card')].map(card => ({ id: card.dataset.accountId, name: card.querySelector('.account-name').textContent })),
      compact: document.getElementById('account-grid').classList.contains('compact'),
      compactPressed: document.querySelector('[data-action="density-compact"]').getAttribute('aria-pressed'),
      comfortablePressed: document.querySelector('[data-action="density-comfortable"]').getAttribute('aria-pressed'),
      currentAccount: document.getElementById('current-account').textContent.trim(),
    })`);
  }
  const before = await preferences();
  assert.ok(before.compact, 'run theme checks with a non-default density so a preference reset is detectable');
  const accountStorage = await evaluate(`({ key: window.PrototypeModel.STORAGE_KEY, raw: localStorage.getItem(window.PrototypeModel.STORAGE_KEY) })`);
  assert.notEqual(accountStorage.key, THEME_STORAGE_KEY);
  assert.ok(accountStorage.raw, 'existing account preferences must already be saved');
  assert.equal(JSON.parse(accountStorage.raw).density, 'compact');
  const assertPreferences = async () => assert.deepEqual(await preferences(), before, 'theme operations must not change account/density storage or rendered account preferences');
  const capture = async name => { await screenshot(name); screenshots.push(name); };

  await assertTheme('cream', { checkStorage: false });
  // Prime a different theme so even the initial cream iteration makes a real save.
  await selectTheme('violet');
  await assertPreferences();
  for (const theme of THEMES) {
    await selectPage('settings');
    await selectTheme(theme.id);
    await assertPreferences();
    await evaluate("document.getElementById('theme-picker').scrollIntoView({ block: 'nearest' })");
    await capture(`theme-${theme.id}-settings.png`);
    if (theme.id === 'graphite') {
      await selectPage('overview');
      await capture('theme-graphite-overview.png');
      await evaluate("document.querySelector('[data-action=add]').click()");
      try {
        assert.ok(await evaluate("document.getElementById('account-dialog').open"));
        assert.equal(await evaluate("getComputedStyle(document.getElementById('account-dialog')).backgroundColor"), 'rgb(36, 43, 54)');
        assert.equal(await evaluate("getComputedStyle(document.getElementById('account-dialog')).colorScheme"), 'dark');
        await capture('theme-graphite-dialog.png');
      } finally {
        await evaluate("document.querySelector('#account-dialog [data-action=close-dialog]').click()");
        await until(() => evaluate("!document.getElementById('account-dialog').open"), 'graphite account dialog to close');
      }
    }
    for (const page of ['overview', 'workspace', 'downloads', 'settings']) {
      await selectPage(page);
      try { await assertNoOverflow(390, 844); }
      catch (error) { throw new Error(`${theme.id}/${page}: ${error.message}`, { cause: error }); }
    }
    await selectPage('overview');
    await evaluate("document.querySelector('[data-action=add]').click()");
    try {
      assert.ok(await evaluate("document.getElementById('account-dialog').open"));
      await assertNoOverflow(390, 844);
      const dialog = await evaluate("const dialog = document.getElementById('account-dialog'); const rect = dialog.getBoundingClientRect(); ({ left: rect.left, right: rect.right, viewport: innerWidth, width: dialog.clientWidth, contentWidth: dialog.scrollWidth })");
      assert.ok(dialog.left >= -1 && dialog.right <= dialog.viewport + 1, `${theme.id}: mobile dialog must stay inside the viewport`);
      assert.ok(dialog.contentWidth <= dialog.width + 1, `${theme.id}: mobile dialog content must not overflow`);
    } finally {
      await evaluate("document.querySelector('#account-dialog [data-action=close-dialog]').click()");
      await until(() => evaluate("!document.getElementById('account-dialog').open"), `${theme.id}: mobile account dialog to close`);
    }
    await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 960, deviceScaleFactor: 1, mobile: false });
    await selectPage('settings');
    await reloadThemeUi(context, `saved ${theme.id} theme reload`);
    await assertTheme(theme.id);
    await assertPreferences();
  }
  passed('all five themes paint their actual background/color-scheme, update selection/name and survive reload');
  passed('all five themes fit all four pages and the account dialog at 390px without horizontal overflow');

  for (const invalid of ['not-a-theme', 'GRAPHITE', '__proto__', '"graphite"', '{"theme":"graphite"}', '']) {
    await evaluate(`localStorage.setItem(${JSON.stringify(THEME_STORAGE_KEY)}, ${JSON.stringify(invalid)})`);
    await reloadThemeUi(context, `invalid theme storage ${JSON.stringify(invalid)}`);
    // Repairing the invalid stored value is optional; rendering cream is not.
    await assertTheme('cream', { checkStorage: false });
    await assertPreferences();
  }
  await evaluate(`localStorage.removeItem(${JSON.stringify(THEME_STORAGE_KEY)})`);
  await reloadThemeUi(context, 'missing theme storage');
  await assertTheme('cream', { checkStorage: false });
  await assertPreferences();
  passed('invalid, JSON-encoded and missing theme storage fall back to cream without changing account/density preferences');

  await selectTheme('sage');
  try {
    await evaluate(`
      const prototype = Object.getPrototypeOf(localStorage);
      const descriptor = Object.getOwnPropertyDescriptor(prototype, 'setItem');
      if (!descriptor || typeof descriptor.value !== 'function') throw new Error('Storage.setItem descriptor unavailable');
      if (Object.hasOwn(window, '__themeBrowserStoragePatch')) throw new Error('Storage patch already installed');
      const patch = { prototype, descriptor, attempts: [] };
      window.__themeBrowserStoragePatch = patch;
      Object.defineProperty(prototype, 'setItem', { ...descriptor, value: function (...args) {
        if (this === window.localStorage && String(args[0]) === ${JSON.stringify(THEME_STORAGE_KEY)}) {
          patch.attempts.push({ id: String(args[1]), applied: document.documentElement.dataset.theme, pickerDisabled: document.getElementById('theme-picker').disabled });
          throw new DOMException('Simulated theme storage write failure', 'QuotaExceededError');
        }
        return Reflect.apply(descriptor.value, this, args);
      } });
      true;
    `);
    await clickTheme('blue');
    await until(() => evaluate("document.getElementById('theme-save-status').dataset.state === 'error' && Boolean(document.getElementById('theme-save-status').textContent.trim())"), 'failed theme save error status');
    const rolledBack = await assertTheme('sage');
    assert.equal(rolledBack.status.state, 'error');
    assert.equal(rolledBack.pickerDisabled, false, 'theme picker must be usable again after a failed save');
    assert.notEqual(rolledBack.pickerBusy, 'true');
    assert.ok(rolledBack.status.visible && rolledBack.status.text, 'storage failure must be announced visibly');
    const attempts = await evaluate('window.__themeBrowserStoragePatch.attempts');
    assert.ok(attempts.some(attempt => attempt.id === 'blue'), 'the theme write must actually be attempted');
    assert.ok(attempts.filter(attempt => attempt.id === 'blue').every(attempt => attempt.applied === 'sage'), 'do not apply the requested palette before storage succeeds');
    assert.ok(attempts.filter(attempt => attempt.id === 'blue').every(attempt => attempt.pickerDisabled), 'theme picker must be disabled while saving');
    await assertPreferences();
  } finally {
    await evaluate(`
      const patch = window.__themeBrowserStoragePatch;
      if (patch) {
        Object.defineProperty(patch.prototype, 'setItem', patch.descriptor);
        if (Object.getOwnPropertyDescriptor(patch.prototype, 'setItem').value !== patch.descriptor.value) throw new Error('Storage.setItem was not restored');
        delete window.__themeBrowserStoragePatch;
      }
    `);
  }
  await selectTheme('blue');
  await reloadThemeUi(context, 'theme save recovery reload');
  await assertTheme('blue');
  await assertPreferences();
  passed('failed theme writes show an error and restore the previous palette/radio/storage; saving works after prototype restoration');

  await selectTheme('cream');
  const order = contract.radios.map(radio => radio.value);
  let selected = 'cream';
  await evaluate(`document.querySelector(${JSON.stringify(RADIO_SELECTOR + ':checked')}).focus()`);
  for (const [key, windowsVirtualKeyCode, direction] of [['ArrowRight', 39, 1], ['ArrowLeft', 37, -1], ['ArrowLeft', 37, -1], ['ArrowRight', 39, 1]]) {
    selected = order[(order.indexOf(selected) + direction + order.length) % order.length];
    await send('Input.dispatchKeyEvent', { type: 'keyDown', key, code: key, windowsVirtualKeyCode });
    await send('Input.dispatchKeyEvent', { type: 'keyUp', key, code: key, windowsVirtualKeyCode });
    await assertTheme(selected);
    await assertSavedNotice(selected);
    assert.equal(await evaluate('document.activeElement.value'), selected, 'radio arrow navigation must move focus with selection');
    await assertPreferences();
  }
  assert.equal(selected, 'cream');
  await assertTheme('cream');
  await selectPage('settings');
  passed('native radio arrow navigation saves the selected theme, including wraparound, without changing account/density storage');
  // Leave the original reset, responsive and screenshot assertions in their cream theme.
  return screenshots;
}

export async function checkDesktopThemeStorageIsolation(context) {
  const { evaluate, send, until, passed } = context;
  const THEME_STORAGE_KEY = await evaluate('window.DeskThemes.STORAGE_KEY');
  assert.ok(typeof THEME_STORAGE_KEY === 'string' && THEME_STORAGE_KEY.trim());
  const previous = await evaluate(`localStorage.getItem(${JSON.stringify(THEME_STORAGE_KEY)})`);
  let identifier;
  try {
    await evaluate(`localStorage.setItem(${JSON.stringify(THEME_STORAGE_KEY)}, 'graphite')`);
    ({ identifier } = await send('Page.addScriptToEvaluateOnNewDocument', { source: `(() => {
      const key = ${JSON.stringify(THEME_STORAGE_KEY)};
      const prototype = Storage.prototype;
      const probe = { prototype, descriptors: {}, accesses: [] };
      window.__themeBrowserDesktopProbe = probe;
      for (const method of ['getItem', 'setItem', 'removeItem', 'clear']) {
        const descriptor = Object.getOwnPropertyDescriptor(prototype, method);
        probe.descriptors[method] = descriptor;
        Object.defineProperty(prototype, method, { ...descriptor, value: function (...args) {
          if (this === window.localStorage && (method === 'clear' || String(args[0]) === key)) probe.accesses.push(method);
          return Reflect.apply(descriptor.value, this, args);
        } });
      }
      // Exercise the real desktop renderer branch without starting Electron or a web view.
      const snapshot = {
        state: { version: 2, accounts: [], selectedAccountId: null, density: 'comfortable', theme: 'cream' },
        runtime: {}, downloads: [], app: { theme: 'cream' },
      };
      window.doubaoDesktop = {
        getState: async () => snapshot,
        subscribe: () => () => {},
        showWorkspace: async () => {},
        hideWorkspace: async () => {},
      };
    })();` }));
    await reloadThemeUi(context, 'desktop theme storage isolation');
    await until(() => evaluate("document.body.classList.contains('desktop-mode') && document.getElementById('desktop-storage-status')?.textContent === '主进程本机持久化'"), 'desktop bridge snapshot accepted');
    const probe = await evaluate(`({
      accesses: window.__themeBrowserDesktopProbe.accesses,
      stored: Reflect.apply(window.__themeBrowserDesktopProbe.descriptors.getItem.value, localStorage, [${JSON.stringify(THEME_STORAGE_KEY)}]),
      applied: document.documentElement.dataset.theme,
      checked: [...document.querySelectorAll(${JSON.stringify(RADIO_SELECTOR + ':checked')})].map(radio => radio.value),
    })`);
    assert.deepEqual(probe.accesses, [], 'desktop mode must not read, write or clear browser theme storage');
    assert.equal(probe.stored, 'graphite', 'desktop startup must leave the browser preference untouched');
    assert.equal(probe.applied, 'cream', 'desktop startup must use its snapshot/default, not the stored browser graphite theme');
    assert.deepEqual(probe.checked, ['cream']);
    passed('desktop renderer ignores browser theme storage and leaves its independent saved id untouched');
  } finally {
    if (identifier) await send('Page.removeScriptToEvaluateOnNewDocument', { identifier });
    await evaluate(`
      const probe = window.__themeBrowserDesktopProbe;
      if (probe) {
        for (const [method, descriptor] of Object.entries(probe.descriptors)) Object.defineProperty(probe.prototype, method, descriptor);
        delete window.__themeBrowserDesktopProbe;
      }
      const previous = ${JSON.stringify(previous)};
      if (previous === null) localStorage.removeItem(${JSON.stringify(THEME_STORAGE_KEY)});
      else localStorage.setItem(${JSON.stringify(THEME_STORAGE_KEY)}, previous);
    `);
  }
}
