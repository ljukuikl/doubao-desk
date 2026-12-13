(function (root, factory) {
  'use strict';
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.DeskMotion = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';
  const EASING = 'cubic-bezier(0.4, 0, 0.2, 1)';
  // Keep label fills until the shell finishes; clearing a short fade early can
  // flash text back while the containing sidebar is still moving.
  const DURATIONS = Object.freeze({ page: 160, refresh: 140, open: 180, close: 120, theme: 220, rail: 180, workspaceShell: 240, workspaceLabels: 100, workspacePage: 280 });
  const WORKSPACE_SHELL_PROPERTIES = Object.freeze(['width', 'flexBasis', 'paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft']);
  const WORKSPACE_NAV_PROPERTIES = Object.freeze(['marginTop', 'gap']);
  const WORKSPACE_NAV_ITEM_PROPERTIES = Object.freeze(['paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft', 'minHeight']);
  const WORKSPACE_SEPARATOR_PROPERTIES = Object.freeze(['marginTop', 'marginRight', 'marginBottom', 'marginLeft']);
  const WORKSPACE_BRAND_PROPERTIES = Object.freeze(['gap', 'height']);
  const WORKSPACE_FOOTER_PROPERTIES = Object.freeze(['height', 'paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft', 'gridTemplateColumns']);
  const WORKSPACE_FOOTER_BUTTON_PROPERTIES = Object.freeze(['fontSize', 'lineHeight']);
  const WORKSPACE_LABELS = '.brand > span:last-child, .workspace-label, .local-note, .sidebar-footer > span, .main-nav .nav-item > span';

  function createMotion(win, doc = win.document) {
    const media = win.matchMedia?.('(prefers-reduced-motion: reduce)');
    const active = new Map();
    const closing = new Map();
    let lastPage = null;
    let themeTimer = null;
    let workspaceShell = null;
    let workspaceRail = null;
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
      win.clearTimeout(transition.timer);
      doc.body.classList.remove('workspace-shell-transitioning');
      for (const element of transition.elements) stop(element);
    }
    function cancelWorkspaceRail() {
      const transition = workspaceRail;
      if (!transition) return;
      workspaceRail = null;
      win.clearTimeout(transition.timer);
      doc.body.classList.remove('workspace-rail-transitioning');
      stop(transition.element);
    }
    function play(element, frames, duration, holdUntilGroupEnds = false) {
      stop(element);
      if (!element || reduced() || typeof element.animate !== 'function') return Promise.resolve();
      const animation = element.animate(frames, { duration, easing: EASING, fill: 'both' });
      const state = { animation, timer: null };
      active.set(element, state);
      state.timer = holdUntilGroupEnds ? null : win.setTimeout(() => {
        if (active.get(element) !== state) return;
        active.delete(element);
        win.clearTimeout(state.timer);
        animation.cancel();
      }, duration + 120);
      return animation.finished.catch(() => {}).then(() => {
        if (active.get(element) !== state) return;
        win.clearTimeout(state.timer);
        // Grouped shell effects keep their final keyframe until the state class
        // is removed. This avoids opacity/spacing snapping back if one member
        // finishes a frame before the rest of the shell group.
        if (holdUntilGroupEnds) return;
        active.delete(element);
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
      const navItems = workspaceTransition ? [...doc.querySelectorAll('.main-nav .nav-item')] : [];
      const navSeparator = workspaceTransition ? doc.querySelector('.main-nav .nav-separator') : null;
      const brand = workspaceTransition ? doc.querySelector('.brand') : null;
      const sidebarFooter = workspaceTransition ? doc.querySelector('.sidebar-footer') : null;
      const footerButton = workspaceTransition ? doc.querySelector('.sidebar-footer .text-button') : null;
      const workspaceLabel = workspaceTransition ? doc.querySelector('.workspace-label') : null;
      const localNote = workspaceTransition ? doc.querySelector('.local-note') : null;
      const breadcrumbs = workspaceTransition ? doc.querySelector('.breadcrumbs') : null;
      const brandMark = workspaceTransition ? doc.querySelector('.brand-mark') : null;
      const animateShell = !!(sidebar && win.innerWidth > 680 && !reduced());
      const labels = animateShell ? [...doc.querySelectorAll(WORKSPACE_LABELS)] : [];
      const startStyle = animateShell ? win.getComputedStyle(sidebar) : null;
      const startFrame = animateShell
        ? Object.fromEntries(WORKSPACE_SHELL_PROPERTIES.map(property => [property, startStyle[property]]))
        : null;
      const startLabelStyles = animateShell ? labels.map(label => {
        const style = win.getComputedStyle(label);
        return Object.fromEntries(['opacity', 'display', 'clipPath', 'height', 'paddingTop', 'paddingBottom', 'marginTop', 'marginBottom']
          .map(property => [property, style[property]]));
      }) : [];
      const startNavStyle = animateShell ? win.getComputedStyle(mainNav) : null;
      const startNavFrame = animateShell
        ? Object.fromEntries(WORKSPACE_NAV_PROPERTIES.map(property => [property, startNavStyle[property]]))
        : null;
      const startNavItemFrames = animateShell ? navItems.map(item => {
        const style = win.getComputedStyle(item);
        return Object.fromEntries(WORKSPACE_NAV_ITEM_PROPERTIES.map(property => [property, style[property]]));
      }) : [];
      const startSeparatorStyle = animateShell ? win.getComputedStyle(navSeparator) : null;
      const startSeparatorFrame = animateShell
        ? Object.fromEntries(WORKSPACE_SEPARATOR_PROPERTIES.map(property => [property, startSeparatorStyle[property]]))
        : null;
      const startBrandStyle = animateShell ? win.getComputedStyle(brand) : null;
      const startBrandFrame = animateShell
        ? Object.fromEntries(WORKSPACE_BRAND_PROPERTIES.map(property => [property, startBrandStyle[property]]))
        : null;
      const startFooterStyle = animateShell ? win.getComputedStyle(sidebarFooter) : null;
      const startFooterFrame = animateShell
        ? Object.fromEntries(WORKSPACE_FOOTER_PROPERTIES.map(property => [property, startFooterStyle[property]]))
        : null;
      const startFooterButtonStyle = animateShell ? win.getComputedStyle(footerButton) : null;
      const startFooterButtonFrame = animateShell
        ? Object.fromEntries(WORKSPACE_FOOTER_BUTTON_PROPERTIES.map(property => [property, startFooterButtonStyle[property]]))
        : null;
      const startBrandTransform = animateShell ? win.getComputedStyle(brandMark).transform : null;
      cancelWorkspaceShell();
      update?.();
      lastPage = element;
      if (!previous || element.hidden || reduced()) {
        if (animateShell) doc.body.classList.remove('workspace-shell-transitioning');
        return Promise.resolve();
      }
      // Coordinate shell motion through renderer elements, then apply the final
      // measured canvas bounds to the native WebContentsView after it settles.
      if (workspaceTransition) {
        const toolbar = desktopWorkspace ? element.querySelector('.web-toolbar') : null;
        if (!animateShell) return Promise.all([
          play(toolbar, [{ opacity: 0.42 }, { opacity: 1 }], DURATIONS.workspacePage),
          play(breadcrumbs, [{ opacity: 0.42 }, { opacity: 1 }], DURATIONS.workspacePage),
        ]);

        // Animate shell geometry only while the native view is hidden. The app
        // restores that view after layoutMotion settles at the final canvas box.
        const endStyle = win.getComputedStyle(sidebar);
        const endFrame = Object.fromEntries(WORKSPACE_SHELL_PROPERTIES.map(property => [property, endStyle[property]]));
        const endNavStyle = win.getComputedStyle(mainNav);
        const endNavFrame = Object.fromEntries(WORKSPACE_NAV_PROPERTIES.map(property => [property, endNavStyle[property]]));
        const endNavItemFrames = navItems.map(item => {
          const style = win.getComputedStyle(item);
          return Object.fromEntries(WORKSPACE_NAV_ITEM_PROPERTIES.map(property => [property, style[property]]));
        });
        const endSeparatorStyle = win.getComputedStyle(navSeparator);
        const endSeparatorFrame = Object.fromEntries(WORKSPACE_SEPARATOR_PROPERTIES.map(property => [property, endSeparatorStyle[property]]));
        const endBrandStyle = win.getComputedStyle(brand);
        const endBrandFrame = Object.fromEntries(WORKSPACE_BRAND_PROPERTIES.map(property => [property, endBrandStyle[property]]));
        const endFooterStyle = win.getComputedStyle(sidebarFooter);
        const endFooterFrame = Object.fromEntries(WORKSPACE_FOOTER_PROPERTIES.map(property => [property, endFooterStyle[property]]));
        const endFooterButtonStyle = win.getComputedStyle(footerButton);
        const endFooterButtonFrame = Object.fromEntries(WORKSPACE_FOOTER_BUTTON_PROPERTIES.map(property => [property, endFooterButtonStyle[property]]));
        // Copy every target before starting any effect: starting the sidebar
        // animation first would make subsequent reads measure its old width.
        const endLabelStyles = labels.map(label => {
          const style = win.getComputedStyle(label);
          return Object.fromEntries(['height', 'paddingTop', 'paddingBottom', 'marginTop', 'marginBottom']
            .map(property => [property, style[property]]));
        });
        const endBrandTransform = desktopWorkspace
          ? 'scale(0.82)'
          : win.innerWidth <= 940 ? 'scale(0.9)' : 'none';
        // Measure the true final layout with hidden labels actually removed.
        // Only then expose their fade layers. Otherwise their intrinsic line
        // height can leave a few extra pixels which disappear at cleanup.
        doc.body.classList.add('workspace-shell-transitioning');
        const transition = { elements: [sidebar, mainNav, ...navItems, navSeparator, brand, sidebarFooter, footerButton, brandMark, breadcrumbs, ...labels, toolbar], promise: null, timer: null };
        workspaceShell = transition;
        transition.timer = win.setTimeout(() => {
          if (workspaceShell === transition) cancelWorkspaceShell();
        }, Math.max(DURATIONS.workspaceShell, DURATIONS.workspaceLabels, DURATIONS.workspacePage) + 120);
        const entering = desktopWorkspace;
        const startWidth = Number.parseFloat(startFrame.width);
        const endWidth = Number.parseFloat(endFrame.width);
        const widthDelta = Number.isFinite(startWidth) && Number.isFinite(endWidth) ? Math.abs(endWidth - startWidth) : 0;
        const slotHideOffset = widthDelta > 0
          ? Math.min(0.24, Math.max(0.16, (startWidth - 160) / widthDelta))
          : 0.22;
        const expandRevealOffset = widthDelta > 0
          ? Math.min(0.72, Math.max(0, (154 - startWidth) / widthDelta))
          : 0;
        const layoutMotions = [
          play(sidebar, [startFrame, endFrame], DURATIONS.workspaceShell, true),
          play(mainNav, [startNavFrame, endNavFrame], DURATIONS.workspaceShell, true),
          ...navItems.map((item, index) => play(item, [startNavItemFrames[index], endNavItemFrames[index]], DURATIONS.workspaceShell, true)),
          play(navSeparator, [startSeparatorFrame, endSeparatorFrame], DURATIONS.workspaceShell, true),
          play(brand, [startBrandFrame, endBrandFrame], DURATIONS.workspaceShell, true),
          play(sidebarFooter, [startFooterFrame, endFooterFrame], DURATIONS.workspaceShell, true),
          play(footerButton, [startFooterButtonFrame, endFooterButtonFrame], DURATIONS.workspaceShell, true),
        ];
        const decorationMotions = [
          play(brandMark, [{ transform: startBrandTransform }, { transform: endBrandTransform }], DURATIONS.workspaceShell, true),
          ...labels.map((label, index) => {
            const startLabelStyle = startLabelStyles[index];
            const endLabelStyle = endLabelStyles[index];
            const hiddenAtStart = startLabelStyle.display === 'none' || startLabelStyle.clipPath === 'inset(50%)';
            const startOpacity = hiddenAtStart ? 0 : startLabelStyle.opacity;
            const startOpacityNum = Number(startOpacity) || 0;
            const from = { opacity: startOpacity };
            const to = { opacity: entering ? 0 : 1 };
            const hasLayoutSlot = label === workspaceLabel || label === localNote;
            if (hasLayoutSlot) {
              // Keep intrinsic label width independent of the sidebar width.
              // The shell clips the text; only the vertical slot is animated.
              Object.assign(from, hiddenAtStart
                ? { height: '0px', marginTop: '0px', marginBottom: '0px', paddingTop: '0px', paddingBottom: '0px' }
                : { height: startLabelStyle.height, marginTop: startLabelStyle.marginTop, marginBottom: startLabelStyle.marginBottom, paddingTop: startLabelStyle.paddingTop, paddingBottom: startLabelStyle.paddingBottom });
              Object.assign(to, entering
                ? { height: '0px', marginTop: '0px', marginBottom: '0px', paddingTop: '0px', paddingBottom: '0px' }
                : { height: endLabelStyle.height, marginTop: endLabelStyle.marginTop, marginBottom: endLabelStyle.marginBottom, paddingTop: endLabelStyle.paddingTop, paddingBottom: endLabelStyle.paddingBottom });
            }
            let frames = [from, to];
            let duration = hasLayoutSlot ? DURATIONS.workspaceShell : DURATIONS.workspaceLabels;
            if (entering) {
              if (hasLayoutSlot && startOpacityNum > 0.05) frames = [from, { opacity: 0, offset: slotHideOffset }, to];
            } else if (startOpacityNum < 0.05 && expandRevealOffset > 0.05) {
              // Hold labels invisible until the sidebar opens enough room so
              // text never clips mid-character or collides with the footer button.
              duration = DURATIONS.workspaceShell;
              frames = [from, { opacity: from.opacity, offset: expandRevealOffset }, to];
            }
            const animation = play(label, frames, duration, true);
            if (hasLayoutSlot) layoutMotions.push(animation);
            return animation;
          }),
          play(breadcrumbs, [{ opacity: 0.42 }, { opacity: 1 }], DURATIONS.workspacePage, true),
          ...(desktopWorkspace
            ? [play(toolbar, [{ opacity: 0.42 }, { opacity: 1 }], DURATIONS.workspacePage, true)]
            : []),
        ];
        transition.layoutPromise = Promise.all(layoutMotions);
        transition.promise = Promise.all([...layoutMotions, ...decorationMotions]).then(() => {
          if (workspaceShell === transition) cancelWorkspaceShell();
        });
        transition.promise.layoutSettled = transition.layoutPromise;
        return transition.promise;
      }
      // Full page fades composite large account grids/settings surfaces and can
      // produce dropped frames on slower integrated GPUs. Keep Electron page
      // navigation synchronous; the lightweight browser preview keeps its fade.
      if (desktopMode) return Promise.resolve();
      return play(element, [{ opacity: 0.9 }, { opacity: 1 }], DURATIONS.page);
    }
    function rail(element, open, update) {
      const interrupted = !!workspaceRail;
      const readRail = (collapsed, live) => {
        if (collapsed && !live) return { width: '0px', paddingLeft: '0px', paddingRight: '0px', opacity: 0 };
        const style = win.getComputedStyle?.(element);
        const rectWidth = typeof element?.getBoundingClientRect === 'function' ? element.getBoundingClientRect().width : NaN;
        const width = Number.isFinite(rectWidth) ? `${rectWidth}px` : (style?.width && style.width !== 'auto' ? style.width : '0px');
        const opacity = live && Number.isFinite(parseFloat(style?.opacity)) ? parseFloat(style.opacity) : 1;
        return {
          width,
          paddingLeft: style?.paddingLeft && style.paddingLeft !== 'auto' ? style.paddingLeft : '0px',
          paddingRight: style?.paddingRight && style.paddingRight !== 'auto' ? style.paddingRight : '0px',
          opacity,
        };
      };
      const canAnimate = !!(element && typeof element.animate === 'function' && !reduced());
      const startFrame = canAnimate ? readRail(open, interrupted) : null;
      cancelWorkspaceRail();
      update?.();
      if (!canAnimate) return Promise.resolve();
      const endFrame = readRail(!open, false);
      doc.body.classList.add('workspace-rail-transitioning');
      const transition = { element, timer: null, promise: null };
      workspaceRail = transition;
      const finishRail = () => {
        if (workspaceRail !== transition) return;
        workspaceRail = null;
        win.clearTimeout(transition.timer);
        doc.body.classList.remove('workspace-rail-transitioning');
        stop(element);
      };
      transition.timer = win.setTimeout(finishRail, DURATIONS.rail + 120);
      transition.promise = play(element, [startFrame, endFrame], DURATIONS.rail, true).then(finishRail);
      return transition.promise;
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
      cancelWorkspaceRail();
      for (const element of active.keys()) stop(element);
      stopTheme();
    }
    media?.addEventListener?.('change', preferenceChanged);
    // Fixed pixel keyframes must not survive a responsive breakpoint change.
    // Cancellation releases layoutSettled at the new CSS geometry.
    const handleResize = () => { cancelWorkspaceShell(); cancelWorkspaceRail(); };
    win.addEventListener?.('resize', handleResize);
    function dispose() {
      disposed = true;
      media?.removeEventListener?.('change', preferenceChanged);
      win.removeEventListener?.('resize', handleResize);
      stopTheme();
      closing.clear();
      cancelWorkspaceShell();
      cancelWorkspaceRail();
      for (const element of active.keys()) stop(element);
      lastPage = null;
    }
    return Object.freeze({ page, rail, refresh, openDialog, closeDialog, changeTheme, dispose });
  }
  return Object.freeze({ EASING, DURATIONS, createMotion });
});
