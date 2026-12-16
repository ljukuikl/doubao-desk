import { spawn } from 'node:child_process';
import { mkdtemp, mkdir, rm, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';

const require = createRequire(import.meta.url);
const { startReport, finishReport } = require('../build/release-reports.cjs');
const root = fileURLToPath(new URL('../', import.meta.url));
const reportEvidence = startReport(root, 'desktop');
const artifacts = path.join(root, 'artifacts');
const layoutOnly = process.argv.slice(2).includes('--layout-only');
const phases = layoutOnly ? ['layout'] : ['seed', 'restore', 'layout', 'live'];
const temporary = await mkdtemp(path.join(tmpdir(), 'doubao-desktop-check-'));
await mkdir(artifacts, { recursive: true });
const fixture = http.createServer((request, response) => {
  if (request.url === '/download') { response.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Disposition': 'attachment; filename="probe.txt"', 'Content-Length': '26' }); response.end('doubao-desk-download-probe'); return; }
  if (request.url.startsWith('/download-slow')) {
    const offset = request.headers.range ? Number(request.headers.range.replace(/\D/g, '')) || 0 : 0;
    const headers = { 'Content-Type': 'application/octet-stream', 'Content-Disposition': 'attachment; filename="slow-probe.txt"', 'Content-Length': String(65536 - offset), 'ETag': '"download-fixture-v1"', 'Last-Modified': new Date(0).toUTCString(), 'Accept-Ranges': 'bytes' };
    if (offset) headers['Content-Range'] = `bytes ${offset}-${65535}/65536`;
    response.writeHead(offset ? 206 : 200, headers);
    let sent = offset;
    const timer = setInterval(() => {
      if (response.destroyed) { clearInterval(timer); return; }
      if (sent >= 65536) { clearInterval(timer); response.end(); return; }
      const count = Math.min(4096, 65536 - sent);
      sent += count;
      response.write(Buffer.alloc(count, 65));
    }, 25);
    request.on('close', () => clearInterval(timer));
    response.on('close', () => clearInterval(timer));
    return;
  }
  response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
  response.end('<!doctype html><html><head><title>Session isolation test fixture</title></head><body><h1>Electron session verification fixture</h1><p>This is a test page, not the Doubao website.</p><input type="file" id="upload"><a href="/download">Download test file</a><a href="/download-slow">Download slow fixture</a></body></html>');
});
await new Promise(resolve => fixture.listen(0, '127.0.0.1', resolve));
const base = `http://127.0.0.1:${fixture.address().port}/`;
async function run(phase, directory) {
  await rm(path.join(artifacts, `electron-${phase}-checks.json`), { force: true });
  const env = { ...process.env, DOUBAO_DESK_SELF_TEST: '1', DOUBAO_DESK_TEST_DATA: directory, DOUBAO_DESK_TEST_PHASE: phase, DOUBAO_DESK_TEST_URL: base, DOUBAO_DESK_TEST_ARTIFACTS: artifacts };
  delete env.ELECTRON_RUN_AS_NODE;
  const log = await new Promise((resolve, reject) => {
    const child = spawn(require('electron'), [root], { cwd: root, env, stdio: ['ignore', 'pipe', 'pipe'] });
    let output = '';
    const consume = chunk => { const text = chunk.toString(); output += text; process.stdout.write(text); };
    child.stdout.on('data', consume); child.stderr.on('data', consume);
    const timer = setTimeout(() => { child.kill(); reject(new Error(`${phase} test process exceeded 180 seconds`)); }, 180000);
    child.on('error', error => { clearTimeout(timer); reject(error); });
    child.on('exit', code => { clearTimeout(timer); code === 0 ? resolve(output) : reject(new Error(`${phase} failed (exit ${code})\n${output}`)); });
  });
  await writeFile(path.join(artifacts, `electron-${phase}.log`), log);
}
try {
  await rm(path.join(artifacts, 'desktop-checks.json'), { force: true });
  const profile = path.join(temporary, 'persistence-profile');
  if (!layoutOnly) {
    await run('seed', profile);
    await run('restore', profile);
  }
  await run('layout', path.join(temporary, 'layout-profile'));
  if (!layoutOnly) await run('live', path.join(temporary, 'live-profile'));
  const results = [];
  for (const phase of phases) {
    const result = JSON.parse(await readFile(path.join(artifacts, `electron-${phase}-checks.json`), 'utf8'));
    assert.equal(result.phase, phase);
    assert.equal(result.result, 'passed', `${phase} did not pass`);
    assert.ok(Array.isArray(result.checks) && result.checks.length > 0, `${phase} has no checks`);
    if (phase !== 'live') assert.deepEqual(result.errors, [], `${phase} has local UI console errors`);
    results.push(result);
  }
  const layout = JSON.parse(await readFile(path.join(artifacts, 'layout-checks.json'), 'utf8'));
  assert.equal(layout.result, 'passed');
  assert.ok(layout.checks.length > 0, 'layout review has no checks');
  for (const check of layout.checks) assert.ok(results.find(result => result.phase === 'layout').checks.includes(check), `Missing layout summary check: ${check}`);
  for (const name of ['overview', 'workspace', 'downloads', 'settings']) {
    assert.equal(layout.screenshots[name]?.file, `layout-${name}.png`);
    const png = await readFile(path.join(artifacts, layout.screenshots[name].file));
    assert.ok(png.length > 8, `${name} screenshot is empty`);
    assert.equal(png.subarray(0, 8).toString('hex'), '89504e470d0a1a0a', `${name} screenshot is not PNG`);
  }
  assert.equal(layout.screenshots.workspace.kind, 'desktopCapturer-window', 'Workspace evidence must include its native child view');
  const live = layoutOnly ? null : JSON.parse(await readFile(path.join(artifacts, 'doubao-live-check.json'), 'utf8'));
  const desktopReport = finishReport(root, reportEvidence);
  await writeFile(path.join(artifacts, 'desktop-checks.json'), JSON.stringify({ result: 'passed', evidence: desktopReport, mode: layoutOnly ? 'layout-only' : 'full', checks: results.reduce((sum, result) => sum + result.checks.length, 0), phases: results, layout, live }, null, 2));
  console.log(layoutOnly ? 'Desktop layout checks passed (isolated test profile; seed/restore/live not run).' : `Desktop integration checks passed, including layout. Official page loaded: ${live.loaded}. Actual sign-in remains unverified.`);
} finally {
  await new Promise(resolve => fixture.close(resolve));
  await rm(temporary, { recursive: true, force: true, maxRetries: 10, retryDelay: 250 }).catch(error => console.warn(`Temporary test profile cleanup: ${error.message}`));
}
