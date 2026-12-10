'use strict';
const assert = require('node:assert/strict');
const path = require('node:path');

// Renderer probes deliberately use the real shell/WAAPI, not timers that assume
// dataset updates, IPC completion and the final painted frame happen together.
function readMotionState() {
  const rect = element => {
    if (!element || element.closest('[hidden]')) return null;
    const value = element.getBoundingClientRect();
    return { x: value.x, y: value.y, width: value.width, height: value.height };
  };
  return {
    page: document.body.dataset.page,
    workspaceShellTransitioning: document.body.classList.contains('workspace-shell-transitioning'),
    theme: document.documentElement.dataset.theme,
    transitioning: document.documentElement.classList.contains('theme-transitioning'),
    background: getComputedStyle(document.body).backgroundColor,
    pageBounds: rect(document.getElementById(`page-${document.body.dataset.page}`)),
    canvas: rect(document.querySelector('.web-canvas')),
    animations: document.getAnimations().filter(animation => {
      const timing = animation.effect?.getComputedTiming();
      return timing && Number.isFinite(timing.endTime)
        && (animation.pending || animation.playState === 'running' || animation.playState === 'paused');
    }).map(animation => ({ name: animation.animationName || animation.transitionProperty || 'WAAPI', state: animation.playState })),
  };
}

async function waitForMotion(ui, until) {
  await ui('await document.fonts.ready; await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));');
  let previous = '';
  let stable = 0;
  return until(async () => {
    const state = await ui(`return (${readMotionState.toString()})();`);
    if (state.transitioning || state.workspaceShellTransitioning || state.animations.length) { previous = ''; stable = 0; return false; }
    const signature = JSON.stringify(state);
    stable = signature === previous ? stable + 1 : 1;
    previous = signature;
    return stable >= 2 ? state : false;
  }, 'shell/page animations finished, theme class removed and paint/geometry stable');
}

function readProtectedMotion() {
  const elements = new Set();
  for (let node = document.querySelector('.web-canvas'); node; node = node.parentElement) elements.add(node);
  const toolbar = document.querySelector('.web-toolbar');
  if (toolbar) elements.add(toolbar); // Only toolbar opacity, never its transform, is allowed.
  const violations = [];
  for (const element of elements) {
    const name = element.id || element.className || element.tagName;
    const forbidden = element === toolbar ? ['transform', 'translate', 'rotate', 'scale'] : ['transform', 'translate', 'rotate', 'scale', 'opacity'];
    const style = getComputedStyle(element);
    for (const property of forbidden) {
      const value = style[property];
      if (property === 'opacity' ? Number(value) !== 1 : value && value !== 'none') violations.push(`${name}: ${property}=${value}`);
    }
    for (const animation of element.getAnimations()) {
      if (!animation.pending && !['running', 'paused'].includes(animation.playState)) continue;
      for (const frame of animation.effect?.getKeyframes() || []) {
        for (const property of forbidden) if (Object.hasOwn(frame, property)) violations.push(`${name}: animated ${property}`);
      }
    }
  }
  return { inspected: elements.size, violations };
}

function readDialogMotion() {
  const dialog = document.getElementById('account-dialog');
  return {
    open: dialog.open,
    closing: dialog.classList.contains('is-closing'),
    animations: dialog.getAnimations().filter(animation => animation.effect?.target === dialog
      && (animation.pending || animation.playState === 'running')).map(animation => ({
      duration: animation.effect.getTiming().duration,
      properties: [...new Set(animation.effect.getKeyframes().flatMap(frame => Object.keys(frame)))],
    })),
  };
}

exports.waitForMotion = waitForMotion;
exports.run = async function ({ app, window, controller, store, ui, until, workspaceBounds, accountIds, passed }) {
  assert.equal(process.env.DOUBAO_DESK_SELF_TEST, '1');
  assert.equal(process.env.DOUBAO_DESK_TEST_PHASE, 'seed');
  const directory = process.env.DOUBAO_DESK_TEST_DATA;
  assert.ok(directory && path.isAbsolute(directory), 'Motion checks require an isolated test profile');
  assert.equal(path.resolve(app.getPath('userData')), path.resolve(directory));
  assert.equal(path.resolve(store.directory), path.resolve(directory));
  const fixture = new URL(controller.homeUrl);
  assert.equal(fixture.protocol, 'http:');
  assert.ok(['127.0.0.1', 'localhost'].includes(fixture.hostname));
  const first = accountIds[0];
  const originalTheme = store.theme;
  for (const id of accountIds) assert.equal(controller.runtime[id]?.phase, 'loaded', 'Motion checks must use already-loaded real native views');
  const reduced = await ui("return matchMedia('(prefers-reduced-motion: reduce)').matches");
  assert.equal(await ui('return typeof window.DeskMotion?.createMotion'), 'function');
  await workspaceBounds(first);

  const events = [];
  const restorers = [];
  // Observe every native visibility/bounds write, including brief wrong states
  // between polls. Restore the methods even when an assertion fails.
  for (const [id, entry] of controller.entries) {
    for (const method of ['setVisible', 'setBounds']) {
      const descriptor = Object.getOwnPropertyDescriptor(entry.view, method);
      const original = entry.view[method];
      entry.view[method] = function (...args) {
        const result = original.apply(this, args);
        events.push({ at: Date.now(), id, method, value: method === 'setBounds' ? { ...args[0] } : args[0] });
        return result;
      };
      restorers.push(() => { if (descriptor) Object.defineProperty(entry.view, method, descriptor); else delete entry.view[method]; });
    }
  }
  const hidden = label => {
    for (const [id, entry] of controller.entries) assert.equal(entry.view.getVisible(), false, `${label}: ${id} covers the shell/dialog`);
    return true;
  };
  const selectedOnly = async id => {
    assert.equal(store.state.selectedAccountId, id);
    assert.equal(controller.activeId, id);
    const wrong = [...controller.entries].filter(([otherId, entry]) => entry.view.getVisible() !== (otherId === id)).map(([otherId, entry]) => ({ id: otherId, visible: entry.view.getVisible() }));
    if (wrong.length) {
      const renderer = await ui("return {hidden:document.hidden,visibility:document.visibilityState,page:document.body.dataset.page,transition:document.body.classList.contains('workspace-shell-transitioning')};");
      assert.fail(`Only selected native view ${id} may be visible (got ${JSON.stringify(wrong)}); request=${JSON.stringify(controller.request)}; renderer=${JSON.stringify(renderer)}`);
    }
    return true;
  };
  const sameBounds = (actual, expected, label) => {
    for (const key of ['x', 'y', 'width', 'height']) assert.ok(Math.abs(actual[key] - expected[key]) <= 1, `${label}: ${key} ${actual[key]} != ${expected[key]}`);
  };
  try {
    await ui("location.hash = 'overview'");
    await until(async () => await ui("return document.body.dataset.page === 'overview' && !document.body.classList.contains('workspace-shell-transitioning')"), 'workspace hidden before shell entrance test');
    await until(() => { hidden('workspace hidden before shell entrance test'); return true; }, 'native view hidden before shell entrance test');
    await waitForMotion(ui, until);
    const navigationStart = events.length;
    const shellTransition = await ui(`return await (async () => {
        const frames = []; let startedAt = null; let finishedAt = null; let geometryFinishedAt = null;
        const observer = new MutationObserver(() => {
          const transitioning = document.body.classList.contains('workspace-shell-transitioning');
          if (transitioning && startedAt === null) startedAt = Date.now();
          else if (!transitioning && startedAt !== null && finishedAt === null) finishedAt = Date.now();
        });
        observer.observe(document.body, { attributes: true, attributeFilter: ['class'] });
        const changed = new Promise(resolve => addEventListener('hashchange', resolve, { once: true }));
        location.hash = 'workspace'; await changed;
        for (let frame = 0; frame < 180 && finishedAt === null; frame += 1) {
          const transitioning = document.body.classList.contains('workspace-shell-transitioning');
          const sidebarWidth = parseFloat(getComputedStyle(document.querySelector('.sidebar')).width);
          if (transitioning && startedAt === null) startedAt = Date.now();
          if (startedAt !== null && !transitioning && finishedAt === null) finishedAt = Date.now();
          const layoutProperties = ['width', 'flexBasis', 'height', 'margin', 'marginTop', 'marginBottom', 'gap', 'padding', 'paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft'];
          const geometryAnimations = document.getAnimations().map(animation => {
            const properties = [...new Set((animation.effect?.getKeyframes() || [])
              .flatMap(keyframe => layoutProperties.filter(property => Object.hasOwn(keyframe, property))))];
            return { animation, properties, progress: animation.effect?.getComputedTiming().progress };
          }).filter(item => item.properties.length);
          const layoutAnimations = geometryAnimations.flatMap(item => item.properties);
          if (transitioning && geometryAnimations.length && sidebarWidth <= 69
            && geometryAnimations.every(item => item.progress === 1 || item.animation.playState === 'finished')
            && geometryFinishedAt === null) geometryFinishedAt = Date.now();
          frames.push({ at: Date.now(), transitioning, sidebarWidth, layoutAnimations: [...new Set(layoutAnimations)] });
          await new Promise(resolve => requestAnimationFrame(resolve));
        }
        observer.disconnect();
        const rect = document.querySelector('.web-canvas').getBoundingClientRect();
        return { startedAt, geometryFinishedAt, finishedAt, frames, reduced: matchMedia('(prefers-reduced-motion: reduce)').matches,
          activeAnimations: document.getAnimations().filter(animation => animation.playState === 'running').length,
          shellClass: document.body.classList.contains('workspace-shell-transitioning'),
          canvasBounds: { x: rect.x, y: rect.y, width: rect.width, height: rect.height } };
      })()`);
    await until(async () => await ui("return document.body.dataset.page === 'workspace'") && await selectedOnly(first), 'native view restored after workspace shell transition');
    if (!reduced) {
      assert.ok(shellTransition.startedAt && shellTransition.finishedAt,
        `workspace shell transition must start and finish: ${JSON.stringify({ startedAt: shellTransition.startedAt, finishedAt: shellTransition.finishedAt, frameCount: shellTransition.frames.length, first: shellTransition.frames[0], last: shellTransition.frames.at(-1), shellClass: shellTransition.shellClass })}`);
      assert.ok(shellTransition.finishedAt - shellTransition.startedAt >= 180, 'workspace shell transition must have visible duration');
      assert.ok(shellTransition.frames.length > 1, 'workspace shell transition must expose multiple frames');
      assert.ok(shellTransition.frames.some(frame => frame.sidebarWidth > 69 && frame.sidebarWidth < 187), 'sidebar width must visibly pass through intermediate widths');
      assert.ok(shellTransition.frames.at(-1).sidebarWidth <= 69, 'sidebar reaches its final compact width');
      assert.ok(shellTransition.frames.some(frame => frame.layoutAnimations.includes('width')), 'sidebar width interpolation is observable');
      assert.ok(shellTransition.geometryFinishedAt, 'the shell exposes a measurable final-geometry frame before decoration cleanup');
      const transitionEvents = events.slice(navigationStart);
      const hiddenEvent = transitionEvents.find(event => event.id === first && event.method === 'setVisible' && !event.value);
      assert.ok(hiddenEvent, 'native web contents are hidden before their final canvas bounds are applied');
      assert.ok(hiddenEvent.at <= shellTransition.startedAt, 'native web contents are hidden before the first animated geometry frame');
      const boundsWrites = transitionEvents.filter(event => event.id === first && event.method === 'setBounds');
      assert.equal(boundsWrites.length, 1, `native view receives one final bounds update, not per-animation-frame writes: ${JSON.stringify(boundsWrites)}`);
      sameBounds(boundsWrites[0].value, shellTransition.canvasBounds, 'native restore at settled canvas bounds');
      const restored = transitionEvents.find(event => event.id === first && event.method === 'setVisible' && event.value);
      assert.ok(restored, 'native web contents must be restored');
      assert.ok(restored.at >= shellTransition.geometryFinishedAt, 'native web contents restore only after the sidebar and canvas geometry settle');
      assert.ok(restored.at > hiddenEvent.at, 'native web contents must be hidden before they are restored');
      assert.ok(restored.at < shellTransition.finishedAt, 'native page restores at final canvas bounds without waiting for decorative fades');
    } else {
      assert.equal(shellTransition.shellClass, false, 'reduced-motion navigation leaves no shell transition state');
      assert.equal(shellTransition.activeAnimations, 0, 'reduced-motion navigation runs no animations');
    }
    await workspaceBounds(first);
    passed(reduced
      ? 'reduced-motion workspace navigation skips shell animation and restores final native bounds immediately'
      : 'workspace transition animates the sidebar after hiding native contents, then restores at final bounds before fades finish');

    await ui(`
      const probe = window.__deskMotionTest = { frames: 0, violations: [], themeFrames: [], round: null, observer: null };
      probe.readDialog = ${readDialogMotion.toString()};
      const protectedMotion = ${readProtectedMotion.toString()};
      const sample = () => {
        const result = protectedMotion();
        probe.frames++;
        for (const violation of result.violations) if (!probe.violations.includes(violation)) probe.violations.push(violation);
        if (document.documentElement.classList.contains('theme-transitioning')) {
          const rect = document.querySelector('.web-canvas').getBoundingClientRect();
          probe.themeFrames.push({ theme: document.documentElement.dataset.theme, canvas: {x: rect.x, y: rect.y, width: rect.width, height: rect.height} });
        }
        if (probe.round?.startedAt && !probe.round.closedAt) probe.round.frames.push({ at: Date.now(), ...probe.readDialog() });
        probe.frame = requestAnimationFrame(sample);
      };
      sample();
      return { inspected: protectedMotion().inspected };
    `).then(result => assert.ok(result.inspected >= 7, 'Canvas/ancestor protection probe did not cover the actual shell'));

    for (const method of ['button', 'Escape']) {
      await workspaceBounds(first);
      const start = events.length;
      await ui(`
        const probe = window.__deskMotionTest;
        probe.observer?.disconnect();
        const dialog = document.getElementById('account-dialog');
        const round = probe.round = { method: ${JSON.stringify(method)}, startedAt: 0, closedAt: 0, frames: [] };
        probe.observer = new MutationObserver(() => {
          if (dialog.open && !round.startedAt) round.enter = probe.readDialog();
          if (!dialog.open && round.startedAt && !round.closedAt) { round.closedAt = Date.now(); round.atClose = probe.readDialog(); }
        });
        probe.observer.observe(dialog, { attributes: true, attributeFilter: ['open'] });
        document.querySelector('#page-workspace [data-action="add"]').click();
      `);
      await until(() => ui("return document.getElementById('account-dialog').open"), `motion ${method}: dialog opens over loaded native view`);
      hidden(`${method}: opening`);
      await waitForMotion(ui, until);
      hidden(`${method}: entered`);
      if (method === 'button') {
        await ui(`
          const probe = window.__deskMotionTest;
          probe.round.startedAt = Date.now();
          document.querySelector('#account-dialog [data-action="close-dialog"]').click();
          probe.round.immediate = probe.readDialog();
        `);
      } else {
        await ui(`
          const probe = window.__deskMotionTest;
          document.getElementById('account-dialog').addEventListener('cancel', event => {
            probe.round.startedAt = Date.now();
            queueMicrotask(() => { probe.round.immediate = { ...probe.readDialog(), defaultPrevented: event.defaultPrevented }; });
          }, { once: true });
        `);
        window.focus();
        window.webContents.focus();
        window.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Escape' });
        window.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'Escape' });
      }
      const immediate = await until(() => ui('return window.__deskMotionTest.round.immediate || false'), `${method}: same-event close snapshot`);
      if (!reduced) {
        assert.equal(immediate.open, true, `${method}: dialog.close() ran before exit completed`);
        assert.equal(immediate.closing, true, `${method}: missing is-closing state`);
        assert.ok(immediate.animations.some(animation => animation.duration === 120), `${method}: missing 120ms exit`);
        hidden(`${method}: immediately after close begins`);
      } else assert.equal(immediate.open, false, `${method}: reduced-motion dialogs must close immediately`);
      if (method === 'Escape') assert.equal(immediate.defaultPrevented, true, 'Escape must not invoke the UA immediate-close default');
      const round = await until(() => ui('return window.__deskMotionTest.round.closedAt ? window.__deskMotionTest.round : false'), `${method}: actual dialog close after exit`);
      assert.equal(round.atClose.open, false);
      assert.equal(round.atClose.closing, false);
      if (!reduced) {
        assert.ok(round.enter?.animations.some(animation => animation.duration === 180), `${method}: missing 180ms entry`);
        assert.ok(round.closedAt - round.startedAt >= 100, `${method}: dialog closed before its 120ms animation could complete`);
      }
      assert.ok(round.frames.every(frame => frame.open), `${method}: top-layer protection disappeared during exit`);
      for (const event of events.slice(start)) {
        if (event.method === 'setVisible' && event.value) assert.ok(event.at >= round.closedAt, `${method}: native view ${event.id} became visible before dialog.close()`);
      }
      await workspaceBounds(first);
      await selectedOnly(first);
      passed(`${method} dialog exit keeps the loaded native view hidden and dialog open until animation completion, then restores canvas-aligned bounds`);
    }

    // Do not settle between these routes: exercise cancellation/stale show IPC
    // while the 160ms page/toolbar entry animations are still in flight.
    for (const id of accountIds) {
      await ui(`const select = document.getElementById('workspace-account-select'); select.value = ${JSON.stringify(id)}; select.dispatchEvent(new Event('change', {bubbles:true}));`);
      await until(() => selectedOnly(id), `rapid navigation selected loaded account ${id}`);
      const start = events.length;
      for (let turn = 0; turn < 4; turn++) {
        await ui("location.hash = 'settings'; await new Promise(resolve => requestAnimationFrame(resolve));");
        await until(async () => await ui("return document.body.dataset.page === 'settings'") && hidden('rapid settings'), 'rapid settings hides every native view');
        await ui("location.hash = 'workspace'; await new Promise(resolve => requestAnimationFrame(resolve));");
        await until(async () => await ui("return document.body.dataset.page === 'workspace'") && await selectedOnly(id), 'rapid workspace shows only the selected native view');
      }
      await workspaceBounds(id);
      for (const event of events.slice(start)) if (event.method === 'setVisible' && event.value) assert.equal(event.id, id, 'Stale navigation showed the wrong account');
      // A stale page completion must not re-show anything after settings wins.
      await ui("location.hash = 'settings'");
      await until(() => hidden('final rapid settings'), 'rapid navigation final native hide');
      const hiddenStart = events.length;
      await waitForMotion(ui, until);
      hidden('settled rapid settings');
      assert.ok(events.slice(hiddenStart).every(event => event.method !== 'setVisible' || !event.value), 'A stale completion re-showed a native view over settings');
      await ui("location.hash = 'workspace'");
      await workspaceBounds(id);
    }
    await ui(`const select = document.getElementById('workspace-account-select'); select.value = ${JSON.stringify(first)}; select.dispatchEvent(new Event('change', {bubbles:true}));`);
    await workspaceBounds(first);
    passed('rapid workspace/settings reversals cancel stale entries and show only the correct loaded native view');

    for (const theme of ['blue', originalTheme]) {
      const before = await workspaceBounds(first);
      const start = events.length;
      const frameStart = await ui('return window.__deskMotionTest.themeFrames.length');
      // Exercise the real picker/save handler (themeSaving gates the tween),
      // deliberately while workspace remains active so native bounds are live.
      await ui(`
        const picker = document.getElementById('theme-picker');
        const input = picker.querySelector('input[value="' + ${JSON.stringify(theme)} + '"]');
        if (!input || input.checked || picker.disabled || input.matches(':disabled')) throw new Error('Theme picker is not ready');
        input.checked = true;
        input.dispatchEvent(new Event('change', { bubbles: true }));
      `);
      await until(() => ui(`return document.documentElement.dataset.theme === ${JSON.stringify(theme)}`), `workspace theme ${theme} dataset`);
      await waitForMotion(ui, until);
      const result = await ui(`
        const expected = document.createElement('span');
        expected.style.backgroundColor = window.DeskThemes.THEMES.find(theme => theme.id === ${JSON.stringify(theme)}).bg;
        return { background: getComputedStyle(document.body).backgroundColor, expected: expected.style.backgroundColor,
          frames: window.__deskMotionTest.themeFrames.slice(${frameStart}) };
      `);
      assert.equal(result.background, result.expected, 'Theme dataset/save completion must not be mistaken for final paint');
      assert.equal(store.theme, theme);
      if (!reduced) assert.ok(result.frames.length > 0, 'No actual theme-transitioning frame was observed');
      for (const frame of result.frames) sameBounds(frame.canvas, before, `theme ${theme} frame`);
      for (const event of events.slice(start)) {
        if (event.method === 'setBounds' && event.id === first) sameBounds(event.value, before, `theme ${theme} native write`);
        if (event.method === 'setVisible') assert.equal(event.value, event.id === first, `theme ${theme} changed native visibility`);
      }
      sameBounds(await workspaceBounds(first), before, `theme ${theme} final`);
      await selectedOnly(first);
    }
    passed('theme color transitions finish painting without moving, resizing or hiding the loaded native workspace');
    const probe = await ui('return { frames: window.__deskMotionTest.frames, violations: window.__deskMotionTest.violations };');
    assert.ok(probe.frames > 0);
    assert.deepEqual(probe.violations, [], 'Native canvas/workspace/shell ancestors must never animate transform/opacity; toolbar permits opacity only');
    assert.equal(store.state.accounts.length, accountIds.length, 'Motion/cancel checks must not create or remove accounts');
    passed('every sampled frame keeps native canvas and all shell/workspace ancestors free of transform/opacity animations');
  } finally {
    for (const restore of restorers.reverse()) restore();
    await ui('const probe = window.__deskMotionTest; if (probe) { cancelAnimationFrame(probe.frame); probe.observer?.disconnect(); delete window.__deskMotionTest; }');
  }
};
