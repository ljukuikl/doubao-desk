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
  const sidebar = element('sidebar');
  const mainNav = element('main-nav');
  const brand = element('brand');
  const breadcrumbs = element('breadcrumbs');
  const workspaceLabel = element('workspace-label');
  const brandMark = element('brand-mark');
  const localNote = element('local-note');
  const navItems = [element('nav-overview'), element('nav-workspace'), element('nav-downloads'), element('nav-settings')];
  const navSeparator = element('nav-separator');
  const sidebarFooter = element('sidebar-footer');
  const footerButton = element('footer-button');
  const labels = [element('brand-label'), workspaceLabel, localNote, element('theme-label'), element('overview-label'), element('overview-count')];
  const doc = {
    documentElement: { classList: classes() },
    body: { classList: classes(...(desktop ? ['desktop-mode'] : [])), dataset: { page: '' } },
    querySelector: selector => ({ '.sidebar': sidebar, '.main-nav': mainNav, '.main-nav .nav-separator': navSeparator, '.sidebar-footer': sidebarFooter, '.sidebar-footer .text-button': footerButton, '.brand': brand, '.breadcrumbs': breadcrumbs, '.workspace-label': workspaceLabel, '.local-note': localNote, '.brand-mark': brandMark })[selector] || null,
    querySelectorAll: selector => selector.startsWith('.brand > span:last-child') ? labels : selector === '.main-nav .nav-item' ? navItems : [],
  };
  const win = {
    document: doc, innerWidth: 1440, matchMedia: () => media,
    getComputedStyle: node => ({
      opacity: labels.includes(node) && doc.body.dataset.page === 'workspace' && !doc.body.classList.contains('workspace-shell-transitioning') ? '0' : '1',
      transform: 'none', backgroundColor: 'rgb(250, 249, 246)',
      height: node === brand ? doc.body.dataset.page === 'workspace' ? '40px' : '42px' : node === workspaceLabel ? '17px' : node === sidebarFooter ? doc.body.dataset.page === 'workspace' ? '29px' : '35px' : '',
      width: node === sidebar ? doc.body.dataset.page === 'workspace' ? '68px' : '188px' : node === workspaceLabel ? '145px' : node === localNote ? '161px' : '',
      flexBasis: node === sidebar ? doc.body.dataset.page === 'workspace' ? '68px' : '188px' : '',
      paddingTop: node === sidebar ? doc.body.dataset.page === 'workspace' ? '18px' : '22px' : '',
      paddingRight: node === sidebar ? doc.body.dataset.page === 'workspace' ? '10px' : '13px' : '',
      paddingBottom: node === sidebar ? doc.body.dataset.page === 'workspace' ? '12px' : '14px' : '',
      paddingLeft: node === sidebar ? doc.body.dataset.page === 'workspace' ? '10px' : '13px' : '',
      gap: node === mainNav ? doc.body.dataset.page === 'workspace' ? '10px' : '7px' : '',
      ...(node === brand ? { gap: doc.body.dataset.page === 'workspace' ? '0px' : '8px' } : {}),
      display: node === workspaceLabel && doc.body.dataset.page === 'workspace' || labels.includes(node) && doc.body.dataset.page === 'workspace' && !doc.body.classList.contains('workspace-shell-transitioning') && ['brand-label', 'local-note', 'theme-label'].includes(node.id) ? 'none' : 'flex',
      clipPath: labels.includes(node) && doc.body.dataset.page === 'workspace' && ['overview-label', 'overview-count'].includes(node.id) && !doc.body.classList.contains('workspace-shell-transitioning') ? 'inset(50%)' : 'none',
      marginTop: node === workspaceLabel ? '24px' : node === mainNav ? doc.body.dataset.page === 'workspace' ? '24px' : '0px' : '',
      marginBottom: node === workspaceLabel ? '12px' : '',
      transform: node === brandMark && doc.body.dataset.page === 'workspace' ? 'matrix(0.82, 0, 0, 0.82, 0, 0)' : 'none',
      ...(node === workspaceLabel ? { paddingTop: '0px', paddingBottom: '0px' } : {}),
      ...(node === localNote ? { height: '80px', paddingTop: '12px', paddingBottom: '12px', marginTop: '0px', marginBottom: '0px' } : {}),
      ...(navItems.includes(node) ? { paddingTop: '0px', paddingRight: doc.body.dataset.page === 'workspace' ? '0px' : '13px', paddingBottom: '0px', paddingLeft: doc.body.dataset.page === 'workspace' ? '15px' : '13px', minHeight: doc.body.dataset.page === 'workspace' ? '42px' : '45px' } : {}),
      ...(node === navSeparator ? { marginTop: doc.body.dataset.page === 'workspace' ? '8px' : '16px', marginBottom: doc.body.dataset.page === 'workspace' ? '8px' : '11px', marginRight: doc.body.dataset.page === 'workspace' ? '0px' : '10px', marginLeft: doc.body.dataset.page === 'workspace' ? '0px' : '10px' } : {}),
      ...(node === sidebarFooter ? { height: doc.body.dataset.page === 'workspace' ? '29px' : '34px', paddingTop: doc.body.dataset.page === 'workspace' ? '12px' : '16px', paddingRight: doc.body.dataset.page === 'workspace' ? '0px' : '7px', paddingBottom: '0px', paddingLeft: doc.body.dataset.page === 'workspace' ? '0px' : '7px', gridTemplateColumns: doc.body.dataset.page === 'workspace' ? '3.5px 40px 3.5px' : '103px 44px 0px' } : {}),
      ...(node === footerButton ? { fontSize: doc.body.dataset.page === 'workspace' ? '10px' : '11px', lineHeight: doc.body.dataset.page === 'workspace' ? '16px' : '17.6px' } : {}),
    }),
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
  const layoutElements = [sidebar, mainNav, ...navItems, navSeparator, brand, sidebarFooter, footerButton, workspaceLabel, localNote];
  return { controller, doc, win, media, listeners, timers, element, sidebar, mainNav, navItems, navSeparator, sidebarFooter, footerButton, brand, breadcrumbs, brandMark, workspaceLabel, localNote, labels, layoutElements,
    setReduced(value) { media.matches = value; for (const listener of listeners) listener(); },
    flushTimers() { for (const { callback } of [...timers.values()]) callback(); }
  };
}

test('motion uses short, bounded durations and a non-bouncy shared easing curve', () => {
  assert.equal(EASING, 'cubic-bezier(0.4, 0, 0.2, 1)');
  for (const duration of Object.values(DURATIONS)) assert.ok(duration >= 100 && duration <= 320);
  assert.ok(DURATIONS.workspaceLabels < DURATIONS.workspaceShell, 'label fills remain until shell cleanup even when their fade ends earlier');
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

test('desktop page navigation never fades large page surfaces', () => {
  const f = fixture({ desktop: true });
  const overview = f.element('page-overview');
  const settings = f.element('page-settings');
  f.controller.page(overview);
  f.controller.page(settings);
  assert.equal(settings.animations.length, 0);
  f.controller.dispose();
});

test('desktop workspace animates only toolbar opacity, never the native canvas or its ancestors', () => {
  const f = fixture({ desktop: true });
  f.win.innerWidth = 390;
  const first = f.element('page-overview'), workspace = f.element('page-workspace'), toolbar = f.element('toolbar');
  workspace.querySelector = selector => selector === '.web-toolbar' ? toolbar : null;
  f.controller.page(first); f.controller.page(workspace);
  assert.equal(workspace.animations.length, 0);
  assert.equal(toolbar.animations.length, 1);
  assert.equal(toolbar.animations[0].options.duration, DURATIONS.workspacePage);
  assert.deepEqual(toolbar.animations[0].frames, [{ opacity: 0.42 }, { opacity: 1 }]);
  assert.equal(f.breadcrumbs.animations.length, 1);
  f.controller.dispose();
});

test('desktop workspace entry animates the sidebar shell and preserves native canvas isolation', async () => {
  const f = fixture({ desktop: true });
  const overview = f.element('page-overview');
  const workspace = f.element('page-workspace');
  const toolbar = f.element('toolbar');
  const initialFrame = element => {
    const style = f.win.getComputedStyle(element);
    const properties = element === f.sidebar ? ['width', 'flexBasis', 'paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft']
      : element === f.mainNav ? ['marginTop', 'gap']
        : element === f.brand ? ['gap', 'height']
          : element === f.brandMark ? ['transform']
          : element === f.navSeparator ? ['marginTop', 'marginRight', 'marginBottom', 'marginLeft']
              : element === f.sidebarFooter ? ['height', 'paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft', 'gridTemplateColumns']
                : element === f.footerButton ? ['fontSize', 'lineHeight']
                : f.navItems.includes(element) ? ['paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft', 'minHeight']
                  : element === f.workspaceLabel || element === f.localNote ? ['opacity', 'height', 'paddingTop', 'paddingBottom', 'marginTop', 'marginBottom'] : ['opacity'];
    return Object.fromEntries(properties.map(property => [property, style[property]]));
  };
  workspace.querySelector = selector => selector === '.web-toolbar' ? toolbar : null;

  f.controller.page(overview, () => { f.doc.body.dataset.page = 'overview'; });
  const initialFrames = new Map([...f.layoutElements, f.brandMark].map(element => [element, initialFrame(element)]));
  const transition = f.controller.page(workspace, () => { f.doc.body.dataset.page = 'workspace'; });

  assert.equal(f.sidebar.animations.length, 1);
  assert.equal(f.sidebar.animations[0].frames[0].width, '188px');
  assert.equal(f.sidebar.animations[0].frames.at(-1).width, '68px');
  for (const label of f.labels) {
    assert.equal(label.animations.length, 1);
    assert.equal(label.animations[0].frames.at(-1).opacity, 0);
    const isSlot = label === f.workspaceLabel || label === f.localNote;
    assert.equal(label.animations[0].options.duration, isSlot ? DURATIONS.workspaceShell : DURATIONS.workspaceLabels);
    if (isSlot) {
      assert.equal(label.animations[0].frames[1].opacity, 0);
      assert.ok(label.animations[0].frames[1].offset > 0 && label.animations[0].frames[1].offset <= 0.25, 'vertical slot labels fade out before their height crushes text');
    }
  }
  assert.equal(f.workspaceLabel.animations[0].frames[0].height, '17px');
  assert.equal(f.workspaceLabel.animations[0].frames.at(-1).height, '0px');
  assert.equal(f.mainNav.animations.length, 1);
  assert.deepEqual(f.mainNav.animations[0].frames, [{ marginTop: '0px', gap: '7px' }, { marginTop: '24px', gap: '10px' }]);
  assert.equal(f.brand.animations.length, 1);
  assert.equal(f.brand.animations[0].frames[0].gap, '8px');
  assert.equal(f.brand.animations[0].frames.at(-1).gap, '0px');
  assert.equal(f.brand.animations[0].frames[0].height, '42px');
  assert.equal(f.brand.animations[0].frames.at(-1).height, '40px');
  for (const element of [...f.layoutElements, f.brandMark]) {
    const animation = element.animations.at(-1);
    assert.ok(animation, `${element.id} should have a shell animation`);
    const expectedStart = initialFrames.get(element);
    assert.deepEqual(animation.frames[0], expectedStart, `${element.id || 'shell'} must animate from its original computed layout`);
  }
  assert.equal(f.brandMark.animations.length, 1);
  assert.deepEqual(f.brandMark.animations[0].frames, [{ transform: 'none' }, { transform: 'scale(0.82)' }]);
  assert.equal(toolbar.animations.length, 1);
  assert.equal(toolbar.animations[0].options.duration, DURATIONS.workspacePage);
  assert.deepEqual(toolbar.animations[0].frames, [{ opacity: 0.42 }, { opacity: 1 }]);
  assert.equal(f.breadcrumbs.animations.length, 1);
  assert.deepEqual(f.breadcrumbs.animations[0].frames, [{ opacity: 0.42 }, { opacity: 1 }]);
  assert.equal(workspace.animations.length, 0);
  assert.equal(f.doc.body.classList.contains('workspace-shell-transitioning'), true);

  for (const node of [...f.layoutElements, f.brandMark]) node.animations[0].finish();
  await transition.layoutSettled;
  assert.equal(f.doc.body.classList.contains('workspace-shell-transitioning'), true, 'decoration continues after final shell geometry is ready');
  assert.equal(f.sidebar.animations[0].cancelled, false, 'shell fill remains until its decoration group is cleaned up');
  f.breadcrumbs.animations[0].finish();
  f.brandMark.animations[0].finish();
  for (const label of f.labels) label.animations[0].finish();
  toolbar.animations[0].finish();
  await transition;
  assert.equal(f.doc.body.classList.contains('workspace-shell-transitioning'), false);
  assert.equal(f.win.getComputedStyle(f.workspaceLabel).display, 'none');
  f.controller.dispose();
});

test('desktop workspace shell respects reduced motion and immediately restores the native layout path', async () => {
  const f = fixture({ desktop: true, reduced: true });
  const overview = f.element('page-overview');
  const workspace = f.element('page-workspace');
  const toolbar = f.element('toolbar');
  workspace.querySelector = selector => selector === '.web-toolbar' ? toolbar : null;

  f.controller.page(overview, () => { f.doc.body.dataset.page = 'overview'; });
  await f.controller.page(workspace, () => { f.doc.body.dataset.page = 'workspace'; });

  assert.equal(f.sidebar.animations.length, 0);
  assert.ok(f.labels.every(label => label.animations.length === 0));
  assert.equal(toolbar.animations.length, 0);
  assert.equal(f.doc.body.classList.contains('workspace-shell-transitioning'), false);
  f.controller.dispose();
});

test('leaving desktop workspace expands the shell and cancels an interrupted reverse transition', async () => {
  const f = fixture({ desktop: true });
  const overview = f.element('page-overview');
  const workspace = f.element('page-workspace');
  const settings = f.element('page-settings');
  workspace.querySelector = () => null;
  f.controller.page(overview, () => { f.doc.body.dataset.page = 'overview'; });
  const entry = f.controller.page(workspace, () => { f.doc.body.dataset.page = 'workspace'; });
  for (const node of [...f.layoutElements, f.brandMark, ...f.labels]) node.animations[0].finish();
  f.breadcrumbs.animations[0].finish();
  await entry;

  const exit = f.controller.page(overview, () => { f.doc.body.dataset.page = 'overview'; });
  assert.equal(overview.animations.length, 0, 'large overview surface remains static when returning from workspace');
  assert.deepEqual(f.breadcrumbs.animations.at(-1).frames, [{ opacity: 0.42 }, { opacity: 1 }]);
  assert.deepEqual(f.sidebar.animations.at(-1).frames, [
    { width: '68px', flexBasis: '68px', paddingTop: '18px', paddingRight: '10px', paddingBottom: '12px', paddingLeft: '10px' },
    { width: '188px', flexBasis: '188px', paddingTop: '22px', paddingRight: '13px', paddingBottom: '14px', paddingLeft: '13px' },
  ]);
  assert.deepEqual(f.mainNav.animations.at(-1).frames, [{ marginTop: '24px', gap: '10px' }, { marginTop: '0px', gap: '7px' }]);
  assert.deepEqual(f.brand.animations.at(-1).frames, [{ gap: '0px', height: '40px' }, { gap: '8px', height: '42px' }]);
  assert.ok(f.labels.every(label => {
    const frames = label.animations.at(-1).frames;
    return Number(frames[0].opacity) === 0
      && Number(frames[1].opacity) === 0
      && frames[1].offset >= 0.65
      && Number(frames.at(-1).opacity) === 1;
  }), 'expanding labels stay hidden until the sidebar opens enough room, then fade to 1');

  f.controller.page(settings, () => { f.doc.body.dataset.page = 'settings'; });
  await exit;
  assert.equal(f.sidebar.animations.at(-1).cancelled, true);
  assert.equal(f.mainNav.animations.at(-1).cancelled, true);
  assert.equal(f.brand.animations.at(-1).cancelled, true);
  assert.equal(f.breadcrumbs.animations.at(-1).cancelled, true);
  assert.equal(f.brandMark.animations.at(-1).cancelled, true);
  assert.equal(f.doc.body.classList.contains('workspace-shell-transitioning'), false);
  assert.equal(settings.animations.length, 0, 'desktop page navigation skips full-page fades');
  f.controller.dispose();
});

test('workspace motion snapshots live computed styles and keeps hidden labels filled until shell cleanup', async () => {
  const f = fixture({ desktop: true });
  const computedStyle = f.win.getComputedStyle;
  // CSSStyleDeclaration is live in Chromium: retaining it across update() must
  // not change an already-captured start keyframe into the target frame.
  f.win.getComputedStyle = node => new Proxy({}, { get: (_target, property) => computedStyle(node)[property] });
  const overview = f.element('page-overview'), workspace = f.element('page-workspace');
  f.controller.page(overview, () => { f.doc.body.dataset.page = 'overview'; });
  const entry = f.controller.page(workspace, () => { f.doc.body.dataset.page = 'workspace'; });
  for (const label of f.labels) label.animations.at(-1).finish();
  await Promise.resolve(); await Promise.resolve();
  assert.ok(f.labels.every(label => !label.animations.at(-1).cancelled), 'finished label fills must remain until all shell animations finish');
  assert.equal(f.doc.body.classList.contains('workspace-shell-transitioning'), true);
  for (const node of [...f.layoutElements, f.brandMark, f.breadcrumbs]) node.animations.at(-1).finish();
  await entry;
  assert.equal(f.doc.body.classList.contains('workspace-shell-transitioning'), false);
  assert.ok(f.labels.every(label => label.animations.at(-1).cancelled));

  const exit = f.controller.page(overview, () => { f.doc.body.dataset.page = 'overview'; });
  for (const label of f.labels) assert.equal(Number(label.animations.at(-1).frames[0].opacity), 0, 'expanding labels must start hidden even when computed styles are live');
  assert.equal(f.workspaceLabel.animations.length, 2, 'workspace label expands with the nav spacing');
  assert.equal(f.workspaceLabel.animations.at(-1).frames[0].opacity, 0);
  assert.equal(f.workspaceLabel.animations.at(-1).frames[0].height, '0px');
  f.controller.dispose();
  await exit;
  assert.equal(f.timers.size, 0);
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

test('stalled animations release their fill effect after a bounded timeout', async () => {
  const f = fixture();
  f.controller.page(f.element());
  const target = f.element();
  f.controller.page(target);
  const animation = target.animations[0];

  assert.equal([...f.timers.values()][0].duration, DURATIONS.page + 120);
  f.flushTimers();
  await Promise.resolve();
  await Promise.resolve();

  assert.equal(animation.cancelled, true);
  assert.equal(f.timers.size, 0);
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

test('workspace account rail animates width/padding/opacity and respects reduced motion', async () => {
  const f = fixture({ desktop: true });
  const rail = f.element('workspace-account-rail');
  let opened = false;
  const originalStyle = f.win.getComputedStyle;
  f.win.getComputedStyle = node => node === rail
    ? { width: opened ? '168px' : '0px', paddingLeft: opened ? '7px' : '0px', paddingRight: opened ? '7px' : '0px', opacity: opened ? '1' : '0' }
    : originalStyle(node);

  const opening = f.controller.rail(rail, true, () => { opened = true; });
  assert.equal(f.doc.body.classList.contains('workspace-rail-transitioning'), true);
  assert.equal(rail.animations.length, 1);
  assert.equal(rail.animations[0].options.duration, DURATIONS.rail);
  assert.deepEqual(rail.animations[0].frames, [
    { width: '0px', paddingLeft: '0px', paddingRight: '0px', opacity: 0 },
    { width: '168px', paddingLeft: '7px', paddingRight: '7px', opacity: 1 },
  ]);
  rail.animations[0].finish();
  await opening;
  assert.equal(f.doc.body.classList.contains('workspace-rail-transitioning'), false);
  assert.equal(rail.animations[0].cancelled, true);

  const closing = f.controller.rail(rail, false, () => { opened = false; });
  assert.equal(f.doc.body.classList.contains('workspace-rail-transitioning'), true);
  assert.deepEqual(rail.animations[1].frames, [
    { width: '168px', paddingLeft: '7px', paddingRight: '7px', opacity: 1 },
    { width: '0px', paddingLeft: '0px', paddingRight: '0px', opacity: 0 },
  ]);
  rail.animations[1].finish();
  await closing;
  assert.equal(f.doc.body.classList.contains('workspace-rail-transitioning'), false);
  assert.equal(rail.animations[1].cancelled, true);

  f.setReduced(true);
  await f.controller.rail(rail, true, () => { opened = true; });
  assert.equal(opened, true);
  assert.equal(rail.animations.length, 2);
  assert.equal(f.doc.body.classList.contains('workspace-rail-transitioning'), false);
  f.controller.dispose();
});
