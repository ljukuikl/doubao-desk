'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const assert = require('node:assert/strict');

const VERSION = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;
const ARTIFACT = /^DoubaoDesk-((?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*))-(Setup|Portable)\.exe(?:\.blockmap)?$/;

function compareVersions(left, right) {
  const a = VERSION.exec(left), b = VERSION.exec(right);
  assert.ok(a && b, '清理仅支持有效的三段式发布版本号。');
  for (let index = 1; index <= 3; index++) {
    if (BigInt(a[index]) !== BigInt(b[index])) return BigInt(a[index]) > BigInt(b[index]) ? 1 : -1;
  }
  return 0;
}

function pruneReleases(root = path.resolve(__dirname, '..')) {
  const directory = path.join(root, 'release');
  const version = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).version;
  assert.ok(typeof version === 'string' && VERSION.test(version), '当前发布版本号无效，不清理任何文件。');
  // Top-level, product-specific regular files only. Never recurse into data,
  // unpacked applications, directories or links, and never delete a newer build.
  const files = fs.readdirSync(directory, { withFileTypes: true })
    .filter(entry => entry.isFile() && ARTIFACT.test(entry.name))
    .map(entry => ({ name: entry.name, version: ARTIFACT.exec(entry.name)[1] }));
  assert.ok(files.every(file => compareVersions(file.version, version) <= 0), '发布目录存在更新版本；已停止清理，未删除任何文件。');

  // A completed verification report alone is not enough: bind it to both
  // current executables by exact name, byte size and SHA-256 before unlinking.
  const report = JSON.parse(fs.readFileSync(path.join(root, 'artifacts', 'release-verification.json'), 'utf8'));
  assert.equal(report.version, version, '请先验证当前版本，再清理旧版本。');
  const expected = ['Setup', 'Portable'].map(kind => `DoubaoDesk-${version}-${kind}.exe`);
  assert.ok(Array.isArray(report.executables), '发布验证报告缺少安装包校验。');
  assert.deepEqual(report.executables.map(file => file.name).sort(), [...expected].sort(), '发布验证报告必须包含当前安装版和便携版。');
  const sums = [];
  for (const name of expected) {
    const file = path.join(directory, name);
    const stat = fs.lstatSync(file);
    const record = report.executables.find(item => item.name === name);
    assert.ok(stat.isFile() && stat.size > 0, `当前安装包不存在或为空：${name}`);
    assert.equal(stat.size, record.bytes, `安装包大小已改变，请重新验证：${name}`);
    const hash = crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
    assert.equal(hash, record.sha256, `安装包校验不匹配，请重新验证：${name}`);
    sums.push(`${hash}  ${name}`);
  }
  assert.equal(fs.readFileSync(path.join(directory, 'SHA256SUMS.txt'), 'utf8').trim(), sums.join('\n'), '校验清单不是当前版本，不清理旧文件。');

  const oldFiles = files.filter(file => compareVersions(file.version, version) < 0);
  let freedBytes = 0;
  const removed = [];
  for (const { name } of oldFiles) {
    const file = path.join(directory, name);
    const stat = fs.lstatSync(file);
    assert.ok(stat.isFile(), `文件类型已改变，已停止清理：${name}`);
    fs.unlinkSync(file);
    removed.push(name);
    freedBytes += stat.size;
  }
  const remaining = fs.readdirSync(directory, { withFileTypes: true });
  assert.ok(!remaining.some(entry => entry.isFile() && ARTIFACT.test(entry.name) && compareVersions(ARTIFACT.exec(entry.name)[1], version) < 0), '仍有旧版发布文件未删除。');
  return { version, directory, removed, freedBytes, kept: files.filter(file => file.version === version).map(file => file.name).sort() };
}

if (require.main === module) {
  try { console.log(JSON.stringify(pruneReleases(), null, 2)); }
  catch (error) { console.error(`旧版本清理未完成：${error.message}`); process.exitCode = 1; }
}

module.exports = { pruneReleases, compareVersions };
