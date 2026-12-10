import assert from 'node:assert/strict';

// Run by browser-smoke.mjs against the real UI, using its existing CDP session.
// Keep observations inside the browser task/frame which starts an animation;
// polling after a click can otherwise miss a correct 240–320ms transition.
const RADIO = '#theme-picker input[name="desk-theme"]';
const BACKGROUNDS = {
  cream: 'rgb(250, 249, 246)', graphite: 'rgb(23, 27, 34)',
  blue: 'rgb(241, 246, 252)', sage: 'rgb(242, 247, 242)', violet: 'rgb(247, 243, 252)',
};
const INSPECT = `element => {
  const style = getComputedStyle(element);
  return {
    open: element.open, hidden: element.hidden,
    transform: style.transform, opacity: style.opacity,
    inlineTransform: element.style.transform, inlineOpacity: element.style.opacity,
    // Backdrop CSS fills belong to the pseudo-element, not the dialog's own
    // WAAPI entrance/exit or residual transform/opacity checks.
    animations: element.getAnimations().filter(animation => !animation.effect?.pseudoElement).map(animation => {
      const effect = animation.effect;
      const timing = effect.getComputedTiming();
      return {
        type: animation.constructor.name, state: animation.playState,
        duration: timing.duration, delay: timing.delay,
        iterations: timing.iterations, endTime: timing.endTime,
        property: animation.transitionProperty || null,
        frames: effect.getKeyframes().map(frame => ({
          opacity: frame.opacity ?? null, transform: frame.transform ?? null,
          y: frame.transform && frame.transform !== 'none' ? new DOMMatrixReadOnly(frame.transform).m42 : 0,
          height: frame.height ?? null,
          width: frame.width ?? null, flexBasis: frame.flexBasis ?? null,
          paddingTop: frame.paddingTop ?? null, paddingRight: frame.paddingRight ?? null,
          paddingBottom: frame.paddingBottom ?? null, paddingLeft: frame.paddingLeft ?? null,
          marginTop: frame.marginTop ?? null, marginBottom: frame.marginBottom ?? null, gap: frame.gap ?? null,
        })),
      };
    }),
  };
}`;
const LAYOUT = `() => ({
  width: innerWidth,
  documentWidth: Math.max(document.documentElement.scrollWidth, document.body.scrollWidth),
  visible: [...document.querySelectorAll('.page')].filter(page => !page.hidden && getComputedStyle(page).display !== 'none' && getComputedStyle(page).visibility !== 'hidden' && page.getClientRects().length).map(page => page.id),
})`;
function readSidebarFrame() {
  const box = element => {
    if (!element) return null;
    const rect = element.getBoundingClientRect();
    return { x: rect.x, y: rect.y, width: rect.width, height: rect.height, right: rect.right, bottom: rect.bottom };
  };
  const sidebar = document.querySelector('.sidebar');
  const brand = document.querySelector('.brand');
  const nav = document.querySelector('.main-nav');
  const firstNav = document.querySelector('.main-nav .nav-item');
  const workspaceLabel = document.querySelector('.workspace-label');
  const footer = document.querySelector('.sidebar-footer');
  const separator = document.querySelector('.main-nav .nav-separator');
  const theme = document.querySelector('.sidebar-footer > span');
  const about = document.querySelector('.sidebar-footer .text-button');
  const navIcon = firstNav?.querySelector('.icon');
  return {
    at: performance.now(),
    page: document.body.dataset.page,
    transitioning: document.body.classList.contains('workspace-shell-transitioning'),
    sidebar: box(sidebar),
    sidebarWidth: parseFloat(getComputedStyle(sidebar).width),
    brand: box(brand),
    nav: { ...box(nav), gap: getComputedStyle(nav).gap, marginTop: getComputedStyle(nav).marginTop },
    navIcon: box(navIcon),
    firstNav: box(firstNav),
    workspaceLabel: { ...box(workspaceLabel), display: getComputedStyle(workspaceLabel).display, opacity: getComputedStyle(workspaceLabel).opacity, marginTop: getComputedStyle(workspaceLabel).marginTop, marginBottom: getComputedStyle(workspaceLabel).marginBottom },
    footer: { ...box(footer), justifyContent: getComputedStyle(footer).justifyContent, paddingTop: getComputedStyle(footer).paddingTop },
    separator: box(separator),
    theme: box(theme),
    about: box(about),
  };
}
const FRAME = 'new Promise(resolve => requestAnimationFrame(resolve))';

function assertLayout(samples, expectedPage, label, expectedWidth = 390) {
  assert.ok(samples.length, `${label}: collect transition frames`);
  for (const sample of samples) {
    assert.equal(sample.width, expectedWidth, `${label}: exercise the requested viewport width`);
    assert.ok(sample.documentWidth <= sample.width + 1, `${label}: horizontal overflow during transition (${sample.documentWidth}px)`);
    assert.deepEqual(sample.visible, [expectedPage], `${label}: exactly one visible page, including intermediate frames`);
  }
}

function assertBounded(animations, duration, label, { css = false } = {}) {
  assert.ok(animations.length, `${label}: an observable animation must actually start`);
  for (const animation of animations) {
    assert.ok(Number.isFinite(animation.duration) && animation.duration >= duration - 40 && animation.duration <= duration + 60, `${label}: expected about ${duration}ms, got ${animation.duration}ms`);
    assert.equal(animation.iterations, 1, `${label}: no repeating animation`);
    assert.ok(Number.isFinite(animation.endTime) && animation.endTime > 0 && animation.endTime <= duration + 80, `${label}: a finite, short end time`);
    if (css) assert.equal(animation.type, 'CSSAnimation', `${label}: use the CSS entrance, not a JS stand-in`);
  }
}

function assertFade(animations, label) {
  assert.ok(animations.some(animation => {
    const opacity = animation.frames.filter(frame => frame.opacity !== null).map(frame => Number(frame.opacity));
    return opacity.length >= 2 && opacity[0] < 1 && opacity.at(-1) === 1;
  }), `${label}: fade from a lower opacity to 1`);
}

function assertFadeOut(animations, label) {
  assert.ok(animations.some(animation => {
    const opacity = animation.frames.filter(frame => frame.opacity !== null).map(frame => Number(frame.opacity));
    return opacity.length >= 2 && opacity[0] === 1 && opacity.at(-1) < 1;
  }), `${label}: fade from 1 to a lower opacity`);
}

function assertOpacityOnly(animations, label) {
  assert.ok(animations.every(animation => animation.frames.every(frame => frame.transform === null || frame.transform === 'none')),
    `${label}: opacity-only motion must not move or scale the page`);
}

function assertClean(states, label) {
  for (const [index, state] of states.entries()) {
    assert.deepEqual(state.animations, [], `${label}/${index}: no retained or accumulating animations`);
    assert.equal(state.transform, 'none', `${label}/${index}: no residual computed transform`);
    assert.equal(state.opacity, '1', `${label}/${index}: no residual computed opacity`);
    assert.equal(state.inlineTransform, '', `${label}/${index}: no inline transform residue`);
    assert.equal(state.inlineOpacity, '', `${label}/${index}: no inline opacity residue`);
  }
}

export async function installInitialMotionProbe({ send }) {
  const { identifier } = await send('Page.addScriptToEvaluateOnNewDocument', { source: `(() => {
    const original = Element.prototype.animate;
    const probe = { original, starts: [] };
    window.__motionBrowserInitialProbe = probe;
    const relevant = element => element instanceof Element && (element.matches('.page, #account-grid') || Boolean(element.closest('#account-grid')));
    Element.prototype.animate = function (...args) {
      if (relevant(this)) probe.starts.push({ kind: 'WAAPI', target: this.id || this.className });
      return Reflect.apply(original, this, args);
    };
    probe.listener = event => {
      if (relevant(event.target)) probe.starts.push({ kind: event.type, target: event.target.id || event.target.className });
    };
    document.addEventListener('animationstart', probe.listener, true);
    document.addEventListener('transitionrun', probe.listener, true);
  })();` });
  return identifier;
}

export async function checkInitialMotion({ evaluate, send, passed }, identifier) {
  try {
    const initial = await evaluate(`(async () => {
      await ${FRAME}; await ${FRAME};
      const api = window.DeskMotion;
      const controller = api?.createMotion?.(window, document);
      const methods = controller ? ['page', 'refresh', 'openDialog', 'closeDialog', 'changeTheme', 'dispose'].map(name => [name, typeof controller[name]]) : null;
      controller?.dispose();
      return {
        methods,
        starts: window.__motionBrowserInitialProbe?.starts,
        animations: [...document.querySelectorAll('.page, #account-grid')].flatMap(element => element.getAnimations({ subtree: true })).length,
      };
    })()`);
    assert.deepEqual(initial.methods, ['page', 'refresh', 'openDialog', 'closeDialog', 'changeTheme', 'dispose'].map(name => [name, 'function']), 'shared motion controller exposes the agreed interface');
    assert.deepEqual(initial.starts, [], 'initial page/card render must not animate, even if it finished before the first assertion');
    assert.equal(initial.animations, 0, 'initial paint has no live or filled entrance animations');
    passed('shared motion API is available and the first page/card render does not animate');
  } finally {
    await send('Page.removeScriptToEvaluateOnNewDocument', { identifier });
    await evaluate(`const probe = window.__motionBrowserInitialProbe;
      if (probe) {
        Element.prototype.animate = probe.original;
        document.removeEventListener('animationstart', probe.listener, true);
        document.removeEventListener('transitionrun', probe.listener, true);
        delete window.__motionBrowserInitialProbe;
      }`);
  }
}

export async function runBrowserMotionChecks(context) {
  const { evaluate, send, until, selectPage, passed } = context;
  const failures = [];
  const saved = await evaluate(`({
    width: innerWidth, height: innerHeight, page: location.hash.slice(1) || 'overview',
    theme: document.documentElement.dataset.theme,
    toastHidden: document.getElementById('toast').hidden,
    toastText: document.getElementById('toast').textContent,
  })`);
  const preferences = () => evaluate(`({
    storage: Object.fromEntries(Object.keys(localStorage).filter(key => key !== window.DeskThemes.STORAGE_KEY).sort().map(key => [key, localStorage.getItem(key)])),
    accounts: [...document.querySelectorAll('.account-card')].map(card => ({ id: card.dataset.accountId, name: card.querySelector('.account-name').textContent, note: card.querySelector('.card-note').textContent })),
    current: document.getElementById('current-account').textContent.trim(),
    compact: document.getElementById('account-grid').classList.contains('compact'),
  })`);
  const before = await preferences();
  const storedTheme = await evaluate('localStorage.getItem(window.DeskThemes.STORAGE_KEY)');
  const settle = async (selector, label) => {
    await until(() => evaluate(`[...document.querySelectorAll(${JSON.stringify(selector)})].every(element => element.getAnimations({ subtree: true }).every(animation => animation instanceof CSSAnimation && animation.playState === 'finished'))`), `${label}: animations finish`, 4000);
    return evaluate(`const read = ${INSPECT}; [...document.querySelectorAll(${JSON.stringify(selector)})].map(read)`);
  };
  const reduced = async value => {
    await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: value ? 'reduce' : 'no-preference' }] });
    await until(() => evaluate(`matchMedia('(prefers-reduced-motion: reduce)').matches === ${value}`), `live reduced-motion ${value}`, 2000);
  };
  const pageTransition = target => evaluate(`(async () => {
    const read = ${INSPECT}; const layout = ${LAYOUT};
    const changed = new Promise(resolve => addEventListener('hashchange', resolve, { once: true }));
    location.hash = ${JSON.stringify(target)}; await changed;
    const page = document.getElementById(${JSON.stringify(`page-${target}`)});
    const first = read(page); const samples = [layout()];
    for (let frame = 0; frame < 90; frame += 1) {
      await ${FRAME}; samples.push(layout());
      if (![...document.querySelectorAll('.page')].some(element => element.getAnimations().length)) break;
    }
    return { first, samples, final: [...document.querySelectorAll('.page')].map(read) };
  })()`);
  const clickRead = (action, selector) => evaluate(`(async () => {
    const read = ${INSPECT}; ${action}
    await Promise.resolve(); await Promise.resolve();
    return read(document.querySelector(${JSON.stringify(selector)}));
  })()`);
  const waitClosed = async id => {
    await until(() => evaluate(`!document.getElementById(${JSON.stringify(id)}).open`), `${id}: actual close`, 2000);
    await evaluate(`(async () => { await ${FRAME}; await ${FRAME}; })()`);
  };
  const themeState = () => evaluate(`({
    id: document.documentElement.dataset.theme,
    checked: [...document.querySelectorAll(${JSON.stringify(`${RADIO}:checked`)})].map(input => input.value),
    stored: localStorage.getItem(window.DeskThemes.STORAGE_KEY),
    transitioning: document.documentElement.classList.contains('theme-transitioning'),
    root: getComputedStyle(document.documentElement).backgroundColor,
    body: getComputedStyle(document.body).backgroundColor,
    animations: document.getAnimations().length,
  })`);
  const clickTheme = async id => {
    await evaluate(`(async () => {
      document.querySelector(${JSON.stringify(`${RADIO}[value="${id}"]`)}).labels[0].click();
      await Promise.resolve(); await Promise.resolve();
    })()`);
    const state = await themeState();
    assert.equal(state.id, id, 'theme dataset updates with the successful save, not at the end of the animation');
    assert.deepEqual(state.checked, [id], 'theme radio updates with the successful save');
    assert.equal(state.stored, id, 'theme remains stored as a plain id');
    return state;
  };
  const settleTheme = async id => {
    const state = await until(async () => {
      const current = await themeState();
      return !current.transitioning && current.animations === 0 ? current : false;
    }, `theme ${id}: transition cleanup`, 4000);
    assert.equal(state.root, BACKGROUNDS[id], `${id}: final html paint`);
    assert.equal(state.body, BACKGROUNDS[id], `${id}: final body paint`);
  };
  const noReducedMotion = async label => {
    const state = await evaluate(`const layout = ${LAYOUT}; ({
      layout: layout(), animations: document.getAnimations().map(animation => ({
        type: animation.constructor.name, name: animation.animationName || animation.transitionProperty || null,
        target: animation.effect?.target?.id || animation.effect?.target?.className || null,
        pseudo: animation.effect?.pseudoElement || null, state: animation.playState,
        duration: animation.effect?.getComputedTiming().duration,
      })),
      transitioning: document.documentElement.classList.contains('theme-transitioning'),
      styles: [...document.querySelectorAll('.page:not([hidden]), #account-grid, .account-card, .nav-item, .button, dialog[open], .card-menu[open] .menu-content, #toast:not([hidden])')].flatMap(element => [null, '::before', '::after', ...(element.matches('dialog[open]') ? ['::backdrop'] : [])].map(pseudo => {
        const style = getComputedStyle(element, pseudo);
        return { target: element.id || element.className, pseudo, name: style.animationName, duration: style.animationDuration, transition: style.transitionDuration };
      })),
    })`);
    try {
      assert.deepEqual(state.animations, [], `${label}: neither JS nor CSS animations run: ${JSON.stringify(state.animations)}`);
      assert.equal(state.transitioning, false, `${label}: no deferred theme-transition cleanup`);
      for (const style of state.styles) {
        assert.ok(style.duration.split(',').every(value => parseFloat(value) === 0) || style.name.split(',').every(value => value.trim() === 'none'), `${label}: CSS animation disabled on ${style.target}${style.pseudo || ''}`);
        assert.ok(style.transition.split(',').every(value => parseFloat(value) === 0), `${label}: CSS transition disabled on ${style.target}${style.pseudo || ''}`);
      }
      assertLayout([state.layout], state.layout.visible[0], label);
    } catch (error) {
      // Preserve the failure, but still check subsequent reduced-motion actions
      // and the desktop renderer. The runner fails after writing all evidence.
      failures.push(error.message);
      console.error(`FAIL ${error.message}`);
    }
  };

  try {
    await reduced(false);
    await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: false });
    await selectPage('overview');
    await settle('.page, #account-grid', 'motion baseline');
    for (const target of ['downloads', 'settings', 'overview', 'workspace', 'overview']) {
      const result = await pageTransition(target);
      assertBounded(result.first.animations, 160, `${target} page entrance`);
      assertFade(result.first.animations, `${target} page entrance`);
      assertOpacityOnly(result.first.animations, `${target} page entrance`);
      assert.ok(result.first.animations.some(animation => {
        const opacity = animation.frames.filter(frame => frame.opacity !== null).map(frame => Number(frame.opacity));
        return opacity.length >= 2 && Math.abs(opacity[0] - 0.9) < 0.01 && opacity.at(-1) === 1;
      }), `${target}: use a restrained 0.9-to-1 fade`);
      assertLayout(result.samples, `page-${target}`, `${target} entrance`);
      assertClean(result.final, `${target} settled`);
    }
    passed('page entrances are restrained 160ms opacity-only fades and leave no residue at 390px');

    const rapid = await evaluate(`(async () => {
      const read = ${INSPECT}; const layout = ${LAYOUT}; const steps = [];
      for (const name of ['settings', 'downloads', 'workspace', 'overview', 'downloads', 'settings', 'overview']) {
        const changed = new Promise(resolve => addEventListener('hashchange', resolve, { once: true }));
        location.hash = name; await changed; await ${FRAME};
        const pages = [...document.querySelectorAll('.page')];
        steps.push({ name, layout: layout(), animations: pages.map(page => ({ id: page.id, hidden: page.hidden, count: page.getAnimations().length })) });
      }
      return steps;
    })()`);
    for (const step of rapid) {
      assertLayout([step.layout], `page-${step.name}`, `rapid ${step.name}`);
      assert.ok(step.animations.reduce((sum, page) => sum + page.count, 0) <= 1, 'rapid page changes must cancel, not stack, entrances');
      assert.ok(step.animations.filter(page => page.hidden).every(page => page.count === 0), 'hidden pages must not retain old animations');
    }
    assertClean(await settle('.page', 'rapid page switching'), 'rapid page switching');
    passed('rapid page changes cancel old entrances instead of stacking animations or exposing multiple pages');

    for (const view of ['list', 'grid']) {
      const state = await clickRead(`document.querySelector('[data-action="view-${view}"]').click();`, '#account-grid');
      assertBounded(state.animations, 140, `${view} refresh`);
      assertFade(state.animations, `${view} refresh`);
      assert.ok(state.animations.every(animation => animation.frames.every(frame => frame.transform === null || frame.transform === 'none')), 'card/list refresh must not move the workspace/layout');
      assertClean(await settle('#account-grid', `${view} refresh`), `${view} refresh`);
    }
    passed('user card/list changes receive a short ~140ms opacity-only refresh');

    const cssEntrances = await evaluate(`(async () => {
      const read = ${INSPECT};
      document.querySelector('.card-menu > summary').click();
      const toast = document.getElementById('toast'); toast.textContent = '动画验收'; toast.hidden = false;
      await ${FRAME};
      return { menu: read(document.querySelector('.card-menu[open] .menu-content')), toast: read(toast) };
    })()`);
    for (const [name, state] of Object.entries(cssEntrances)) {
      assert.ok(state.animations.length, `${name}: CSS fade must start`);
      assert.ok(state.animations.every(animation => animation.type === 'CSSAnimation' && Number.isFinite(animation.endTime) && animation.endTime > 0 && animation.endTime <= 300 && animation.iterations === 1), `${name}: finite CSS entrance`);
      assertFade(state.animations, `${name} CSS entrance`);
    }
    await settle('.menu-content, #toast', 'CSS entrances');
    await evaluate("document.querySelectorAll('.card-menu[open]').forEach(menu => { menu.open = false; }); document.getElementById('toast').hidden = true;");
    passed('menus and toast use finite CSS fades rather than JS animation work');

    const opener = '#page-overview [data-action="add"]';
    const openResult = await evaluate(`const read = ${INSPECT};
      const opener = document.querySelector(${JSON.stringify(opener)}); const dialog = document.getElementById('account-dialog');
      opener.focus(); opener.click();
      const first = dialog.getAnimations().filter(animation => !animation.effect?.pseudoElement);
      opener.click();
      const second = dialog.getAnimations().filter(animation => !animation.effect?.pseudoElement);
      ({ state: read(dialog), sameEntrance: first.length === 1 && second.length === 1 && first[0] === second[0] });`);
    const opened = openResult.state;
    assert.ok(opened.open);
    assert.equal(openResult.sameEntrance, true, 'opening an already-open/non-closing dialog must not restart its entrance');
    assertBounded(opened.animations, 180, 'dialog opening');
    assert.equal(await evaluate('document.activeElement.id'), 'form-name');
    assertClean(await settle('#account-dialog', 'dialog opening'), 'dialog opening');
    const closing = await clickRead("document.querySelector('#account-dialog [data-action=close-dialog]').click();", '#account-dialog');
    assert.ok(closing.open, 'dialog stays in the top layer during its exit');
    assertBounded(closing.animations, 120, 'dialog closing');
    await waitClosed('account-dialog');
    assert.equal(await evaluate(`document.activeElement === document.querySelector(${JSON.stringify(opener)})`), true, 'focus returns to the original trigger after actual close');
    assertClean(await settle('#account-dialog', 'dialog closed'), 'dialog closed');

    await clickRead(`document.querySelector(${JSON.stringify(opener)}).focus(); document.querySelector(${JSON.stringify(opener)}).click();`, '#account-dialog');
    await settle('#account-dialog', 'Escape opening');
    // Record in the cancel event's microtask, after all application handlers but
    // before another protocol round trip can outlast the short exit animation.
    await evaluate(`const dialog = document.getElementById('account-dialog'); const read = ${INSPECT};
      const form = document.getElementById('account-form');
      document.getElementById('form-name').value = '退出中不能创建账号';
      window.__motionBrowserEscape = null;
      dialog.addEventListener('cancel', event => queueMicrotask(() => {
        const before = localStorage.getItem(window.PrototypeModel.STORAGE_KEY);
        const count = document.querySelectorAll('.account-card').length;
        let submitEvents = 0;
        form.addEventListener('submit', () => { submitEvents += 1; }, { once: true });
        const closing = dialog.classList.contains('is-closing');
        const valid = form.checkValidity(); form.requestSubmit();
        window.__motionBrowserEscape = { prevented: event.defaultPrevented, state: read(dialog), closing, valid, submitEvents,
          before, after: localStorage.getItem(window.PrototypeModel.STORAGE_KEY),
          count, afterCount: document.querySelectorAll('.account-card').length };
      }), { once: true });`);
    await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
    await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
    const escape = await until(() => evaluate('window.__motionBrowserEscape'), 'native Escape cancel event', 2000);
    assert.equal(escape.prevented, true, 'Escape must prevent the native immediate close');
    assert.ok(escape.state.open, 'Escape goes through the exit animation while still open');
    assertBounded(escape.state.animations, 120, 'Escape exit');
    assert.ok(escape.closing && escape.valid, 'attempt a valid form submission during the actual is-closing window');
    assert.equal(escape.submitEvents, 1, 'requestSubmit really dispatches submit; native validation must not make the guard test vacuous');
    assert.equal(escape.after, escape.before, 'requestSubmit during exit must not write account storage');
    assert.equal(escape.afterCount, escape.count, 'requestSubmit during exit must not create an account');
    await waitClosed('account-dialog');
    assert.equal(await evaluate(`document.activeElement === document.querySelector(${JSON.stringify(opener)})`), true, 'Escape restores the trigger focus');
    await evaluate('delete window.__motionBrowserEscape');
    passed('dialog exits stay open for ~120ms, then close and restore focus; native Escape uses the same path');

    await evaluate("document.querySelector('#account-grid [data-action=delete]').click()");
    await settle('#info-dialog', 'delete guard dialog entrance');
    await evaluate(`const dialog = document.getElementById('info-dialog'); const read = ${INSPECT};
      window.__motionBrowserConfirm = null;
      dialog.addEventListener('cancel', event => queueMicrotask(() => {
        const before = localStorage.getItem(window.PrototypeModel.STORAGE_KEY);
        const count = document.querySelectorAll('.account-card').length;
        const closing = dialog.classList.contains('is-closing');
        const confirm = dialog.querySelector('[data-action=confirm]');
        let clicks = 0; confirm.addEventListener('click', () => { clicks += 1; }, { once: true });
        confirm.click();
        window.__motionBrowserConfirm = { prevented: event.defaultPrevented, closing, clicks, state: read(dialog),
          before, after: localStorage.getItem(window.PrototypeModel.STORAGE_KEY),
          count, afterCount: document.querySelectorAll('.account-card').length };
      }), { once: true });`);
    await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
    await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
    const ignoredConfirm = await until(() => evaluate('window.__motionBrowserConfirm'), 'confirmation during native Escape exit', 2000);
    assert.ok(ignoredConfirm.prevented && ignoredConfirm.closing && ignoredConfirm.state.open, 'exercise confirmation while Escape exit is still open/is-closing');
    assert.equal(ignoredConfirm.clicks, 1, 'confirmation click really reaches the DOM event listeners');
    assert.equal(ignoredConfirm.after, ignoredConfirm.before, 'confirmation during exit must not write account storage');
    assert.equal(ignoredConfirm.afterCount, ignoredConfirm.count, 'confirmation during exit must not remove an account');
    await waitClosed('info-dialog');
    assert.deepEqual(await preferences(), before, 'closing-window submit/confirm attempts preserve all persisted accounts');
    await evaluate('delete window.__motionBrowserConfirm');
    passed('valid requestSubmit and delete confirmation clicks during Escape exit are ignored without creating/removing accounts');

    const reopened = await evaluate(`(async () => {
      const read = ${INSPECT}; const dialog = document.getElementById('account-dialog');
      const opener = document.querySelector(${JSON.stringify(opener)}); opener.focus(); opener.click();
      await Promise.allSettled(dialog.getAnimations().map(animation => animation.finished));
      let closes = 0; const onClose = () => { closes += 1; }; dialog.addEventListener('close', onClose);
      const steps = [];
      try {
        for (let index = 0; index < 4; index += 1) {
          dialog.querySelector('[data-action=close-dialog]').click();
          const exit = read(dialog); opener.click(); await ${FRAME};
          steps.push({ exit, reopened: read(dialog) });
        }
        await Promise.allSettled(dialog.getAnimations().map(animation => animation.finished));
        await ${FRAME}; await ${FRAME};
        return { steps, state: read(dialog), closes, focus: document.activeElement.id };
      } finally { dialog.removeEventListener('close', onClose); }
    })()`);
    for (const step of reopened.steps) {
      assert.ok(step.exit.open && step.reopened.open, 'rapid reopen keeps the dialog open');
      assertBounded(step.exit.animations, 120, 'interrupted exit');
      assertBounded(step.reopened.animations, 180, 'rapid reopening');
      assert.equal(step.reopened.animations.length, 1, 'only the newest dialog animation survives');
    }
    assert.ok(reopened.state.open, 'a stale close completion must not close the newly opened dialog');
    assert.equal(reopened.closes, 0, 'cancelled exits must not dispatch a stale close event');
    assert.equal(reopened.focus, 'form-name');
    assertClean([reopened.state], 'rapid reopened dialog');
    await evaluate("document.querySelector('#account-dialog [data-action=close-dialog]').click()");
    await waitClosed('account-dialog');
    passed('rapid close/reopen cancels stale exits without closing or stealing focus from the new dialog');

    await selectPage('settings');
    await settle('.page', 'theme baseline');
    const nextTheme = saved.theme === 'graphite' ? 'blue' : 'graphite';
    // Capture geometry and palette-transition properties at every rendered frame.
    const palette = await evaluate(`(async () => {
      const layout = ${LAYOUT};
      const geometry = () => [...document.querySelectorAll('.sidebar, .main-shell, .topbar, #main-content, #page-settings, #page-settings .settings-card')].map(element => {
        const rect = element.getBoundingClientRect(); return [rect.x, rect.y, rect.width, rect.height];
      });
      const before = geometry();
      document.querySelector(${JSON.stringify(`${RADIO}[value="${nextTheme}"]`)}).labels[0].click();
      await Promise.resolve(); await Promise.resolve();
      const first = {
        id: document.documentElement.dataset.theme,
        stored: localStorage.getItem(window.DeskThemes.STORAGE_KEY),
        checked: [...document.querySelectorAll(${JSON.stringify(`${RADIO}:checked`)})].map(input => input.value),
        transitioning: document.documentElement.classList.contains('theme-transitioning'),
      };
      const samples = []; const transitions = new Map();
      for (let frame = 0; frame < 90; frame += 1) {
        await ${FRAME}; samples.push({ layout: layout(), geometry: geometry() });
        for (const animation of document.getAnimations()) if (animation instanceof CSSTransition) {
          const timing = animation.effect.getComputedTiming();
          transitions.set(animation.transitionProperty, { property: animation.transitionProperty, duration: timing.duration, iterations: timing.iterations, endTime: timing.endTime,
            shadowGeometry: animation.transitionProperty === 'box-shadow' ? animation.effect.getKeyframes().map(keyframe => keyframe.boxShadow?.replace(/rgba?\\([^)]*\\)|#[0-9a-f]{3,8}\\b|\\btransparent\\b/gi, '<color>')) : null });
        }
        if (!document.documentElement.classList.contains('theme-transitioning') && document.getAnimations().length === 0) break;
      }
      return { before, first, samples, transitions: [...transitions.values()], transitioning: document.documentElement.classList.contains('theme-transitioning') };
    })()`);
    assert.equal(palette.first.id, nextTheme);
    assert.equal(palette.first.stored, nextTheme);
    assert.deepEqual(palette.first.checked, [nextTheme]);
    assert.equal(palette.first.transitioning, true, 'successful save starts the bounded theme-transitioning window');
    assertBounded(palette.transitions, 220, 'theme colors');
    const colorProperty = /^(?:color|background-color|(?:border(?:-(?:top|right|bottom|left))?|outline|text-decoration|column-rule)-color|fill|stroke|caret-color|accent-color|box-shadow)$/;
    assert.ok(palette.transitions.every(transition => colorProperty.test(transition.property)), `theme transition is paint/color only: ${palette.transitions.map(item => item.property).join(', ')}`);
    for (const transition of palette.transitions.filter(item => item.property === 'box-shadow')) assert.equal(new Set(transition.shadowGeometry).size, 1, 'theme shadow transitions may interpolate colors, not offsets/spread/blur');
    assert.equal(palette.transitioning, false, 'theme-transitioning is removed after the finite transition');
    for (const sample of palette.samples) assert.deepEqual(sample.geometry, palette.before, 'theme transitions must not animate or alter shell geometry');
    assertLayout(palette.samples.map(sample => sample.layout), 'page-settings', 'theme transition');
    await settleTheme(nextTheme);
    await clickTheme(saved.theme); await settleTheme(saved.theme);
    assert.deepEqual(await preferences(), before, 'page/dialog/view/theme animations do not mutate account data or preferences');
    passed('theme save updates dataset/radio/storage immediately, then transitions only colors ~220ms without moving the 390px layout');

    await selectPage('overview'); await settle('.page', 'live reduced-motion baseline');
    const activePage = await evaluate(`(async () => {
      const read = ${INSPECT}; const changed = new Promise(resolve => addEventListener('hashchange', resolve, { once: true }));
      location.hash = 'downloads'; await changed; return read(document.getElementById('page-downloads'));
    })()`);
    assertBounded(activePage.animations, 160, 'page before live reduction');
    await reduced(true);
    assertClean(await settle('.page', 'live reduction cancels page motion'), 'live reduced page');
    await noReducedMotion('live reduction');
    await selectPage('overview');
    for (const view of ['list', 'grid']) {
      await evaluate(`document.querySelector('[data-action="view-${view}"]').click()`);
      await noReducedMotion(`reduced ${view} refresh`);
    }
    const reducedOpen = await clickRead(`document.querySelector(${JSON.stringify(opener)}).focus(); document.querySelector(${JSON.stringify(opener)}).click();`, '#account-dialog');
    assert.ok(reducedOpen.open, 'reduced motion still opens the dialog');
    assertClean([reducedOpen], 'reduced dialog opens immediately');
    await noReducedMotion('reduced dialog');
    const reducedClose = await clickRead("document.querySelector('#account-dialog [data-action=close-dialog]').click();", '#account-dialog');
    assert.equal(reducedClose.open, false, 'reduced motion closes immediately, without an exit timer');
    assertClean([reducedClose], 'reduced dialog close');
    await waitClosed('account-dialog');
    assert.equal(await evaluate(`document.activeElement === document.querySelector(${JSON.stringify(opener)})`), true, 'reduced close restores focus');
    await evaluate("document.querySelector('.card-menu > summary').click(); document.getElementById('toast').hidden = false;");
    await noReducedMotion('reduced menu/toast CSS');
    await evaluate("document.querySelectorAll('.card-menu[open]').forEach(menu => { menu.open = false; }); document.getElementById('toast').hidden = true;");
    await selectPage('settings');
    const reducedTheme = await clickTheme(nextTheme);
    assert.equal(reducedTheme.root, BACKGROUNDS[nextTheme], 'reduced theme background updates without interpolation');
    assert.equal(reducedTheme.body, BACKGROUNDS[nextTheme]);
    await noReducedMotion('reduced theme');
    await clickTheme(saved.theme);
    await noReducedMotion('reduced theme restoration');

    // Turning the preference off must also be observed without reloading.
    await reduced(false);
    const resumed = await pageTransition('overview');
    assertBounded(resumed.first.animations, 160, 'motion resumes live');
    assertClean(resumed.final, 'motion resumed');
    await clickRead(`document.querySelector(${JSON.stringify(opener)}).click();`, '#account-dialog');
    await settle('#account-dialog', 'live-reduced exit setup');
    const interruptedClose = await clickRead("document.querySelector('#account-dialog [data-action=close-dialog]').click();", '#account-dialog');
    assert.ok(interruptedClose.open);
    assertBounded(interruptedClose.animations, 120, 'exit before live reduction');
    await reduced(true);
    await waitClosed('account-dialog');
    assertClean(await settle('#account-dialog', 'live reduction completes pending close'), 'pending close after reduction');
    await noReducedMotion('live reduction during dialog exit');
    assert.deepEqual(await preferences(), before, 'reduced motion must not change account selection, data, density or storage');
    assert.equal(await evaluate('localStorage.getItem(window.DeskThemes.STORAGE_KEY)'), storedTheme, 'motion checks preserve theme persistence');
    if (!failures.length) passed('live reduced-motion disables JS/CSS motion, cancels active page/exit work and preserves dialogs, themes and persistence without a reload');
  } finally {
    await reduced(true);
    await evaluate(`document.querySelectorAll('.card-menu[open]').forEach(menu => { menu.open = false; });
      document.querySelectorAll('dialog[open] [data-action="close-dialog"]').forEach(button => button.click());
      const toast = document.getElementById('toast'); toast.hidden = ${JSON.stringify(saved.toastHidden)}; toast.textContent = ${JSON.stringify(saved.toastText)};
      delete window.__motionBrowserEscape; delete window.__motionBrowserConfirm;`);
    await until(() => evaluate("!document.querySelector('dialog[open]')"), 'motion test dialog cleanup', 2000);
    if (await evaluate('document.documentElement.dataset.theme') !== saved.theme) await clickTheme(saved.theme);
    await selectPage(saved.page);
    await send('Emulation.setDeviceMetricsOverride', { width: saved.width, height: saved.height, deviceScaleFactor: 1, mobile: false });
    await reduced(false);
  }
  return failures;
}

// The existing desktop-theme check installs a read-only bridge mock. Exercise
// the real desktop renderer immediately afterwards, without loading a webview.
export async function runDesktopMotionChecks({ evaluate, send, until, passed, captureFrame = async () => {}, recordMotion }) {
  assert.ok(await evaluate("document.body.classList.contains('desktop-mode')"), 'desktop ancestry check must run through the actual desktop branch');
  const saved = await evaluate('({ width: innerWidth, height: innerHeight })');
  const screenshots = [];
  const sidebarTrace = {};
  const capture = async name => { await captureFrame(name); screenshots.push(name); };
  const baseline = async page => {
    await evaluate(`location.hash = ${JSON.stringify(page)}`);
    await until(() => evaluate(`document.body.dataset.page === ${JSON.stringify(page)} && !document.body.classList.contains('workspace-shell-transitioning') && !document.getAnimations().some(animation => animation.playState === 'running' || animation.pending)`), `sidebar ${page} baseline`);
  };
  const trace = async (name, page, reverseTo = null) => {
    const action = () => evaluate(`(async () => {
      const read = ${INSPECT}; const layout = ${LAYOUT}; const readFrame = ${readSidebarFrame.toString()};
      const samples = [readFrame()]; const violations = []; const labelGaps = [];
      const labels = [...document.querySelectorAll('.brand > span:last-child, .workspace-label, .local-note, .sidebar-footer > span, .main-nav .nav-item > span')];
      const targets = ['.sidebar', '.main-nav', '.main-nav .nav-item', '.main-nav .nav-separator', '.brand', '.sidebar-footer', '.sidebar-footer .text-button', '.brand-mark', '.workspace-label', '.local-note', '.breadcrumbs', '#page-workspace .web-toolbar'];
      let entrance = null; let reversedAt = null; let stable = 0;
      location.hash = ${JSON.stringify(page)};
      for (let frame = 0; frame < 180; frame += 1) {
        await new Promise(resolve => requestAnimationFrame(resolve));
        const sample = { ...layout(), ...readFrame() }; samples.push(sample);
        if (sample.transitioning && !entrance) entrance = Object.fromEntries(targets.map(selector => [selector, [...document.querySelectorAll(selector)].map(read)]));
        if (sample.transitioning) {
          const counts = labels.map(label => label.getAnimations().length);
          if (innerWidth > 680 && counts.some(count => count === 0)) labelGaps.push({ frame, counts });
        }
        for (let element = document.querySelector('.web-canvas'); element; element = element.parentElement) {
          const style = getComputedStyle(element);
          if (Number(style.opacity) !== 1 || ['transform', 'translate', 'scale', 'rotate'].some(property => style[property] && style[property] !== 'none') || element.getAnimations().length) violations.push(element.id || element.className || element.tagName);
        }
        if (${JSON.stringify(reverseTo)} && !reversedAt && sample.transitioning && sample.sidebarWidth >= 108 && sample.sidebarWidth <= 150) {
          reversedAt = sample; location.hash = ${JSON.stringify(reverseTo)};
        }
        const expected = ${JSON.stringify(reverseTo || page)};
        const moving = targets.some(selector => [...document.querySelectorAll(selector)].some(element => element.getAnimations().some(animation => animation.pending || ['running','paused'].includes(animation.playState))));
        stable = sample.page === expected && !sample.transitioning && !moving ? stable + 1 : 0;
        if (stable >= 2) break;
      }
      return { samples, entrance, reversedAt, violations, labelGaps,
        remaining: targets.flatMap(selector => [...document.querySelectorAll(selector)].flatMap(element => element.getAnimations().map(animation => animation.playState))),
        final: targets.flatMap(selector => [...document.querySelectorAll(selector)].filter(element => !element.matches('.brand-mark')).map(read)) };
    })()`);
    const recording = recordMotion ? await recordMotion(name, action) : { value: await action(), frames: [] };
    const result = recording.value;
    sidebarTrace[name] = { ...result, paintedFrames: recording.frames };
    screenshots.push(...recording.frames.map(frame => frame.file));
    assert.deepEqual(result.violations, [], `${name}: native canvas and ancestors must never fade/transform`);
    assert.deepEqual(result.labelGaps, [], `${name}: labels must retain fills throughout the shell group`);
    assert.equal(result.samples.at(-1).page, reverseTo || page, `${name}: last requested page wins`);
    assert.equal(result.samples.at(-1).transitioning, false, `${name}: shell class removed`);
    assert.deepEqual(result.remaining, [], `${name}: no retained animation effects`);
    assertClean(result.final, `${name}: cleaned chrome`);
    return result;
  };
  try {
    const wideWidth = Math.max(saved.width, 1050);
    await send('Emulation.setDeviceMetricsOverride', { width: wideWidth, height: saved.height, deviceScaleFactor: 1, mobile: false });
    await baseline('overview');
    await capture('06-sidebar-expanded.png');
    const collapse = await trace('collapse', 'workspace');
    for (const selector of ['.sidebar', '.main-nav', '.main-nav .nav-item', '.main-nav .nav-separator', '.brand', '.sidebar-footer', '.sidebar-footer .text-button', '.brand-mark']) {
      for (const state of collapse.entrance[selector]) assertBounded(state.animations.filter(animation => animation.type === 'Animation'), 240, selector);
    }
    const widthFrames = collapse.entrance['.sidebar'][0].animations[0].frames;
    assert.equal(widthFrames[0].width, '188px'); assert.equal(widthFrames.at(-1).width, '68px');
    assert.ok(collapse.samples.filter(sample => sample.sidebarWidth > 69 && sample.sidebarWidth < 187).length >= 3, 'collapse must paint multiple intermediate widths');
    assertLayout(collapse.samples.slice(1), 'page-workspace', 'desktop sidebar collapse', wideWidth);
    assert.equal(collapse.samples.at(-1).sidebarWidth, 68);
    await capture('08-sidebar-collapsed.png');
    passed('desktop workspace handoff smoothly animates sidebar geometry, keeps labels/nav synchronized, and protects native canvas');

    const expansion = await trace('expansion', 'overview');
    assert.equal(expansion.samples.at(-1).sidebarWidth, 188);
    const reversal = await trace('reversal', 'workspace', 'overview');
    assert.ok(reversal.reversedAt, 'reversal must happen at an actual intermediate width');
    assert.equal(reversal.samples.at(-1).sidebarWidth, 188);
    await capture('11-sidebar-reversal-settled.png');
    for (const [name, result] of [['collapse', collapse], ['expansion', expansion], ['reversal', reversal]]) {
      assert.ok(result.samples.every(sample => sample.about.height <= 19), `${name}: about button must never wrap onto two lines`);
      const cleanup = result.samples.findIndex((sample, index) => index > 0 && result.samples[index - 1].transitioning && !sample.transitioning);
      assert.ok(cleanup > 0, `${name}: capture the group cleanup frame`);
      for (const [target, key] of [
        ['about', 'x'], ['about', 'y'], ['about', 'width'], ['about', 'height'],
        ['navIcon', 'x'], ['navIcon', 'y'], ['navIcon', 'width'], ['navIcon', 'height'],
        ['brand', 'x'], ['brand', 'y'], ['brand', 'width'], ['brand', 'height'],
        ['sidebar', 'width'], ['firstNav', 'y'], ['firstNav', 'height'],
      ]) {
        assert.ok(Math.abs(result.samples[cleanup][target][key] - result.samples[cleanup - 1][target][key]) <= 1, `${name}: ${target}.${key} jumps at group cleanup (${result.samples[cleanup - 1][target][key]} -> ${result.samples[cleanup][target][key]})`);
      }
    }
    passed('sidebar expansion and mid-flight reversal keep the footer single-line and release geometry without a cleanup jump');

    await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: false });
    await baseline('overview');
    const narrow = await trace('narrow', 'workspace');
    const workspaceSamples = narrow.samples.filter(sample => sample.page === 'workspace');
    assertLayout(workspaceSamples, 'page-workspace', 'narrow desktop workspace');
    assert.equal(narrow.samples.at(-1).sidebarWidth, 52);
    passed('narrow desktop workspace keeps native canvas ancestors still and retains a single non-overflowing page at 390px');
    return { screenshots, sidebarTrace };
  } finally {
    await send('Emulation.setDeviceMetricsOverride', { width: saved.width, height: saved.height, deviceScaleFactor: 1, mobile: false });
  }
}
