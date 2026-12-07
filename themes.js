(function (root, factory) {
  'use strict';
  const themes = factory();
  if (typeof module === 'object' && module.exports) module.exports = themes;
  else {
    root.DeskThemes = themes;
    // Desktop preferences belong to the main process, never demo localStorage.
    let initial = themes.DEFAULT_THEME;
    if (!root.doubaoDesktop) {
      try { initial = root.localStorage.getItem(themes.STORAGE_KEY); } catch {}
    }
    themes.applyTheme(initial, root.document);
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';
  const DEFAULT_THEME = 'cream';
  const STORAGE_KEY = ['doubao', 'desk', 'theme', 'v1'].join('-');
  const THEMES = Object.freeze([
    { id: 'cream', name: '奶白极简', description: '温润奶白 · 经典浅色', scheme: 'light', bg: '#faf9f6' },
    { id: 'graphite', name: '石墨深色', description: '沉静石墨 · 深色外观', scheme: 'dark', bg: '#171b22' },
    { id: 'blue', name: '雾蓝清透', description: '清浅雾蓝 · 清爽专注', scheme: 'light', bg: '#f1f6fc' },
    { id: 'sage', name: '青竹柔绿', description: '柔和青绿 · 自然舒展', scheme: 'light', bg: '#f2f7f2' },
    { id: 'violet', name: '暮紫柔和', description: '淡雅暮紫 · 灵感时刻', scheme: 'light', bg: '#f7f3fc' }
  ].map(Object.freeze));
  const isThemeId = value => typeof value === 'string' && THEMES.some(theme => theme.id === value);
  const normalizeTheme = value => isThemeId(value) ? value : DEFAULT_THEME;
  const getTheme = value => THEMES.find(theme => theme.id === normalizeTheme(value));
  function applyTheme(value, document = globalThis.document) {
    const theme = getTheme(value);
    if (document?.documentElement) {
      document.documentElement.dataset.theme = theme.id;
      document.querySelector('meta[name="color-scheme"]')?.setAttribute('content', theme.scheme);
      document.querySelector('meta[name="theme-color"]')?.setAttribute('content', theme.bg);
    }
    return theme.id;
  }
  return Object.freeze({ THEMES, DEFAULT_THEME, STORAGE_KEY, isThemeId, normalizeTheme, getTheme, applyTheme });
});
