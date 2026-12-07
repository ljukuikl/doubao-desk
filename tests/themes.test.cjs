'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const T = require('../themes.js');
function fakeDocument() {
  const meta = new Map();
  return {
    documentElement: { dataset: {} },
    querySelector: selector => ({ setAttribute: (name, value) => meta.set(`${selector}:${name}`, value) }),
    meta
  };
}
test('theme helper applies only the passed document and updates native color metadata', () => {
  for (const theme of T.THEMES) {
    const document = fakeDocument();
    assert.equal(T.applyTheme(theme.id, document), theme.id);
    assert.equal(document.documentElement.dataset.theme, theme.id);
    assert.equal(document.meta.get('meta[name="color-scheme"]:content'), theme.scheme);
    assert.equal(document.meta.get('meta[name="theme-color"]:content'), theme.bg);
  }
  assert.equal(T.applyTheme('invalid', fakeDocument()), 'cream');
  assert.equal(T.applyTheme('graphite', null), 'graphite');
});
const source = fs.readFileSync(path.join(__dirname, '..', 'themes.js'), 'utf8');
test('early browser initialization restores preview preference without account storage access', () => {
  const document = fakeDocument();
  const reads = [];
  const context = { document, localStorage: { getItem(key) { reads.push(key); return 'violet'; } } };
  vm.runInNewContext(source, context);
  assert.equal(document.documentElement.dataset.theme, 'violet');
  assert.deepEqual(reads, [T.STORAGE_KEY]);
});
test('desktop initialization never reads demo localStorage even if its getter throws', () => {
  const document = fakeDocument();
  const context = { document, doubaoDesktop: {} };
  Object.defineProperty(context, 'localStorage', { get() { throw new Error('Desktop must not touch browser storage'); } });
  vm.runInNewContext(source, context);
  assert.equal(document.documentElement.dataset.theme, 'cream');
  assert.equal(context.DeskThemes.DEFAULT_THEME, 'cream');
});
test('unavailable browser storage safely falls back without disabling theme selection', () => {
  const document = fakeDocument();
  const context = { document, localStorage: { getItem() { throw new Error('storage blocked'); } } };
  vm.runInNewContext(source, context);
  assert.equal(document.documentElement.dataset.theme, 'cream');
  assert.equal(context.DeskThemes.applyTheme('sage', document), 'sage');
});
