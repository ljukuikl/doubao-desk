'use strict';
const { test, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { pruneReleases, compareVersions } = require('../build/prune-releases.cjs');
const roots = new Set();
afterEach(() => { for (const root of roots) { fs.rmSync(root, { recursive: true, force: true }); roots.delete(root); } });

function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'doubao-release-cleanup-'));
  roots.add(root);
  const release = path.join(root, 'release');
  const artifacts = path.join(root, 'artifacts');
  fs.mkdirSync(release); fs.mkdirSync(artifacts);
  fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify({ version: '0.2.2' }));
  const report = { version: '0.2.2', executables: ['Setup', 'Portable'].map(kind => {
    const name = `DoubaoDesk-0.2.2-${kind}.exe`;
    const data = Buffer.from(`MZ-test-current-${kind}`);
    fs.writeFileSync(path.join(release, name), data);
    return { name, bytes: data.length, sha256: crypto.createHash('sha256').update(data).digest('hex') };
  }) };
  const reportFile = path.join(artifacts, 'release-verification.json');
  fs.writeFileSync(reportFile, JSON.stringify(report));
  fs.writeFileSync(path.join(release, 'SHA256SUMS.txt'), report.executables.map(file => `${file.sha256}  ${file.name}`).join('\n') + '\n');
  const old = 'DoubaoDesk-0.2.1-Setup.exe';
  fs.writeFileSync(path.join(release, old), 'old-package');
  return { root, release, report, reportFile, old };
}

test('release cleanup deletes only older product packages and blockmaps, keeping current binaries and unrelated files byte-for-byte', () => {
  const f = fixture();
  const oldNames = [f.old, 'DoubaoDesk-0.2.0-Portable.exe', 'DoubaoDesk-0.2.1-Setup.exe.blockmap'];
  for (const name of oldNames) fs.writeFileSync(path.join(f.release, name), 'old-package');
  for (const name of ['DoubaoDesk-0.2.2-Setup.exe.blockmap', 'builder-debug.yml', 'notes.txt', 'OtherApp-0.1.0-Setup.exe', 'DoubaoDesk-0.2.1-Setup.exe.bak']) fs.writeFileSync(path.join(f.release, name), `keep-${name}`);
  fs.mkdirSync(path.join(f.release, 'win-unpacked'));
  fs.writeFileSync(path.join(f.release, 'win-unpacked', f.old), 'nested-do-not-touch');
  const kept = fs.readdirSync(f.release).filter(name => !oldNames.includes(name) && fs.statSync(path.join(f.release, name)).isFile());
  const before = new Map(kept.map(name => [name, fs.readFileSync(path.join(f.release, name))]));
  const result = pruneReleases(f.root);
  assert.deepEqual(result.removed.sort(), oldNames.sort());
  assert.equal(result.freedBytes, oldNames.length * Buffer.byteLength('old-package'));
  for (const name of oldNames) assert.equal(fs.existsSync(path.join(f.release, name)), false);
  for (const [name, bytes] of before) assert.deepEqual(fs.readFileSync(path.join(f.release, name)), bytes);
  assert.equal(fs.readFileSync(path.join(f.release, 'win-unpacked', f.old), 'utf8'), 'nested-do-not-touch');
  assert.deepEqual(pruneReleases(f.root).removed, []);
});

test('version comparison is numeric rather than lexical and rejects malformed input', () => {
  assert.equal(compareVersions('0.10.0', '0.2.2'), 1);
  assert.equal(compareVersions('1.0.0', '0.99.999'), 1);
  assert.equal(compareVersions('0.2.1', '0.2.2'), -1);
  assert.equal(compareVersions('0.2.2', '0.2.2'), 0);
  assert.throws(() => compareVersions('../0.2.2', '0.2.2'));
});

test('a newer version in the release folder aborts before deleting any old files', () => {
  const f = fixture();
  const newer = path.join(f.release, 'DoubaoDesk-0.10.0-Portable.exe');
  fs.writeFileSync(newer, 'newer');
  assert.throws(() => pruneReleases(f.root), /更新版本/);
  assert.ok(fs.existsSync(path.join(f.release, f.old)));
  assert.equal(fs.readFileSync(newer, 'utf8'), 'newer');
});

for (const failure of ['missing-new-package', 'empty-new-package', 'tampered-new-package', 'missing-report', 'stale-report', 'bad-checksum-list']) {
  test(`cleanup preserves every old release when verification fails: ${failure}`, () => {
    const f = fixture();
    const current = path.join(f.release, 'DoubaoDesk-0.2.2-Portable.exe');
    if (failure === 'missing-new-package') fs.unlinkSync(current);
    if (failure === 'empty-new-package') fs.writeFileSync(current, '');
    if (failure === 'tampered-new-package') { const data = fs.readFileSync(current); data[0] ^= 1; fs.writeFileSync(current, data); }
    if (failure === 'missing-report') fs.unlinkSync(f.reportFile);
    if (failure === 'stale-report') fs.writeFileSync(f.reportFile, JSON.stringify({ ...f.report, version: '0.2.1' }));
    if (failure === 'bad-checksum-list') fs.writeFileSync(path.join(f.release, 'SHA256SUMS.txt'), 'outdated');
    assert.throws(() => pruneReleases(f.root));
    assert.equal(fs.readFileSync(path.join(f.release, f.old), 'utf8'), 'old-package');
  });
}

test('dist cleanup runs only after packaging, executable smoke tests and release verification succeed', () => {
  const { scripts } = require('../package.json');
  assert.equal(scripts.postdist, 'npm run test:package && npm run release:finalize');
  assert.equal(scripts['release:finalize'], 'node tests/verify-release.cjs && node build/prune-releases.cjs');
  assert.ok(!scripts.dist.includes('prune-releases'));
});
