'use strict';
// Windows download fallback. TLS stays enabled and the archive must match the
// checksum shipped by the pinned Electron npm package before it is extracted.
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const root = path.resolve(__dirname, '..');
const electronDir = path.join(root, 'node_modules', 'electron');
const version = require(path.join(electronDir, 'package.json')).version;
const filename = `electron-v${version}-win32-x64.zip`;
const archive = path.join(root, 'artifacts', 'cache', filename);
const expected = require(path.join(electronDir, 'checksums.json'))[filename];
if (process.platform !== 'win32' || process.arch !== 'x64') throw new Error('This fallback is for Windows x64 only. Use the standard Electron installer on other platforms.');
if (!expected) throw new Error('The pinned Electron package has no matching checksum.');
function run(exe, args) { return new Promise((resolve, reject) => { const child = spawn(exe, args, { stdio: 'inherit', cwd: root }); child.on('error', reject); child.on('exit', code => code === 0 ? resolve() : reject(new Error(`${exe} exited ${code}`))); }); }
async function checksum(file) { const hash = crypto.createHash('sha256'); for await (const chunk of fs.createReadStream(file)) hash.update(chunk); return hash.digest('hex'); }
(async () => {
  fs.mkdirSync(path.dirname(archive), { recursive: true });
  if (!fs.existsSync(archive) || await checksum(archive) !== expected) {
    const url = process.argv.includes('--mirror') ? `https://cdn.npmmirror.com/binaries/electron/${version}/${filename}` : `https://github.com/electron/electron/releases/download/v${version}/${filename}`;
    await run('curl.exe', ['--fail', '--location', '--silent', '--show-error', '--ssl-revoke-best-effort', '--retry', '2', '--connect-timeout', '30', '--speed-limit', '32768', '--speed-time', '30', '--max-time', '600', '--output', archive, url]);
  }
  if (await checksum(archive) !== expected) throw new Error('Electron archive SHA-256 mismatch. Not extracting.');
  console.log(`SHA-256 verified: ${filename}`);
  await require('@electron-internal/extract-zip').extract(archive, { dir: path.join(electronDir, 'dist') });
  fs.writeFileSync(path.join(electronDir, 'path.txt'), 'electron.exe');
  console.log(`Electron ${version} runtime installed and verified.`);
})().catch(error => { console.error(error.message); process.exitCode = 1; });
