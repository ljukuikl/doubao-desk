'use strict';
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const assert = require('node:assert/strict');
const asar = require('@electron/asar');
const root = path.resolve(__dirname, '..');
const archive = path.join(root, 'release', 'win-unpacked', 'resources', 'app.asar');
const names = ['index.html', 'styles.css', 'themes.css', 'themes.js', 'motion.css', 'motion.js', 'app.js', 'model.js', 'desktop/main.cjs', 'desktop/core.cjs', 'desktop/preload.cjs'];
for (const name of names) assert.ok(asar.extractFile(archive, name).equals(fs.readFileSync(path.join(root, name))), `Packaged source differs: ${name}`);
assert.ok(!asar.listPackage(archive).some(name => /[\\/]node_modules[\\/]/.test(name)), 'Development node_modules must not be packaged.');
const desktop = JSON.parse(fs.readFileSync(path.join(root, 'artifacts', 'desktop-checks.json'), 'utf8'));
const packaged = JSON.parse(fs.readFileSync(path.join(root, 'artifacts', 'packaged-checks.json'), 'utf8'));
const browser = JSON.parse(fs.readFileSync(path.join(root, 'artifacts', 'browser-checks.json'), 'utf8'));
assert.equal(desktop.result, 'passed');
assert.equal(packaged.result, 'passed');
assert.equal(browser.result, 'passed');
for (const check of packaged.checks) {
  assert.deepEqual(check.themes, require('../themes.js').THEMES.map(theme => theme.id));
  assert.equal(check.themeDiskPersistence, true);
  assert.equal(check.themeReload, true);
  assert.equal(check.downloadsPathPreserved, true);
}
const version = require('../package.json').version;
assert.equal(JSON.parse(asar.extractFile(archive, 'package.json').toString()).version, version);
const executables = ['Setup', 'Portable'].map(kind => {
  const name = `DoubaoDesk-${version}-${kind}.exe`;
  const file = path.join(root, 'release', name);
  return { name, bytes: fs.statSync(file).size, sha256: crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex') };
});
fs.writeFileSync(path.join(root, 'release', 'SHA256SUMS.txt'), executables.map(file => `${file.sha256}  ${file.name}`).join('\n') + '\n');
const result = { version, verifiedAt: new Date().toISOString(), packagedSourcesMatch: names, packagedNodeModules: 0, browserChecks: browser.checks, desktopChecks: desktop.checks, packagedChecks: packaged.checks, live: desktop.live, executables };
fs.writeFileSync(path.join(root, 'artifacts', 'release-verification.json'), JSON.stringify(result, null, 2));
console.log(JSON.stringify(result, null, 2));
