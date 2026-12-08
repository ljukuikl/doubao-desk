(function (root, factory) {
  'use strict';
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.DeskMotion = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';
  const EASING = 'cubic-bezier(0.2, 0.8, 0.2, 1)';
  const DURATIONS = Object.freeze({ page: 180, refresh: 140, open: 180, close: 120, theme: 220 });

  function createMotion(win, doc = win.document) {
    const media = win.matchMedia?.('(prefers-reduced-motion: reduce)');
    const active = new Map();
    const closing = new Map();
    let lastPage = null;
    let themeTimer = null;
    let disposed = false;
    const reduced = () => disposed || media?.matches === true;

    function stop(element) {
      const animation = active.get(element);
      if (!animation) return;
      active.delete(element);
      animation.cancel();
    }
    function stopTree(element) {
      for (const target of active.keys()) if (target === element || element?.contains(target)) stop(target);
    }
    function play(element, frames, duration) {
      stop(element);
      if (!element || reduced() || typeof element.animate !== 'function') return Promise.resolve();
      const animation = element.animate(frames, { duration, easing: EASING, fill: 'both' });
      active.set(element, animation);
      return animation.finished.catch(() => {}).then(() => {
        if (active.get(element) !== animation) return;
        active.delete(element);
        animation.cancel(); // Do not retain compositor layers or final inline styles.
      });
    }
    function page(element) {
      if (!element || element === lastPage) return;
      const previous = lastPage;
      stopTree(previous);
      lastPage = element;
      if (!previous || element.hidden || reduced()) return;
      // Native WebContentsView is not a DOM layer. Never animate its canvas or
      // any ancestor: their final bounds must be available to IPC immediately.
      if (doc.body.classList.contains('desktop-mode') && element.id === 'page-workspace') {
        play(element.querySelector('.web-toolbar'), [{ opacity: 0.82 }, { opacity: 1 }], DURATIONS.page);
      } else {
        play(element, [{ opacity: 0.72, transform: 'translateY(4px)' }, { opacity: 1, transform: 'none' }], DURATIONS.page);
      }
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
      for (const element of active.keys()) stop(element);
      stopTheme();
    }
    media?.addEventListener?.('change', preferenceChanged);
    function dispose() {
      disposed = true;
      media?.removeEventListener?.('change', preferenceChanged);
      stopTheme();
      closing.clear();
      for (const element of active.keys()) stop(element);
      lastPage = null;
    }
    return Object.freeze({ page, refresh, openDialog, closeDialog, changeTheme, dispose });
  }
  return Object.freeze({ EASING, DURATIONS, createMotion });
});
