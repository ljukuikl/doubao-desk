'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const os = require('node:os');
const path = require('node:path');
const fs = require('node:fs');
const { MINIMUM_CHECKS, sourceDigest, startReport, finishReport, validateReports } = require('../build/release-reports.cjs');

function checks(count, prefix) { return Array.from({ length: count }, (_, index) => `${prefix} check ${index + 1}`); }
function evidence(suite, overrides = {}) {
  return { schema: 1, suite, version: '0.2.3', sourceDigest: 'f'.repeat(64), startedAt: new Date(Date.now() - 1000).toISOString(), completedAt: new Date().toISOString(), ...overrides };
}
function goodReports() {
  const themeIds = ['cream', 'graphite', 'blue', 'sage', 'violet'];
  const artifacts = {
    setup: { bytes: 101, sha256: '1'.repeat(64) },
    portable: { bytes: 102, sha256: '2'.repeat(64) },
    unpacked: { bytes: 103, sha256: '3'.repeat(64) },
    asar: { bytes: 104, sha256: '4'.repeat(64) }
  };
  const names = Object.keys(artifacts);
  const phases = ['seed', 'restore', 'layout', 'live'].map(phase => ({
    result: 'passed', phase, electron: '45.6.1',
    checks: checks(MINIMUM_CHECKS[phase], phase),
    ...(phase === 'seed' ? { errors: [] } : {}),
    ...(phase === 'restore' ? { errors: [] } : {}),
    ...(phase === 'layout' ? { errors: [] } : {})
  }));
  const browserChecks = checks(MINIMUM_CHECKS.browser, 'browser');
  const layoutChecks = phases.find(phase => phase.phase === 'layout').checks.slice(0, MINIMUM_CHECKS.layout - 1);
  return {
    expected: { version: '0.2.3', sourceDigest: 'f'.repeat(64), electron: '45.6.1', artifacts },
    reports: {
      browser: { result: 'passed', evidence: evidence('browser'), checks: browserChecks, errors: [], externalRequests: [], motionFailures: [] },
      desktop: {
        result: 'passed', evidence: evidence('desktop'), mode: 'full', checks: phases.reduce((sum, phase) => sum + phase.checks.length, 0), phases,
        layout: { result: 'passed', checks: layoutChecks, screenshots: { workspace: { kind: 'desktopCapturer-window' } } },
        live: { attempted: true, loaded: true }
      },
      packaged: {
        result: 'passed', evidence: evidence('package'), artifacts,
        checks: ['unpacked', 'portable'].map(label => ({ label, version: '0.2.3', binary: artifacts[label], themes: themeIds,
          startup: true, actualUiCreateAndPersist: true, reload: true, isolatedDataDirectory: true,
          themeDiskPersistence: true, themeReload: true, downloadsPathPreserved: true }))
      }
    }
  };
}

test('release accepts a complete, current-source full test suite and actual package binaries', () => {
  const fixture = goodReports();
  assert.equal(validateReports(fixture.reports, fixture.expected), undefined);
});

const incompleteScenarios = [
  ['layout-only desktop run', reports => { reports.desktop.mode = 'layout-only'; }],
  ['missing full desktop phase', reports => { reports.desktop.phases.pop(); reports.desktop.checks = reports.desktop.phases.reduce((sum, phase) => sum + phase.checks.length, 0); }],
  ['failed desktop subtest', reports => { reports.desktop.phases[0].result = 'failed'; }],
  ['missing native screenshot evidence', reports => { delete reports.desktop.layout.screenshots.workspace; }],
  ['missing public-page attempt record', reports => { reports.desktop.live.attempted = false; }],
  ['wrong report version', reports => { reports.browser.evidence.version = '0.2.2'; }],
  ['stale code or test digest', reports => { reports.desktop.evidence.sourceDigest = '0'.repeat(64); }],
  ['browser test count is below full run threshold', reports => { reports.browser.checks = checks(2, 'browser'); }],
  ['missing browser failure collection', reports => { delete reports.browser.motionFailures; }],
  ['browser test has motion regression', reports => { reports.browser.motionFailures.push('dialog'); }],
  ['browser runtime error', reports => { reports.browser.errors.push('uncaught'); }],
  ['EXE smoke test list empty', reports => { reports.packaged.checks = []; }],
  ['EXE smoke test missing portable binary', reports => { reports.packaged.checks.pop(); }],
  ['packaged executable changed after smoke test', reports => { reports.packaged.checks[0].binary = { bytes: 1, sha256: '0'.repeat(64) }; }],
  ['one EXE did not persist preferences', reports => { reports.packaged.checks[1].themeDiskPersistence = false; }],
  ['duplicate desktop phase', reports => { reports.desktop.phases[3].phase = 'seed'; }],
  ['time range is invalid', reports => { reports.packaged.evidence.completedAt = new Date(Date.now() - 10000).toISOString(); }]
];

for (const [label, mutate] of incompleteScenarios) {
  test(`release rejects incomplete or inconsistent evidence: ${label}`, () => {
    const fixture = goodReports();
    mutate(fixture.reports);
    assert.throws(() => validateReports(fixture.reports, fixture.expected));
  });
}

test('test evidence binds to source, test scripts and lockfile and finishes only if they remain unchanged', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'doubao-release-evidence-'));
  try {
    for (const directory of ['desktop', 'build', 'tests']) fs.mkdirSync(path.join(root, directory));
    for (const name of ['package.json', 'package-lock.json', 'index.html', 'app.js', 'model.js', 'themes.js', 'themes.css', 'styles.css', 'redesign.css', 'motion.js', 'motion.css', 'preview.mjs']) fs.writeFileSync(path.join(root, name), name);
    fs.writeFileSync(path.join(root, 'desktop', 'main.cjs'), 'main');
    fs.writeFileSync(path.join(root, 'build', 'verify.cjs'), 'build');
    fs.writeFileSync(path.join(root, 'tests', 'smoke.mjs'), 'test');
    fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify({ version: '0.2.3' }));
    const proof = startReport(root, 'browser');
    assert.equal(finishReport(root, proof).suite, 'browser');
    fs.appendFileSync(path.join(root, 'tests', 'smoke.mjs'), '\nchanged');
    assert.throws(() => finishReport(root, proof), /发生变化/);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});
