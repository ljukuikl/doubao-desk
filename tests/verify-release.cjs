'use strict';
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const asar = require('@electron/asar');
const { sourceDigest, releaseArtifacts, fingerprint, validateReports } = require('../build/release-reports.cjs');
const root = path.resolve(__dirname, '..');
const archive = path.join(root, 'release', 'win-unpacked', 'resources', 'app.asar');
const names = ['index.html', 'styles.css', 'themes.css', 'redesign.css', 'themes.js', 'motion.css', 'motion.js', 'app.js', 'model.js', 'desktop/main.cjs', 'desktop/core.cjs', 'desktop/preload.cjs', 'desktop/lifecycle.cjs'];
const version = require('../package.json').version;
const sourceHash = sourceDigest(root);
const artifacts = releaseArtifacts(root, version);
const expected = { version, sourceDigest: sourceHash, electron: require('electron/package.json').version, artifacts };
const { extractFile, listPackage } = asar;
const packedFiles = new Set(listPackage(path.join(root, 'release', 'win-unpacked', 'resources', 'app.asar')).map(name => name.replace(/^[\\/]+/, '').replaceAll('\\', '/')));
for (const name of names) {
  assert.ok(packedFiles.has(name), `Packaged file missing: ${name}`);
  assert.ok(extractFile(archive, name).equals(fs.readFileSync(path.join(root, name))), `Packaged source differs: ${name}`);
}
assert.ok(!listPackage(archive).some(name => /[\\/]node_modules[\\/]/.test(name)), 'Development node_modules must not be packaged.');
const desktop = JSON.parse(fs.readFileSync(path.join(root, 'artifacts', 'desktop-checks.json'), 'utf8'));
const packaged = JSON.parse(fs.readFileSync(path.join(root, 'artifacts', 'packaged-checks.json'), 'utf8'));
const browser = JSON.parse(fs.readFileSync(path.join(root, 'artifacts', 'browser-checks.json'), 'utf8'));
validateReports({ desktop, packaged, browser }, expected);
assert.equal(JSON.parse(extractFile(archive, 'package.json').toString()).version, version);
const executables = ['Setup', 'Portable'].map(kind => {
  const name = `DoubaoDesk-${version}-${kind}.exe`;
  const file = path.join(root, 'release', name);
  return { name, ...fingerprint(file) };
});
const manifest = executables.map(file => `${file.sha256}  ${file.name}`).join('\n') + '\n';
const report = { schema: 1, version, sourceDigest: sourceHash, verifiedAt: new Date().toISOString(), artifacts, packagedSourcesMatch: names, packagedNodeModules: 0, browserChecks: browser.checks, desktopChecks: desktop.checks, packagedChecks: packaged.checks, live: desktop.live, executables };
fs.writeFileSync(path.join(root, 'release', 'SHA256SUMS.txt'), manifest);
fs.writeFileSync(path.join(root, 'artifacts', 'release-verification.json'), JSON.stringify(report, null, 2));
const result = { ...report, executables };
console.log(JSON.stringify(result, null, 2));
