(function (root, factory) {
  'use strict';
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.DeskMotion = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';
  const EASING = 'cubic-bezier(0.2, 0.8, 0.2, 1)';
  const DURATIONS = Object.freeze({ page: 160, refresh: 140, open: 180, close: 120, theme: 220, workspaceShell: 220, workspaceLabels: 180 });
  const WORKSPACE_SHELL_PROPERTIES = Object.freeze(['width', 'flexBasis', 'paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft']);
  const WORKSPACE_NAV_PROPERTIES = Object.freeze(['marginTop', 'gap']);
  const WORKSPACE_BRAND_PROPERTIES = Object.freeze(['gap']);
  const WORKSPACE_LABELS = '.brand > span:last-child, .workspace-label, .local-note, .sidebar-footer > span, .main-nav .nav-item > span';

  function createMotion(win, doc = win.document) {
    const media = win.matchMedia?.('(prefers-reduced-motion: reduce)');
    const active = new Map();
    const closing = new Map();
    let lastPage = null;
    let themeTimer = null;
    let workspaceShell = null;
    let disposed = false;
    const reduced = () => disposed || media?.matches === true;

    function stop(element) {
      const state = active.get(element);
      if (!state) return;
      active.delete(element);
      win.clearTimeout(state.timer);
      state.animation.cancel();
    }
    function stopTree(element) {
      for (const target of active.keys()) if (target === element || element?.contains(target)) stop(target);
    }
    function cancelWorkspaceShell() {
      const transition = workspaceShell;
      if (!transition) return;
      workspaceShell = null;
      for (const element of transition.elements) stop(element);
      doc.body.classList.remove('workspace-shell-transitioning');
    }
    function play(element, frames, duration) {
      stop(element);
      if (!element || reduced() || typeof element.animate !== 'function') return Promise.resolve();
      const animation = element.animate(frames, { duration, easing: EASING, fill: 'both' });
      const state = { animation, timer: null };
      active.set(element, state);
      state.timer = win.setTimeout(() => {
        if (active.get(element) !== state) return;
        active.delete(element);
        win.clearTimeout(state.timer);
        animation.cancel();
      }, duration + 120);
      return animation.finished.catch(() => {}).then(() => {
        if (active.get(element) !== state) return;
        active.delete(element);
        win.clearTimeout(state.timer);
        animation.cancel(); // Do not retain compositor layers or final inline styles.
      });
    }
    function page(element, update) {
      if (!element) { update?.(); return Promise.resolve(); }
      if (element === lastPage) { update?.(); return workspaceShell?.promise || Promise.resolve(); }
      const previous = lastPage;
      stopTree(previous);
      const desktopMode = doc.body.classList.contains('desktop-mode');
      const desktopWorkspace = desktopMode && element.id === 'page-workspace';
      const workspaceTransition = desktopMode && previous
        && (desktopWorkspace || previous.id === 'page-workspace');
      const sidebar = workspaceTransition ? doc.querySelector('.sidebar') : null;
      const mainNav = workspaceTransition ? doc.querySelector('.main-nav') : null;
      const brand = workspaceTransition ? doc.querySelector('.brand') : null;
      const workspaceLabel = workspaceTransition ? doc.querySelector('.workspace-label') : null;
      const brandMark = workspaceTransition ? doc.querySelector('.brand-mark') : null;
      const animateShell = !!(sidebar && win.innerWidth > 680 && !reduced());
      const startStyle = animateShell ? win.getComputedStyle(sidebar) : null;
      const startFrame = animateShell
        ? Object.fromEntries(WORKSPACE_SHELL_PROPERTIES.map(property => [property, startStyle[property]]))
        : null;
      const labels = animateShell ? [...doc.querySelectorAll(WORKSPACE_LABELS)] : [];
      const startLabelStyles = labels.map(label => win.getComputedStyle(label));
      const startNavStyle = animateShell ? win.getComputedStyle(mainNav) : null;
      const startNavFrame = animateShell
        ? Object.fromEntries(WORKSPACE_NAV_PROPERTIES.map(property => [property, startNavStyle[property]]))
        : null;
      const startBrandStyle = animateShell ? win.getComputedStyle(brand) : null;
      const startBrandFrame = animateShell
        ? Object.fromEntries(WORKSPACE_BRAND_PROPERTIES.map(property => [property, startBrandStyle[property]]))
        : null;
      const startBrandTransform = animateShell ? win.getComputedStyle(brandMark).transform : null;
      cancelWorkspaceShell();
      if (animateShell) doc.body.classList.add('workspace-shell-transitioning');
      update?.();
      lastPage = element;
      if (!previous || element.hidden || reduced()) {
        if (animateShell) doc.body.classList.remove('workspace-shell-transitioning');
        return Promise.resolve();
      }
      // Coordinate shell motion through renderer elements, then apply the final
      // measured canvas bounds to the native WebContentsView after it settles.
      if (workspaceTransition) {
        const toolbarMotion = desktopWorkspace
          ? play(element.querySelector('.web-toolbar'), [{ opacity: 0.9 }, { opacity: 1 }], DURATIONS.page)
          : Promise.resolve();
        const pageMotion = desktopWorkspace
          ? Promise.resolve()
          : play(element, [{ opacity: 0.9 }, { opacity: 1 }], DURATIONS.page);
        if (!animateShell) return Promise.all([toolbarMotion, pageMotion]);

        const endStyle = win.getComputedStyle(sidebar);
        const endFrame = Object.fromEntries(WORKSPACE_SHELL_PROPERTIES.map(property => [property, endStyle[property]]));
        const endNavStyle = win.getComputedStyle(mainNav);
        const endNavFrame = Object.fromEntries(WORKSPACE_NAV_PROPERTIES.map(property => [property, endNavStyle[property]]));
        const endBrandStyle = win.getComputedStyle(brand);
        const endBrandFrame = Object.fromEntries(WORKSPACE_BRAND_PROPERTIES.map(property => [property, endBrandStyle[property]]));
        const endBrandTransform = win.getComputedStyle(brandMark).transform;
        const transition = { elements: [sidebar, mainNav, brand, brandMark, ...labels, element.querySelector('.web-toolbar')], promise: null };
        workspaceShell = transition;
        const entering = desktopWorkspace;
        const motions = [
          play(sidebar, [startFrame, endFrame], DURATIONS.workspaceShell),
          play(mainNav, [startNavFrame, endNavFrame], DURATIONS.workspaceShell),
          play(brand, [startBrandFrame, endBrandFrame], DURATIONS.workspaceShell),
          play(brandMark, [{ transform: startBrandTransform }, { transform: endBrandTransform }], DURATIONS.workspaceShell),
          ...labels.map((label, index) => {
            const startStyle = startLabelStyles[index];
            const endStyle = win.getComputedStyle(label);
            const hiddenAtStart = startStyle.display === 'none' || startStyle.clipPath === 'inset(50%)';
            const from = { opacity: hiddenAtStart ? 0 : startStyle.opacity };
            const to = { opacity: entering ? 0 : 1 };
            if (label === workspaceLabel) {
              Object.assign(from, hiddenAtStart
                ? { height: '0px', marginTop: '0px', marginBottom: '0px' }
                : { height: startStyle.height, marginTop: startStyle.marginTop, marginBottom: startStyle.marginBottom });
              Object.assign(to, entering
                ? { height: '0px', marginTop: '0px', marginBottom: '0px' }
                : { height: endStyle.height, marginTop: endStyle.marginTop, marginBottom: endStyle.marginBottom });
            }
            return play(label, [from, to], DURATIONS.workspaceLabels);
          }),
          toolbarMotion,
          pageMotion,
        ];
        transition.promise = Promise.all(motions).then(() => {
          if (workspaceShell === transition) {
            workspaceShell = null;
            doc.body.classList.remove('workspace-shell-transitioning');
          }
        });
        return transition.promise;
      }
      return play(element, [{ opacity: 0.9 }, { opacity: 1 }], DURATIONS.page);
    }
    function refresh(element) {
      if (!element || element.closest('[hidden]')) return;
      // Feedback for explicit view/filter changes only, never each search key
      // or runtime/download update. Do not tween grid geometry or card heights.
      play(element, [{ opacity: 0.78 }, { opacity: 1 }], DURATIONS.refresh);
    }
    function openDialog(dialog) {
      if (!dialog) return;
      const wasClosing = closing.has(dialog);
      if (dialog.open && !wasClosing) return;
      const style = wasClosing ? win.getComputedStyle?.(dialog) : null;
      const from = style ? { opacity: style.opacity, transform: style.transform } : { opacity: 0, transform: 'translateY(8px) scale(0.985)' };
      closing.delete(dialog); // An old exit promise must not close a reopened dialog.
      dialog.classList.remove('is-closing');
      stop(dialog);
      if (!dialog.open) dialog.showModal();
      play(dialog, [from, { opacity: 1, transform: 'none' }], DURATIONS.open);
    }
    function closeDialog(dialog) {
      if (!dialog?.open) return Promise.resolve();
      if (closing.has(dialog)) return closing.get(dialog).promise;
      if (reduced() || typeof dialog.animate !== 'function') {
        stop(dialog);
        dialog.close();
        return Promise.resolve();
      }
      const style = win.getComputedStyle?.(dialog);
      const token = {};
      closing.set(dialog, token);
      dialog.classList.add('is-closing');
      token.promise = play(dialog, [
        { opacity: style?.opacity || '1', transform: style?.transform || 'none' },
        { opacity: 0, transform: 'translateY(4px) scale(0.99)' }
      ], DURATIONS.close).then(() => {
        if (closing.get(dialog) !== token) return;
        closing.delete(dialog);
        dialog.classList.remove('is-closing');
        // Keep top-layer protection and the hidden native view until exit ends.
        if (dialog.open) dialog.close();
      });
      return token.promise;
    }
    function stopTheme() {
      if (themeTimer !== null) win.clearTimeout(themeTimer);
      themeTimer = null;
      doc.documentElement.classList.remove('theme-transitioning');
    }
    function changeTheme(apply) {
      stopTheme();
      if (reduced()) { apply(); return; }
      doc.documentElement.classList.add('theme-transitioning');
      // Flush once per user selection so old/new paint values can interpolate.
      win.getComputedStyle?.(doc.documentElement).backgroundColor;
      apply(); // Dataset, radio state and persistence remain synchronous.
      themeTimer = win.setTimeout(stopTheme, DURATIONS.theme + 40);
    }
    function preferenceChanged() {
      if (!media.matches) return;
      cancelWorkspaceShell();
      for (const element of active.keys()) stop(element);
      stopTheme();
    }
    media?.addEventListener?.('change', preferenceChanged);
    function dispose() {
      disposed = true;
      media?.removeEventListener?.('change', preferenceChanged);
      stopTheme();
      closing.clear();
      cancelWorkspaceShell();
      for (const element of active.keys()) stop(element);
      lastPage = null;
    }
    return Object.freeze({ page, refresh, openDialog, closeDialog, changeTheme, dispose });
  }
  return Object.freeze({ EASING, DURATIONS, createMotion });
});
