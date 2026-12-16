'use strict';
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const assert = require('node:assert/strict');

const SCHEMA = 1;
const MINIMUM_CHECKS = Object.freeze({ browser: 31, seed: 20, restore: 6, layout: 12, live: 1 });
const THEMES = ['cream', 'graphite', 'blue', 'sage', 'violet'];
const ROOT_INPUTS = ['package.json', 'package-lock.json', 'index.html', 'app.js', 'model.js', 'themes.js', 'themes.css', 'styles.css', 'redesign.css', 'motion.js', 'motion.css', 'preview.mjs'];

function sourceDigest(root) {
  const files = [...ROOT_INPUTS];
  function walk(relative) {
    for (const entry of fs.readdirSync(path.join(root, relative), { withFileTypes: true })) {
      const name = `${relative}/${entry.name}`;
      if (entry.isDirectory()) walk(name);
      else if (entry.isFile()) files.push(name);
      else throw new Error(`发布输入不允许符号链接或特殊文件：${name}`);
    }
  }
  for (const directory of ['desktop', 'build', 'tests']) walk(directory);
  const hash = crypto.createHash('sha256');
  for (const name of files.sort()) {
    const data = fs.readFileSync(path.join(root, name));
    hash.update(`${name}\0${data.length}\0`); hash.update(data);
  }
  return hash.digest('hex');
}

function startReport(root, suite) {
  assert.ok(['browser', 'desktop', 'package'].includes(suite), '测试报告类型无效。');
  return { schema: SCHEMA, suite, version: JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).version, sourceDigest: sourceDigest(root), startedAt: new Date().toISOString() };
}
function finishReport(root, evidence) {
  assert.equal(sourceDigest(root), evidence.sourceDigest, '测试期间源码或测试脚本发生变化，请重新运行。');
  assert.equal(JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).version, evidence.version, '测试期间版本发生变化，请重新运行。');
  return { ...evidence, completedAt: new Date().toISOString() };
}
function fingerprint(file) {
  const stat = fs.lstatSync(file);
  assert.ok(stat.isFile() && stat.size > 0, `发布文件必须是非空普通文件：${file}`);
  const hash = crypto.createHash('sha256');
  const buffer = Buffer.allocUnsafe(1024 * 1024);
  const fd = fs.openSync(file, 'r');
  try {
    let count;
    while ((count = fs.readSync(fd, buffer, 0, buffer.length, null)) > 0) hash.update(buffer.subarray(0, count));
  } finally { fs.closeSync(fd); }
  return { bytes: stat.size, sha256: hash.digest('hex') };
}
function releaseArtifacts(root, version) {
  const base = path.join(root, 'release');
  return {
    setup: fingerprint(path.join(base, `DoubaoDesk-${version}-Setup.exe`)),
    portable: fingerprint(path.join(base, `DoubaoDesk-${version}-Portable.exe`)),
    unpacked: fingerprint(path.join(base, 'win-unpacked', 'DoubaoDesk.exe')),
    asar: fingerprint(path.join(base, 'win-unpacked', 'resources', 'app.asar'))
  };
}
function checkList(values, minimum, label) {
  assert.ok(Array.isArray(values) && values.length >= minimum, `${label}检查项缺失或数量不足（至少 ${minimum} 项）。`);
  assert.ok(values.every(value => typeof value === 'string' && value.trim()), `${label}检查项格式无效。`);
  assert.equal(new Set(values).size, values.length, `${label}存在重复检查项。`);
}
function validateEvidence(report, suite, expected) {
  assert.ok(report && typeof report === 'object', `${suite} 报告缺失。`);
  assert.equal(report.result, 'passed', `${suite} 测试未通过。`);
  const evidence = report.evidence;
  assert.ok(evidence && typeof evidence === 'object', `${suite} 报告缺少版本及源码证据，请重跑测试。`);
  assert.equal(evidence.schema, SCHEMA, `${suite} 报告格式已过期。`);
  assert.equal(evidence.suite, suite, `${suite} 报告类型不匹配。`);
  assert.equal(evidence.version, expected.version, `${suite} 报告不是当前版本。`);
  assert.equal(evidence.sourceDigest, expected.sourceDigest, `${suite} 报告对应的源码或测试脚本已变化，请重跑。`);
  const start = Date.parse(evidence.startedAt), finish = Date.parse(evidence.completedAt);
  assert.ok(Number.isFinite(start) && Number.isFinite(finish) && finish >= start && finish <= Date.now() + 60000, `${suite} 报告起止时间无效。`);
}
function validateReports({ browser, desktop, packaged }, expected) {
  validateEvidence(browser, 'browser', expected);
  checkList(browser.checks, MINIMUM_CHECKS.browser, '浏览器');
  for (const name of ['errors', 'externalRequests', 'motionFailures']) assert.deepEqual(browser[name], [], `浏览器 ${name} 不为空或缺失。`);

  validateEvidence(desktop, 'desktop', expected);
  assert.equal(desktop.mode, 'full', '发布必须使用完整桌面测试，layout-only 不能放行。');
  assert.ok(Array.isArray(desktop.phases), '桌面测试阶段缺失。');
  const phases = ['seed', 'restore', 'layout', 'live'];
  assert.deepEqual(desktop.phases.map(phase => phase.phase).sort(), [...phases].sort(), '桌面测试阶段不完整或重复。');
  let total = 0;
  for (const phase of desktop.phases) {
    assert.equal(phase.result, 'passed', `${phase.phase} 阶段未通过。`);
    checkList(phase.checks, MINIMUM_CHECKS[phase.phase], `${phase.phase} 阶段`);
    if (phase.phase !== 'live') assert.deepEqual(phase.errors, [], `${phase.phase} 存在界面错误。`);
    assert.equal(phase.electron, expected.electron, `${phase.phase} Electron 版本不匹配。`);
    total += phase.checks.length;
  }
  assert.equal(desktop.checks, total, '桌面检查总数与各阶段不一致。');
  assert.equal(desktop.layout?.result, 'passed', '桌面布局验收缺失。');
  checkList(desktop.layout.checks, MINIMUM_CHECKS.layout - 1, '布局明细');
  const layout = desktop.phases.find(phase => phase.phase === 'layout');
  for (const check of desktop.layout.checks) assert.ok(layout.checks.includes(check), '布局明细未包含于桌面阶段。');
  assert.equal(desktop.layout.screenshots?.workspace?.kind, 'desktopCapturer-window', '缺少包含原生子视图的工作台截图证据。');
  assert.equal(desktop.live?.attempted, true, '缺少公开页加载尝试记录。');
  assert.equal(typeof desktop.live.loaded, 'boolean', '公开页加载结果未记录。');
  // Network reachability is recorded honestly, not conflated with account login
  // or silently made a release dependency. Full local phases remain mandatory.

  validateEvidence(packaged, 'package', expected);
  assert.ok(Array.isArray(packaged.checks), 'EXE 验收明细缺失。');
  assert.deepEqual(packaged.checks.map(check => check.label).sort(), ['portable', 'unpacked'], '必须且仅能包含解包版与便携版两项 EXE 验收。');
  for (const check of packaged.checks) {
    assert.equal(check.version, expected.version, `${check.label} 实际运行版本不匹配。`);
    assert.deepEqual(check.themes, THEMES, `${check.label} 五主题验收不完整。`);
    for (const name of ['startup', 'actualUiCreateAndPersist', 'reload', 'isolatedDataDirectory', 'themeDiskPersistence', 'themeReload', 'downloadsPathPreserved']) assert.equal(check[name], true, `${check.label} ${name} 未通过。`);
    assert.deepEqual(check.binary, expected.artifacts[check.label], `${check.label} EXE 已变化，请重新验收。`);
  }
  assert.deepEqual(packaged.artifacts, expected.artifacts, '当前发布文件与实际 EXE 验收时的文件不同，请重新验收。');
}

module.exports = { SCHEMA, MINIMUM_CHECKS, sourceDigest, startReport, finishReport, fingerprint, releaseArtifacts, validateReports };
