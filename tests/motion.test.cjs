'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createMotion, DURATIONS, EASING } = require('../motion.js');

test('reduced-motion CSS also disables native dialog backdrop animations', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const css = fs.readFileSync(path.join(__dirname, '..', 'motion.css'), 'utf8');
  assert.match(css, /@media\s*\(prefers-reduced-motion:\s*reduce\)[\s\S]*\*::backdrop[\s\S]*animation:\s*none\s*!important/);
});

function classes(...names) {
  const values = new Set(names);
  return { add: name => values.add(name), remove: name => values.delete(name), contains: name => values.has(name) };
}
function fixture({ reduced = false, desktop = false, supported = true } = {}) {
  const listeners = new Set(), timers = new Map();
  let timerId = 0;
  const media = { matches: reduced, addEventListener: (_, listener) => listeners.add(listener), removeEventListener: (_, listener) => listeners.delete(listener) };
  const doc = { documentElement: { classList: classes() }, body: { classList: classes(...(desktop ? ['desktop-mode'] : [])) } };
  const win = {
    document: doc, matchMedia: () => media,
    getComputedStyle: () => ({ opacity: '0.8', transform: 'none', backgroundColor: 'rgb(250, 249, 246)' }),
    setTimeout: (callback, duration) => { const id = ++timerId; timers.set(id, { callback, duration }); return id; },
    clearTimeout: id => timers.delete(id)
  };
  function element(id = '') {
    const animations = [];
    const children = new Set();
    const node = {
      id, animations, children, hidden: false, open: false, modalShows: 0, closes: 0,
      classList: classes(), contains: child => children.has(child),
      closest: () => null, querySelector: () => null,
      showModal() { this.open = true; this.modalShows++; },
      close() { this.open = false; this.closes++; }
    };
    if (supported) node.animate = (frames, options) => {
      let resolve, reject;
      const animation = { frames, options, cancelled: false,
        finished: new Promise((yes, no) => { resolve = yes; reject = no; }),
        finish: () => resolve(),
        cancel() { this.cancelled = true; reject(new Error('cancelled')); }
      };
      animations.push(animation);
      return animation;
    };
    return node;
  }
  const controller = createMotion(win, doc);
  return { controller, doc, win, media, listeners, timers, element,
    setReduced(value) { media.matches = value; for (const listener of listeners) listener(); },
    flushTimers() { for (const { callback } of [...timers.values()]) callback(); }
  };
}

test('motion uses short, bounded durations and a non-bouncy shared easing curve', () => {
  assert.equal(EASING, 'cubic-bezier(0.2, 0.8, 0.2, 1)');
  for (const duration of Object.values(DURATIONS)) assert.ok(duration >= 100 && duration <= 240);
});

test('first navigation and same-page navigation do not animate; switching cancels obsolete animation', () => {
  const f = fixture();
  const first = f.element('page-overview'), second = f.element('page-settings'), third = f.element('page-downloads');
  f.controller.page(first);
  assert.equal(first.animations.length, 0);
  f.controller.page(second);
  assert.equal(second.animations.length, 1);
  assert.equal(second.animations[0].options.duration, 160);
  assert.deepEqual(second.animations[0].frames, [{ opacity: 0.9 }, { opacity: 1 }]);
  f.controller.page(second);
  assert.equal(second.animations.length, 1);
  f.controller.page(third);
  assert.equal(second.animations[0].cancelled, true);
  assert.equal(third.animations.length, 1);
  f.controller.dispose();
});

test('desktop workspace animates only toolbar opacity, never the native canvas or its ancestors', () => {
  const f = fixture({ desktop: true });
  const first = f.element('page-overview'), workspace = f.element('page-workspace'), toolbar = f.element('toolbar');
  workspace.querySelector = selector => selector === '.web-toolbar' ? toolbar : null;
  f.controller.page(first); f.controller.page(workspace);
  assert.equal(workspace.animations.length, 0);
  assert.equal(toolbar.animations.length, 1);
  assert.equal(toolbar.animations[0].options.duration, 160);
  assert.deepEqual(toolbar.animations[0].frames, [{ opacity: 0.9 }, { opacity: 1 }]);
  f.controller.dispose();
});

test('card refresh is opacity-only and hidden grids are not animated', () => {
  const f = fixture();
  const grid = f.element();
  grid.closest = () => ({ hidden: true });
  f.controller.refresh(grid);
  assert.equal(grid.animations.length, 0);
  grid.closest = () => null;
  f.controller.refresh(grid);
  assert.equal(grid.animations.length, 1);
  assert.ok(grid.animations[0].frames.every(frame => !('transform' in frame)));
  f.controller.dispose();
});

test('finished page animations release fill effects instead of retaining transforms or compositor layers', async () => {
  const f = fixture();
  f.controller.page(f.element());
  const target = f.element();
  f.controller.page(target);
  const animation = target.animations[0];
  animation.finish();
  await animation.finished; await Promise.resolve();
  assert.equal(animation.cancelled, true);
  f.controller.dispose();
});

test('dialog exit preserves modal protection until its animation finishes and repeated close is coalesced', async () => {
  const f = fixture();
  const dialog = f.element();
  f.controller.openDialog(dialog);
  assert.equal(dialog.open, true);
  const opening = dialog.animations[0];
  const closing = f.controller.closeDialog(dialog);
  assert.equal(opening.cancelled, true);
  assert.equal(f.controller.closeDialog(dialog), closing);
  assert.equal(dialog.open, true);
  assert.equal(dialog.classList.contains('is-closing'), true);
  dialog.animations.at(-1).finish();
  await closing;
  assert.equal(dialog.open, false);
  assert.equal(dialog.closes, 1);
  assert.equal(dialog.classList.contains('is-closing'), false);
  f.controller.dispose();
});

test('reopening a closing dialog cancels the stale exit and cannot close the new dialog', async () => {
  const f = fixture();
  const dialog = f.element();
  f.controller.openDialog(dialog);
  const closing = f.controller.closeDialog(dialog);
  f.controller.openDialog(dialog);
  await closing;
  assert.equal(dialog.open, true);
  assert.equal(dialog.closes, 0);
  assert.equal(dialog.modalShows, 1);
  assert.equal(dialog.classList.contains('is-closing'), false);
  f.controller.dispose();
});

test('theme applies synchronously and cleans up paint transitions after a bounded timer', () => {
  const f = fixture();
  let applied = 0;
  f.controller.changeTheme(() => { applied++; });
  assert.equal(applied, 1);
  assert.equal(f.doc.documentElement.classList.contains('theme-transitioning'), true);
  assert.equal(f.timers.size, 1);
  assert.equal([...f.timers.values()][0].duration, 260);
  f.controller.changeTheme(() => { applied++; });
  assert.equal(applied, 2);
  assert.equal(f.timers.size, 1);
  f.flushTimers();
  assert.equal(f.doc.documentElement.classList.contains('theme-transitioning'), false);
  assert.equal(f.timers.size, 0);
  f.controller.dispose();
});

test('reduced-motion mode updates every interface immediately without animation or theme timers', async () => {
  const f = fixture({ reduced: true });
  const first = f.element(), second = f.element(), dialog = f.element();
  f.controller.page(first); f.controller.page(second); f.controller.refresh(second);
  f.controller.openDialog(dialog);
  const closing = f.controller.closeDialog(dialog);
  assert.equal(dialog.open, false);
  await closing;
  let applied = false;
  f.controller.changeTheme(() => { applied = true; });
  assert.equal(applied, true);
  assert.equal(f.timers.size, 0);
  assert.equal(first.animations.length + second.animations.length + dialog.animations.length, 0);
  f.controller.dispose();
});

test('changing reduced-motion preference finishes a pending close and clears active theme transitions', async () => {
  const f = fixture();
  const dialog = f.element();
  f.controller.openDialog(dialog);
  const closing = f.controller.closeDialog(dialog);
  f.controller.changeTheme(() => {});
  f.setReduced(true);
  await closing;
  assert.equal(dialog.open, false);
  assert.equal(dialog.animations.at(-1).cancelled, true);
  assert.equal(f.timers.size, 0);
  assert.equal(f.doc.documentElement.classList.contains('theme-transitioning'), false);
  f.controller.dispose();
});

test('browsers without Web Animations retain working dialog and navigation behavior', async () => {
  const f = fixture({ supported: false });
  const dialog = f.element();
  f.controller.openDialog(dialog);
  assert.equal(dialog.open, true);
  await f.controller.closeDialog(dialog);
  assert.equal(dialog.open, false);
  f.controller.page(f.element()); f.controller.page(f.element());
  f.controller.dispose();
});

test('disposing cancels animations, drops listeners and clears theme timers', () => {
  const f = fixture();
  const dialog = f.element();
  f.controller.openDialog(dialog);
  f.controller.changeTheme(() => {});
  f.controller.dispose();
  assert.equal(dialog.animations[0].cancelled, true);
  assert.equal(f.timers.size, 0);
  assert.equal(f.listeners.size, 0);
  f.controller.openDialog(dialog);
  assert.equal(dialog.animations.length, 1);
});
