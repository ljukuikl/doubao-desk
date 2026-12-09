(function (root, factory) {
  'use strict';
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.DeskMotion = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';
  const EASING = 'cubic-bezier(0.4, 0, 0.2, 1)';
  const DURATIONS = Object.freeze({ page: 160, refresh: 140, open: 180, close: 120, theme: 220, workspaceShell: 320, workspaceLabels: 240, workspacePage: 280 });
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
      const breadcrumbs = workspaceTransition ? doc.querySelector('.breadcrumbs') : null;
      const brandMark = workspaceTransition ? doc.querySelector('.brand-mark') : null;
      const animateShell = !!(sidebar && win.innerWidth > 680 && !reduced());
      const labels = animateShell ? [...doc.querySelectorAll(WORKSPACE_LABELS)] : [];
      const interrupted = !!workspaceShell;
      const startLabelOpacities = labels.map(label => interrupted
        ? win.getComputedStyle(label).opacity
        : desktopWorkspace ? '1' : '0');
      const startBrandTransform = animateShell
        ? interrupted
          ? win.getComputedStyle(brandMark).transform
          : previous.id === 'page-workspace' ? 'scale(0.82)' : win.innerWidth <= 940 ? 'scale(0.9)' : 'none'
        : null;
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
          ? play(element.querySelector('.web-toolbar'), [{ opacity: 0.42 }, { opacity: 1 }], DURATIONS.workspacePage)
          : Promise.resolve();
        const breadcrumbMotion = play(breadcrumbs, [{ opacity: 0.42 }, { opacity: 1 }], DURATIONS.workspacePage);
        if (!animateShell) return Promise.all([toolbarMotion, breadcrumbMotion]);

        // Keep the target frame derived from the layout breakpoint instead of
        // forcing a synchronous style/layout read after page visibility changes.
        const endBrandTransform = desktopWorkspace
          ? 'scale(0.82)'
          : win.innerWidth <= 940 ? 'scale(0.9)' : 'none';
        const toolbar = element.querySelector('.web-toolbar');
        const transition = { elements: [brandMark, breadcrumbs, ...labels, toolbar], promise: null };
        workspaceShell = transition;
        const entering = desktopWorkspace;
        const motions = [
          play(brandMark, [{ transform: startBrandTransform }, { transform: endBrandTransform }], DURATIONS.workspaceShell),
          ...labels.map((label, index) => {
            const from = { opacity: startLabelOpacities[index] };
            const to = { opacity: entering ? 0 : 1 };
            return play(label, [from, to], DURATIONS.workspaceLabels);
          }),
          breadcrumbMotion,
          toolbarMotion,
        ];
        transition.promise = Promise.all(motions).then(() => {
          if (workspaceShell === transition) {
            workspaceShell = null;
            doc.body.classList.remove('workspace-shell-transitioning');
          }
        });
        return transition.promise;
      }
      // Full page fades composite large account grids/settings surfaces and can
      // produce dropped frames on slower integrated GPUs. Keep Electron page
      // navigation synchronous; the lightweight browser preview keeps its fade.
      if (desktopMode) return Promise.resolve();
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
