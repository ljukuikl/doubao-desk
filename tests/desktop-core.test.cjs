'use strict';

const { test, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const {
  DesktopStore, emptyState, emptyWorkspace, requireAccountId, partitionFor, cleanAccount,
  sanitizeState, sanitizeWorkspace, sanitizeWindowBounds, fitWindowBoundsToDisplays,
  clampSplitRatio, clampZoomFactor, normalizeStartUrl,
  atomicWrite, safeFilename, uniqueDownloadPath, isWebUrl, clampBounds, MAX_WORKSPACE_PRESETS,
} = require('../desktop/core.cjs');
const {
  THEMES, DEFAULT_THEME, isThemeId, normalizeTheme, getTheme,
} = require('../themes.js');

const temporaryDirectories = new Set();
const UUID_ACCOUNT = /^acc-[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const ACCOUNT_FIELDS = ['color', 'group', 'id', 'name', 'note', 'pinned'];
const STATE_FIELDS = ['accounts', 'density', 'selectedAccountId', 'sortOrder', 'version'];
const THEME_IDS = ['cream', 'graphite', 'blue', 'sage', 'violet'];
const INVALID_THEME_IDS = [
  undefined, null, '', 'default', 'CREAM', ' cream', 'cream ', 'unknown',
  'constructor', 'toString', '__proto__', false, true, 0, 1, {}, [], ['cream'],
  new String('cream'),
];

afterEach(() => {
  for (const directory of temporaryDirectories) {
    fs.rmSync(directory, { recursive: true, force: true, maxRetries: 3 });
    temporaryDirectories.delete(directory);
  }
});

function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'doubao-desktop-core-'));
  temporaryDirectories.add(root);
  const directory = path.join(root, 'data');
  const downloadsPath = path.join(root, 'downloads');
  fs.mkdirSync(directory, { recursive: true });
  return { root, directory, downloadsPath };
}

function openStore(files) {
  return new DesktopStore(files.directory, files.downloadsPath);
}

function readJson(file) {
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

function account(overrides = {}) {
  return {
    id: `acc-${crypto.randomUUID()}`, name: '测试账号', group: '常用',
    note: '', color: 'blue', pinned: false, ...overrides,
  };
}

function download(files, accountId, overrides = {}) {
  return {
    id: `dl-${crypto.randomUUID()}`, accountId, accountName: '测试账号',
    filename: 'report.txt', path: path.join(files.downloadsPath, accountId, 'report.txt'),
    state: 'progressing', receivedBytes: 12, totalBytes: 100,
    startedAt: '2026-01-01T00:00:00.000Z', error: '', canResume: false, ...overrides,
  };
}

function assertDirectChild(directory, file) {
  assert.equal(path.dirname(file), directory);
  const relative = path.relative(directory, file);
  assert.ok(relative && !path.isAbsolute(relative));
  assert.ok(!relative.split(path.sep).includes('..'));
}

test('theme metadata exports exactly five unique, named themes and a supported default', () => {
  assert.ok(Array.isArray(THEMES));
  assert.equal(THEMES.length, 5);
  assert.deepEqual(THEMES.map(theme => theme.id).sort(), [...THEME_IDS].sort());
  assert.equal(new Set(THEMES.map(theme => theme.name)).size, 5);
  assert.equal(DEFAULT_THEME, 'cream');
  assert.equal(typeof isThemeId, 'function');
  assert.equal(typeof normalizeTheme, 'function');
  assert.equal(typeof getTheme, 'function');
  for (const theme of THEMES) {
    assert.ok(theme && typeof theme === 'object' && !Array.isArray(theme));
    for (const key of ['id', 'name', 'description', 'scheme', 'bg']) {
      assert.equal(typeof theme[key], 'string', `${theme.id}.${key}`);
      assert.ok(theme[key].trim().length > 0, `${theme.id}.${key} must not be blank`);
    }
    assert.ok(['light', 'dark'].includes(theme.scheme), `${theme.id}.scheme`);
    assert.equal(isThemeId(theme.id), true);
    assert.equal(normalizeTheme(theme.id), theme.id);
    assert.deepEqual(getTheme(theme.id), theme);
  }
});

test('theme helpers reject non-whitelisted values and consistently fall back to cream', () => {
  const fallback = THEMES.find(theme => theme.id === 'cream');
  for (const [index, value] of INVALID_THEME_IDS.entries()) {
    assert.equal(isThemeId(value), false, `invalid theme case ${index}`);
    assert.equal(normalizeTheme(value), 'cream', `invalid theme case ${index}`);
    assert.deepEqual(getTheme(value), fallback, `invalid theme case ${index}`);
  }
});

test('real desktop state starts empty, returns fresh objects, and creates no data files on read', () => {
  const first = emptyState();
  assert.deepEqual(first, {
    version: 2, accounts: [], selectedAccountId: null, density: 'comfortable', sortOrder: 'pinned',
  });
  first.accounts.push(account());
  first.density = 'compact';
  assert.deepEqual(emptyState().accounts, []);
  assert.equal(emptyState().density, 'comfortable');

  const files = fixture();
  const store = openStore(files);
  assert.deepEqual(store.state, emptyState());
  assert.deepEqual(store.downloads, []);
  assert.deepEqual(store.warnings, []);
  assert.equal(store.downloadsPath, files.downloadsPath);
  assert.equal(store.theme, 'cream');
  assert.deepEqual(fs.readdirSync(files.directory), []);
  const restarted = openStore(files);
  assert.deepEqual(restarted.state.accounts, []);
  assert.equal(restarted.theme, 'cream');
  assert.deepEqual(fs.readdirSync(files.directory), []);
});

for (const theme of THEME_IDS) {
  test(`${theme}: theme and download directory preserve one another across writes and store reconstruction`, () => {
    const files = fixture();
    const store = openStore(files);
    const chosen = path.join(files.root, '用户下载');
    store.setDownloadDirectory(chosen);
    store.setTheme(theme);
    assert.equal(store.theme, theme);
    assert.equal(store.downloadsPath, chosen);
    assert.deepEqual(readJson(store.preferencesFile), { downloadsPath: chosen, theme });

    const original = Buffer.from(`${JSON.stringify({ theme, downloadsPath: chosen }, null, 4)}\r\n`);
    fs.writeFileSync(store.preferencesFile, original);
    const restarted = openStore(files);
    assert.equal(restarted.theme, theme);
    assert.equal(restarted.downloadsPath, chosen);
    assert.deepEqual(restarted.warnings, []);
    assert.deepEqual(fs.readFileSync(store.preferencesFile), original, 'reading must not rewrite preferences');
    assert.deepEqual(fs.readdirSync(files.directory), ['preferences-v1.json']);

    const nextDirectory = path.join(files.root, '新的下载目录');
    restarted.setDownloadDirectory(nextDirectory);
    assert.equal(restarted.theme, theme);
    assert.equal(restarted.downloadsPath, nextDirectory);
    assert.equal(fs.statSync(nextDirectory).isDirectory(), true);
    assert.deepEqual(readJson(restarted.preferencesFile), { downloadsPath: nextDirectory, theme });
    const reopened = openStore(files);
    assert.equal(reopened.theme, theme);
    assert.equal(reopened.downloadsPath, nextDirectory);
  });
}

test('legacy download-only preferences gain the default theme in memory without rewriting or backing up the file', () => {
  const files = fixture();
  const chosen = path.join(files.root, '旧版下载目录');
  const file = path.join(files.directory, 'preferences-v1.json');
  const original = Buffer.from(`${JSON.stringify({ downloadsPath: chosen }, null, 4)}\r\n`);
  fs.writeFileSync(file, original);
  for (let restart = 0; restart < 2; restart++) {
    const store = openStore(files);
    assert.equal(store.downloadsPath, chosen);
    assert.equal(store.theme, 'cream');
    assert.deepEqual(store.warnings, []);
    assert.deepEqual(fs.readFileSync(file), original);
    assert.deepEqual(fs.readdirSync(files.directory), ['preferences-v1.json']);
  }
  const store = openStore(files);
  store.setTheme('violet');
  assert.deepEqual(readJson(file), { downloadsPath: chosen, theme: 'violet' });
  assert.equal(openStore(files).theme, 'violet');
});

test('invalid stored themes fall back without losing a valid download path, rewriting, or creating corrupt-file backups', () => {
  for (const value of INVALID_THEME_IDS.filter(value => !(value instanceof String))) {
    const files = fixture();
    const chosen = path.join(files.root, '保留下载目录');
    const file = path.join(files.directory, 'preferences-v1.json');
    const original = Buffer.from(`${JSON.stringify({ downloadsPath: chosen, theme: value }, null, 4)}\n`);
    fs.writeFileSync(file, original);
    for (let restart = 0; restart < 2; restart++) {
      const store = openStore(files);
      assert.equal(store.theme, 'cream');
      assert.equal(store.downloadsPath, chosen);
      assert.deepEqual(store.warnings, []);
      assert.deepEqual(fs.readFileSync(file), original);
      assert.deepEqual(fs.readdirSync(files.directory), ['preferences-v1.json']);
    }
    const store = openStore(files);
    store.setTheme('sage');
    assert.deepEqual(readJson(file), { downloadsPath: chosen, theme: 'sage' });
  }
});

test('setTheme rejects invalid IDs without changing memory, preferences, or creating files', () => {
  for (const persisted of [false, true]) {
    const files = fixture();
    const store = openStore(files);
    if (persisted) {
      store.setDownloadDirectory(path.join(files.root, '自定义下载'));
      store.setTheme('blue');
    }
    const before = {
      theme: store.theme,
      downloadsPath: store.downloadsPath,
      state: JSON.parse(JSON.stringify(store.state)),
      entries: fs.readdirSync(files.directory).sort(),
      preferences: persisted ? fs.readFileSync(store.preferencesFile) : null,
    };
    for (const value of INVALID_THEME_IDS) {
      assert.throws(() => store.setTheme(value));
      assert.equal(store.theme, before.theme);
      assert.equal(store.downloadsPath, before.downloadsPath);
      assert.deepEqual(store.state, before.state);
      assert.deepEqual(fs.readdirSync(files.directory).sort(), before.entries);
      if (persisted) assert.deepEqual(fs.readFileSync(store.preferencesFile), before.preferences);
      else assert.equal(fs.existsSync(store.preferencesFile), false);
    }
  }
});

test('setting themes leaves account schema, selection, density, metadata, and download history unchanged', () => {
  const files = fixture();
  const store = openStore(files);
  store.create({ name: '工作账号', group: '工作', color: 'sage', note: '保留备注', pinned: true });
  const selected = store.create({ name: '个人账号', group: '个人', color: 'lilac' });
  store.select(selected.id);
  store.setDensity('compact');
  store.downloads = [download(files, selected.id, { state: 'completed' })];
  store.saveDownloads();
  const before = {
    state: JSON.parse(JSON.stringify(store.state)),
    downloads: JSON.parse(JSON.stringify(store.downloads)),
    accountsFile: fs.readFileSync(store.accountsFile),
    downloadsFile: fs.readFileSync(store.downloadsFile),
  };
  for (const theme of THEME_IDS) {
    store.setTheme(theme);
    assert.equal(store.theme, theme);
    assert.equal(store.downloadsPath, files.downloadsPath);
    assert.deepEqual(readJson(store.preferencesFile), { downloadsPath: files.downloadsPath, theme });
    assert.deepEqual(store.state, before.state);
    assert.deepEqual(store.downloads, before.downloads);
    assert.deepEqual(fs.readFileSync(store.accountsFile), before.accountsFile);
    assert.deepEqual(fs.readFileSync(store.downloadsFile), before.downloadsFile);
    const saved = readJson(store.accountsFile);
    assert.deepEqual(Object.keys(saved).sort(), STATE_FIELDS);
    for (const value of saved.accounts) assert.deepEqual(Object.keys(value).sort(), ACCOUNT_FIELDS);
    const restarted = openStore(files);
    assert.equal(restarted.theme, theme);
    assert.deepEqual(restarted.state, before.state);
    assert.deepEqual(restarted.downloads, before.downloads);
  }
  const preferencesBefore = fs.readFileSync(store.preferencesFile);
  store.setDensity('comfortable');
  assert.equal(store.theme, 'violet');
  assert.deepEqual(fs.readFileSync(store.preferencesFile), preferencesBefore);
  assert.equal(openStore(files).theme, 'violet');
});

test('preference setters update memory only after the atomic rename succeeds', t => {
  const files = fixture();
  const store = openStore(files);
  store.setTheme('blue');
  const originalRename = fs.renameSync;
  let expected;
  let renames = 0;
  t.mock.method(fs, 'renameSync', function (source, target) {
    assert.equal(target, store.preferencesFile);
    assert.equal(path.dirname(source), path.dirname(target));
    assert.deepEqual({ downloadsPath: store.downloadsPath, theme: store.theme }, expected.before);
    assert.deepEqual(readJson(target), expected.before, 'old preferences must survive until rename');
    assert.deepEqual(readJson(source), expected.after, 'both preferences must be staged together');
    const result = originalRename(source, target);
    assert.deepEqual({ downloadsPath: store.downloadsPath, theme: store.theme }, expected.before);
    renames++;
    return result;
  });
  for (const [operation, value] of [
    ['setTheme', 'graphite'],
    ['setDownloadDirectory', path.join(files.root, '新的下载目录')],
  ]) {
    const before = { downloadsPath: store.downloadsPath, theme: store.theme };
    const after = { ...before, [operation === 'setTheme' ? 'theme' : 'downloadsPath']: value };
    expected = { before, after };
    store[operation](value);
    assert.deepEqual({ downloadsPath: store.downloadsPath, theme: store.theme }, after);
    assert.deepEqual(readJson(store.preferencesFile), after);
  }
  assert.equal(renames, 2);
  assert.deepEqual(fs.readdirSync(files.directory), ['preferences-v1.json']);
});

for (const operation of ['setTheme', 'setDownloadDirectory']) {
  test(`${operation}: failed atomic preferences writes do not update memory and clean up temporary files`, () => {
    const files = fixture();
    const store = openStore(files);
    store.create({ name: '写入失败时保留账号' });
    store.setDensity('compact');
    const chosen = path.join(files.root, '原下载目录');
    store.setDownloadDirectory(chosen);
    store.setTheme('sage');
    const before = {
      preferences: fs.readFileSync(store.preferencesFile),
      accounts: fs.readFileSync(store.accountsFile),
      state: JSON.parse(JSON.stringify(store.state)),
      entries: fs.readdirSync(files.directory).sort(),
    };
    // A nonempty directory cannot be replaced by atomicWrite's temporary JSON file.
    fs.unlinkSync(store.preferencesFile);
    fs.mkdirSync(store.preferencesFile);
    const marker = path.join(store.preferencesFile, 'keep.txt');
    fs.writeFileSync(marker, 'do not replace');
    const next = operation === 'setTheme' ? 'graphite' : path.join(files.root, '新下载目录');
    assert.throws(() => store[operation](next));
    assert.equal(store.theme, 'sage');
    assert.equal(store.downloadsPath, chosen);
    assert.deepEqual(store.state, before.state);
    assert.deepEqual(store.downloads, []);
    assert.deepEqual(fs.readFileSync(store.accountsFile), before.accounts);
    assert.equal(fs.statSync(store.preferencesFile).isDirectory(), true);
    assert.equal(fs.readFileSync(marker, 'utf8'), 'do not replace');
    assert.deepEqual(fs.readdirSync(store.preferencesFile), ['keep.txt']);
    assert.deepEqual(fs.readdirSync(files.directory).sort(), before.entries, 'temporary files must be removed');

    fs.rmSync(store.preferencesFile, { recursive: true });
    fs.writeFileSync(store.preferencesFile, before.preferences);
    const restarted = openStore(files);
    assert.equal(restarted.theme, 'sage');
    assert.equal(restarted.downloadsPath, chosen);
    store[operation](next);
    const expected = operation === 'setTheme'
      ? { downloadsPath: chosen, theme: next }
      : { downloadsPath: next, theme: 'sage' };
    assert.deepEqual(readJson(store.preferencesFile), expected);
    assert.equal(store.theme, expected.theme);
    assert.equal(store.downloadsPath, expected.downloadsPath);
    const recovered = openStore(files);
    assert.equal(recovered.theme, expected.theme);
    assert.equal(recovered.downloadsPath, expected.downloadsPath);
  });
}

test('legacy demo records are never imported into real desktop accounts', () => {
  const files = fixture();
  const legacyFile = path.join(files.directory, 'accounts-v1.json');
  const legacy = JSON.stringify({
    version: 1, accounts: [{ id: 'demo-01', name: '日常灵感' }], selectedAccountId: 'demo-01',
  });
  fs.writeFileSync(legacyFile, legacy);
  const store = openStore(files);
  assert.deepEqual(store.state, emptyState());
  assert.equal(fs.readFileSync(legacyFile, 'utf8'), legacy);
  assert.equal(fs.existsSync(store.accountsFile), false);

  fs.writeFileSync(store.accountsFile, JSON.stringify({
    ...emptyState(), accounts: [{ ...account(), id: 'demo-01' }],
  }));
  const invalidDemoStore = openStore(files);
  assert.deepEqual(invalidDemoStore.state, emptyState());
  assert.equal(invalidDemoStore.warnings.length, 1);
});

test('creation uses random UUIDs and unique partitions that survive rename and restart', () => {
  const files = fixture();
  const store = openStore(files);
  const suppliedId = account().id;
  const created = Array.from({ length: 24 }, () => store.create({ name: '同名账号', id: suppliedId }));
  const ids = created.map(value => value.id);
  const partitions = ids.map(partitionFor);
  assert.equal(new Set(ids).size, created.length);
  assert.equal(new Set(partitions).size, created.length);
  for (const id of ids) {
    assert.match(id, UUID_ACCOUNT);
    assert.notEqual(id, suppliedId);
    assert.equal(partitionFor(id), `persist:doubao-${id}`);
  }
  assert.equal(store.state.selectedAccountId, ids[0]);
  const renamed = store.update({ id: ids[0], name: '新的显示名' });
  assert.equal(renamed.id, ids[0]);
  assert.equal(partitionFor(renamed.id), partitions[0]);
  assert.equal(store.state.selectedAccountId, ids[0]);
  const restarted = openStore(files);
  assert.deepEqual(restarted.state.accounts.map(value => value.id), ids);
  assert.deepEqual(restarted.state.accounts.map(value => partitionFor(value.id)), partitions);
  assert.equal(restarted.find(ids[0]).name, '新的显示名');
});

test('account and state whitelists strip token, cookie, and other unknown fields at every write boundary', () => {
  const files = fixture();
  const store = openStore(files);
  const secrets = {
    token: 'secret-token-not-for-json', cookie: 'secret-cookie-not-for-json',
    cookies: ['secret-cookie-array'], password: 'secret-password',
    partition: 'persist:untrusted', status: 'ready', extra: { accessToken: 'nested-secret' },
  };
  const input = {
    name: '  账号一  ', note: '  一条备注  ', group: '工作', color: 'sage', pinned: true, ...secrets,
  };
  const created = store.create(input);
  assert.deepEqual(Object.keys(created).sort(), ACCOUNT_FIELDS);
  assert.equal(created.name, '账号一');
  assert.equal(created.note, '一条备注');
  assert.equal(created.pinned, true);
  const updated = store.update({ id: created.id, name: '账号二', ...secrets });
  assert.deepEqual(Object.keys(updated).sort(), ACCOUNT_FIELDS);
  assert.equal(updated.group, '工作');
  assert.equal(updated.color, 'sage');
  store.commit({ ...store.state, ...secrets, accounts: [{ ...updated, ...secrets }] });
  const saved = readJson(store.accountsFile);
  assert.deepEqual(Object.keys(saved).sort(), STATE_FIELDS);
  assert.deepEqual(Object.keys(saved.accounts[0]).sort(), ACCOUNT_FIELDS);
  const raw = fs.readFileSync(store.accountsFile, 'utf8');
  for (const value of ['secret-token', 'secret-cookie', 'secret-password', 'nested-secret', 'persist:untrusted']) {
    assert.ok(!raw.includes(value), value);
  }
  assert.equal(input.token, secrets.token, 'sanitizing must not mutate caller input');
  assert.deepEqual(openStore(files).state, saved);
});

test('loading sanitizes unknown fields in memory without rewriting the source until a user operation', () => {
  const files = fixture();
  const originalAccount = account({ token: 'do-not-load', cookie: 'do-not-load' });
  const original = JSON.stringify({ ...emptyState(), accounts: [originalAccount], token: 'do-not-load' });
  const file = path.join(files.directory, 'accounts-v2.json');
  fs.writeFileSync(file, original);
  const store = openStore(files);
  assert.deepEqual(Object.keys(store.state).sort(), STATE_FIELDS);
  assert.deepEqual(Object.keys(store.find(originalAccount.id)).sort(), ACCOUNT_FIELDS);
  assert.equal(fs.readFileSync(file, 'utf8'), original);
  store.setDensity('compact');
  assert.ok(!fs.readFileSync(file, 'utf8').includes('do-not-load'));
});

test('cleanAccount trims boundary-length text and normalizes only supported profile values', () => {
  const id = account().id;
  assert.deepEqual(cleanAccount({
    name: `  ${'名'.repeat(24)}  `, note: ` ${'备'.repeat(80)} `,
    group: 'unknown', color: 'unknown', pinned: 'true',
  }, id), {
    id, name: '名'.repeat(24), note: '备'.repeat(80), group: '常用', color: 'blue', pinned: false,
  });
  assert.equal(cleanAccount({ name: '有效', note: 123, pinned: true }, id).note, '');
  for (const input of [null, undefined, false, 'name']) {
    assert.throws(() => cleanAccount(input, id), /账号资料无效/);
  }
});

test('invalid IDs and nonexistent valid IDs cannot read, update, select, or delete accounts', () => {
  const files = fixture();
  const store = openStore(files);
  store.create({ name: '保留账号' });
  const before = fs.readFileSync(store.accountsFile, 'utf8');
  const invalidIds = [
    undefined, null, 42, {}, '', 'demo-01', '../outside', 'acc-../../outside',
    'acc-not-a-uuid', account().id.toUpperCase(), `${account().id}/child`,
  ];
  for (const id of invalidIds) {
    assert.throws(() => requireAccountId(id), /账号标识无效/);
    assert.throws(() => partitionFor(id), /账号标识无效/);
    assert.throws(() => store.find(id), /账号标识无效/);
    assert.throws(() => store.update({ id, name: '不应更新' }), /账号标识无效/);
    assert.throws(() => store.select(id), /账号标识无效/);
    assert.throws(() => store.remove(id), /账号标识无效/);
  }
  const absentId = account().id;
  for (const action of [
    () => store.find(absentId), () => store.update({ id: absentId, name: '不存在' }),
    () => store.select(absentId), () => store.remove(absentId),
  ]) assert.throws(action, /账号不存在/);
  assert.throws(() => store.update(null), /账号标识无效/);
  assert.equal(fs.readFileSync(store.accountsFile, 'utf8'), before);
});

test('blank or overlong names, long notes, and invalid density never change memory or disk', () => {
  const files = fixture();
  const store = openStore(files);
  const existing = store.create({ name: '原账号', note: '原备注' });
  const before = fs.readFileSync(store.accountsFile, 'utf8');
  const snapshot = JSON.parse(JSON.stringify(store.state));
  for (const name of ['', ' \t\r\n ', null, undefined, 12, '名'.repeat(25)]) {
    assert.throws(() => store.create({ name }), /账号名称/);
    assert.throws(() => store.update({ id: existing.id, name }), /账号名称/);
  }
  assert.throws(() => store.create({ name: '有效', note: '备'.repeat(81) }), /备注/);
  assert.throws(() => store.update({ id: existing.id, note: '备'.repeat(81) }), /备注/);
  for (const density of ['', 'dense', 'COMPACT', null, undefined, false, 1, {}]) {
    assert.throws(() => store.setDensity(density), /布局密度无效/);
  }
  assert.deepEqual(store.state, snapshot);
  assert.equal(fs.readFileSync(store.accountsFile, 'utf8'), before);
  for (const density of ['compact', 'comfortable']) {
    store.setDensity(density);
    assert.equal(openStore(files).state.density, density);
  }
});

test('state validation rejects malformed schemas and duplicate IDs, and repairs selection and density', () => {
  const first = account();
  const second = account({ name: '第二个' });
  for (const data of [null, {}, { version: 1, accounts: [] }, { version: 2, accounts: {} }]) {
    assert.throws(() => sanitizeState(data), /版本或结构无效/);
  }
  assert.throws(() => sanitizeState({ ...emptyState(), accounts: [first, { ...first }] }), /标识重复/);
  assert.throws(() => sanitizeState({ ...emptyState(), accounts: [null] }));
  assert.throws(() => sanitizeState({ ...emptyState(), accounts: [{ ...first, id: '../outside' }] }), /账号标识无效/);
  const raw = { ...emptyState(), accounts: [first, second], selectedAccountId: 'missing', density: 'invalid' };
  const sanitized = sanitizeState(raw);
  assert.equal(sanitized.selectedAccountId, first.id);
  assert.equal(sanitized.density, 'comfortable');
  assert.equal(raw.selectedAccountId, 'missing');
  assert.equal(sanitizeState({ ...raw, selectedAccountId: second.id }).selectedAccountId, second.id);
  assert.equal(sanitizeState({ ...emptyState(), selectedAccountId: first.id }).selectedAccountId, null);
});

test('account count is limited to 200 while updates at the limit remain possible', () => {
  const files = fixture();
  const store = openStore(files);
  const accounts = Array.from({ length: 200 }, () => account());
  store.commit({ ...emptyState(), accounts });
  const before = fs.readFileSync(store.accountsFile, 'utf8');
  assert.throws(() => store.create({ name: '超限账号' }), /最多可管理 200/);
  assert.equal(fs.readFileSync(store.accountsFile, 'utf8'), before);
  assert.throws(() => sanitizeState({ ...emptyState(), accounts: [...accounts, account()] }), /数量超出上限/);
  store.update({ id: accounts[0].id, name: '仍可改名' });
  assert.equal(openStore(files).state.accounts.length, 200);
});

test('deleting an unselected account preserves selection; deleting the selected account falls back then becomes null', () => {
  const files = fixture();
  const store = openStore(files);
  const [first, second, third] = ['一', '二', '三'].map(name => store.create({ name }));
  store.select(second.id);
  store.remove(third.id);
  assert.equal(store.state.selectedAccountId, second.id);
  store.remove(second.id);
  assert.equal(store.state.selectedAccountId, first.id);
  assert.deepEqual(openStore(files).state.accounts.map(value => value.id), [first.id]);
  store.remove(first.id);
  assert.deepEqual(store.state.accounts, []);
  assert.equal(store.state.selectedAccountId, null);
  assert.deepEqual(openStore(files).state, emptyState());
});

test('atomicWrite exclusively creates a same-directory temporary file, flushes and closes it before rename', t => {
  const files = fixture();
  const target = path.join(files.directory, 'nested', 'state.json');
  atomicWrite(target, { old: true });
  const before = fs.readFileSync(target, 'utf8');
  const next = { version: 2, accounts: [account()] };
  const events = [];
  let temporary;
  let descriptor;
  const original = Object.fromEntries(
    ['openSync', 'writeFileSync', 'fsyncSync', 'closeSync', 'renameSync'].map(key => [key, fs[key]]),
  );
  t.mock.method(fs, 'openSync', function (file, flags, mode) {
    const fd = original.openSync(file, flags, mode);
    if (flags === 'wx') {
      temporary = file;
      descriptor = fd;
      assert.equal(mode, 0o600);
      events.push('open');
    }
    return fd;
  });
  for (const [method, event] of [['writeFileSync', 'write'], ['fsyncSync', 'fsync'], ['closeSync', 'close']]) {
    t.mock.method(fs, method, function (...args) {
      if (args[0] === descriptor) events.push(event);
      return original[method](...args);
    });
  }
  t.mock.method(fs, 'renameSync', function (source, destination) {
    events.push('rename');
    assert.equal(source, temporary);
    assert.equal(destination, target);
    assert.equal(path.dirname(source), path.dirname(target));
    assert.match(path.basename(source), /^state\.json\.[a-f0-9-]{36}\.tmp$/);
    assert.equal(fs.readFileSync(target, 'utf8'), before, 'old file must survive until rename');
    assert.deepEqual(readJson(source), next, 'temporary file must contain complete JSON');
    assert.throws(() => fs.fstatSync(descriptor), { code: 'EBADF' });
    return original.renameSync(source, destination);
  });
  atomicWrite(target, next);
  assert.deepEqual(events, ['open', 'write', 'fsync', 'close', 'rename']);
  assert.deepEqual(readJson(target), next);
  assert.deepEqual(fs.readdirSync(path.dirname(target)), ['state.json']);
});

for (const failingMethod of ['writeFileSync', 'fsyncSync', 'renameSync']) {
  test(`atomic failure in ${failingMethod} preserves state, closes the descriptor, and removes temporary files`, t => {
    const files = fixture();
    const store = openStore(files);
    store.create({ name: '原始账号' });
    store.createAutomaticBackup = () => null;
    const before = fs.readFileSync(store.accountsFile, 'utf8');
    const stateBefore = JSON.parse(JSON.stringify(store.state));
    const expectedError = new Error(`injected ${failingMethod} failure`);
    const originalOpen = fs.openSync;
    let descriptor;
    t.mock.method(fs, 'openSync', function (file, flags, mode) {
      const fd = originalOpen(file, flags, mode);
      if (flags === 'wx') descriptor = fd;
      return fd;
    });
    t.mock.method(fs, failingMethod, () => { throw expectedError; });
    assert.throws(() => store.create({ name: '不应提交' }), error => error === expectedError);
    assert.deepEqual(store.state, stateBefore);
    assert.equal(fs.readFileSync(store.accountsFile, 'utf8'), before);
    assert.deepEqual(fs.readdirSync(files.directory), ['accounts-v2.json']);
    assert.equal(typeof descriptor, 'number');
    assert.throws(() => fs.fstatSync(descriptor), { code: 'EBADF' });
    t.mock.restoreAll();
    assert.deepEqual(openStore(files).state, stateBefore);
    store.create({ name: '恢复后可提交' });
    assert.equal(openStore(files).state.accounts.length, 2);
  });
}

const corruptFiles = [
  { name: 'accounts-v2.json', invalidSchema: { version: 1, accounts: [] } },
  { name: 'downloads-v1.json', invalidSchema: { downloads: [] } },
  { name: 'preferences-v1.json', invalidSchema: { downloadsPath: '../outside' } },
];

for (const definition of corruptFiles) {
  for (const format of ['invalid JSON', 'invalid schema']) {
    test(`${definition.name}: ${format} is backed up byte-for-byte without overwriting it until a valid operation`, () => {
      const files = fixture();
      const file = path.join(files.directory, definition.name);
      const original = Buffer.from(format === 'invalid JSON' ? '{ broken JSON\r\n中文' : JSON.stringify(definition.invalidSchema));
      fs.writeFileSync(file, original);
      const store = openStore(files);
      assert.deepEqual(store.state, emptyState());
      assert.deepEqual(store.downloads, []);
      assert.equal(store.downloadsPath, files.downloadsPath);
      assert.equal(store.warnings.length, 1);
      const backups = () => fs.readdirSync(files.directory).filter(name => name.startsWith(`${definition.name}.invalid-`));
      assert.equal(backups().length, 1);
      const backup = path.join(files.directory, backups()[0]);
      assert.match(backup, /\.invalid-\d+\.bak$/);
      assert.deepEqual(fs.readFileSync(backup), original);
      assert.ok(store.warnings[0].includes(backup));
      assert.deepEqual(fs.readFileSync(file), original);
      assert.throws(() => store.create({ name: ' ' }), /账号名称/);
      assert.throws(() => store.setDensity('invalid'), /布局密度无效/);
      assert.throws(() => store.setDownloadDirectory('relative/path'), /绝对路径/);
      assert.deepEqual(fs.readFileSync(file), original, 'invalid operations must not replace corrupt data');
      assert.equal(openStore(files).warnings.length, 1, 'a restart must still detect the untouched original');
      assert.deepEqual(fs.readFileSync(file), original);

      if (definition.name === 'accounts-v2.json') store.create({ name: '用户新建账号' });
      else if (definition.name === 'downloads-v1.json') store.saveDownloads();
      else store.setDownloadDirectory(path.join(files.root, 'chosen-downloads'));

      assert.doesNotThrow(() => readJson(file));
      assert.notDeepEqual(fs.readFileSync(file), original);
      for (const name of backups()) assert.deepEqual(fs.readFileSync(path.join(files.directory, name)), original);
      const restarted = openStore(files);
      assert.deepEqual(restarted.warnings, []);
      if (definition.name === 'accounts-v2.json') assert.equal(restarted.state.accounts[0].name, '用户新建账号');
      else if (definition.name === 'downloads-v1.json') assert.deepEqual(restarted.downloads, []);
      else assert.equal(restarted.downloadsPath, path.join(files.root, 'chosen-downloads'));
    });
  }
}

test('download restart changes progressing to interrupted but preserves terminal states and the original file until save', () => {
  const files = fixture();
  const store = openStore(files);
  const owner = store.create({ name: '下载账号' });
  const states = ['progressing', 'completed', 'cancelled', 'interrupted', 'unknown'];
  store.downloads = states.map(state => download(files, owner.id, { state }));
  store.saveDownloads();
  const original = fs.readFileSync(store.downloadsFile, 'utf8');
  assert.equal(store.downloads[0].state, 'progressing');
  const restarted = openStore(files);
  assert.deepEqual(restarted.downloads.map(value => value.state), [
    'interrupted', 'completed', 'cancelled', 'interrupted', 'interrupted',
  ]);
  assert.deepEqual(restarted.downloads.map(value => value.id), store.downloads.map(value => value.id));
  assert.equal(restarted.downloads[0].receivedBytes, 12);
  assert.equal(restarted.downloads[0].totalBytes, 100);
  assert.equal(fs.readFileSync(store.downloadsFile, 'utf8'), original);
  restarted.saveDownloads();
  assert.equal(readJson(store.downloadsFile)[0].state, 'interrupted');
  assert.deepEqual(openStore(files).downloads, restarted.downloads);
});

test('download loading filters invalid IDs and paths, strips unknown fields, and sanitizes metadata', () => {
  const files = fixture();
  const store = openStore(files);
  const owner = store.create({ name: '下载账号' });
  const valid = download(files, owner.id, {
    accountName: '名'.repeat(30), filename: '..\\CON.txt', receivedBytes: -10,
    totalBytes: '42', startedAt: 123, token: 'private-token', cookie: 'private-cookie',
  });
  const raw = [
    valid, null, {}, { ...valid, id: 'dl-invalid' }, { ...valid, accountId: 'demo-01' },
    { ...valid, path: '../outside.txt' }, { ...valid, filename: 42 },
  ];
  fs.writeFileSync(store.downloadsFile, JSON.stringify(raw));
  const restarted = openStore(files);
  assert.equal(restarted.downloads.length, 1);
  assert.deepEqual(restarted.downloads[0], {
    id: valid.id, accountId: owner.id, accountName: '名'.repeat(24), filename: '_CON.txt',
    path: valid.path, state: 'interrupted', receivedBytes: 0, totalBytes: 42, startedAt: '',
    error: '应用关闭时下载尚未完成；请回到原账号网页重新下载。', canResume: false,
  });
});

test('download persistence and loading are capped at 1000 records', () => {
  const files = fixture();
  const store = openStore(files);
  const id = account().id;
  const records = Array.from({ length: 1002 }, () => download(files, id));
  store.downloads = records;
  store.saveDownloads();
  assert.equal(readJson(store.downloadsFile).length, 1000);
  assert.equal(store.downloads.length, 1002, 'saving must not mutate the live list');
  fs.writeFileSync(store.downloadsFile, JSON.stringify(records));
  const restarted = openStore(files);
  assert.equal(restarted.downloads.length, 1000);
  assert.deepEqual(restarted.downloads.map(value => value.id), records.slice(0, 1000).map(value => value.id));
});

test('safeFilename removes Windows and POSIX paths, forbidden characters, and trailing dots or spaces', () => {
  const cases = [
    [undefined, 'download.bin'], [null, 'download.bin'], ['', 'download.bin'],
    ['.', 'download.bin'], ['..', 'download.bin'], ['   ', 'download.bin'],
    ['../../outside.txt', 'outside.txt'], ['..\\..\\outside.txt', 'outside.txt'],
    ['C:\\Users\\someone\\report.txt', 'report.txt'],
    ['\\\\server\\share\\report.txt', 'report.txt'], ['/tmp/../report.txt', 'report.txt'],
    ['report.txt...   ', 'report.txt'], ['a<b>c:d"e|f?g*.txt', 'a_b_c_d_e_f_g_.txt'],
    ['x\x00\x01\x1f.txt', 'x___.txt'], ['报告.final.txt', '报告.final.txt'],
  ];
  for (const [input, expected] of cases) {
    const actual = safeFilename(input);
    assert.equal(actual, expected, String(input));
    assert.equal(safeFilename(actual), actual, 'sanitizing twice must be stable');
    assert.equal(path.win32.basename(actual), actual);
    assert.doesNotMatch(actual, /[<>:"/\\|?*\x00-\x1f]/);
    assert.doesNotMatch(actual, /[. ]$/);
  }
  assert.equal(safeFilename('a'.repeat(300)).length, 160);
});

test('all Windows device filenames are prefixed, including mixed-case names and extensions', () => {
  const devices = [
    'CON', 'PRN', 'AUX', 'NUL',
    ...Array.from({ length: 9 }, (_, index) => `COM${index + 1}`),
    ...Array.from({ length: 9 }, (_, index) => `LPT${index + 1}`),
  ];
  for (const device of devices) {
    assert.equal(safeFilename(device), `_${device}`);
    assert.equal(safeFilename(`${device.toLowerCase()}.txt`), `_${device.toLowerCase()}.txt`);
    assert.equal(safeFilename(`..\\${device}.tar.gz`), `_${device}.tar.gz`);
  }
  assert.equal(safeFilename('cOn.TxT'), '_cOn.TxT');
  for (const name of ['CONSOLE.txt', 'COM0.txt', 'COM10.txt', 'LPT0.txt', 'LPT10.txt']) {
    assert.equal(safeFilename(name), name);
  }
});

test('truncating a long filename must not reintroduce a trailing Windows dot or space', () => {
  for (const separator of ['.', ' ']) {
    const result = safeFilename(`${'a'.repeat(159)}${separator}remaining.txt`);
    assert.ok(result.length <= 160);
    assert.doesNotMatch(result, /[. ]$/, 'truncation must happen before the final trailing-character cleanup');
    assert.equal(safeFilename(result), result);
  }
});

test('uniqueDownloadPath skips existing files and case-insensitive reservations without overwriting either', () => {
  const files = fixture();
  fs.mkdirSync(files.downloadsPath);
  fs.writeFileSync(path.join(files.downloadsPath, 'report.txt'), 'first');
  fs.writeFileSync(path.join(files.downloadsPath, 'report (1).txt'), 'second');
  const reservedPath = path.join(files.downloadsPath, 'REPORT (2).TXT');
  const reserved = new Set([reservedPath.toLocaleLowerCase()]);
  const candidate = uniqueDownloadPath(files.downloadsPath, '../../report.txt', reserved);
  assert.equal(candidate, path.join(files.downloadsPath, 'report (3).txt'));
  assertDirectChild(files.downloadsPath, candidate);
  assert.equal(fs.existsSync(candidate), false, 'allocation itself must not create a partial file');
  assert.equal(fs.readFileSync(path.join(files.downloadsPath, 'report.txt'), 'utf8'), 'first');
  assert.equal(fs.readFileSync(path.join(files.downloadsPath, 'report (1).txt'), 'utf8'), 'second');
  assert.deepEqual([...reserved], [reservedPath.toLocaleLowerCase()]);
});

test('concurrent same-name download allocations stay unique before any file is created', async () => {
  const files = fixture();
  fs.mkdirSync(files.downloadsPath);
  const reserved = new Set();
  const allocated = await Promise.all(Array.from({ length: 32 }, () => Promise.resolve().then(() => {
    const file = uniqueDownloadPath(files.downloadsPath, 'same.tar.gz', reserved);
    reserved.add(file.toLocaleLowerCase());
    return file;
  })));
  assert.equal(new Set(allocated.map(file => file.toLocaleLowerCase())).size, 32);
  assert.equal(allocated[0], path.join(files.downloadsPath, 'same.tar.gz'));
  assert.equal(allocated[1], path.join(files.downloadsPath, 'same.tar (1).gz'));
  assert.equal(allocated[31], path.join(files.downloadsPath, 'same.tar (31).gz'));
  assert.deepEqual(fs.readdirSync(files.downloadsPath), []);
  const noExtension = uniqueDownloadPath(files.downloadsPath, 'README', reserved);
  reserved.add(noExtension.toLocaleLowerCase());
  assert.equal(uniqueDownloadPath(files.downloadsPath, 'README', reserved), path.join(files.downloadsPath, 'README (1)'));
});

test('download allocation reports exhaustion after 10000 occupied names', () => {
  const files = fixture();
  const reserved = new Set(Array.from({ length: 10000 }, (_, index) =>
    path.join(files.downloadsPath, index ? `file (${index}).txt` : 'file.txt').toLocaleLowerCase()));
  assert.throws(() => uniqueDownloadPath(files.downloadsPath, 'file.txt', reserved), /无法分配不重复/);
});

test('download roots persist across restart, reject relative paths, and account subdirectories remain path-safe after rename', () => {
  const files = fixture();
  const store = openStore(files);
  for (const invalid of [undefined, null, 12, '', '.', '..', '../outside', 'relative/downloads']) {
    assert.throws(() => store.setDownloadDirectory(invalid), /绝对路径/);
  }
  assert.equal(fs.existsSync(store.preferencesFile), false);
  const chosen = path.join(files.root, '用户下载');
  store.setDownloadDirectory(chosen);
  assert.equal(fs.statSync(chosen).isDirectory(), true);
  assert.deepEqual(readJson(store.preferencesFile), { downloadsPath: chosen, theme: 'cream' });
  const first = store.create({ name: '..\\outside' });
  const second = store.create({ name: '..\\outside' });
  const accountDirectories = [];
  const reserved = new Set();
  for (const owner of [first, second]) {
    // The controller composes the same directory from a validated account ID, never its display name.
    const id = requireAccountId(store.find(owner.id).id);
    const directory = path.join(store.downloadsPath, id);
    accountDirectories.push(directory);
    assert.equal(path.relative(chosen, directory), id);
    fs.mkdirSync(directory, { recursive: true });
    for (const filename of ['../../escape.txt', '..\\..\\escape.txt', 'C:\\outside\\CON.txt', '/outside/report.txt']) {
      const target = uniqueDownloadPath(directory, filename, reserved);
      assertDirectChild(directory, target);
      reserved.add(target.toLocaleLowerCase());
      fs.writeFileSync(target, owner.id);
    }
    store.update({ id, name: '改名后的账号' });
    assert.equal(path.join(store.downloadsPath, store.find(id).id), directory);
  }
  assert.notEqual(accountDirectories[0], accountDirectories[1]);
  const restarted = openStore(files);
  assert.equal(restarted.downloadsPath, chosen);
  assert.deepEqual(restarted.state.accounts.map(value => path.join(restarted.downloadsPath, value.id)), accountDirectories);
  assert.deepEqual(fs.readdirSync(chosen).sort(), [first.id, second.id].sort());
  for (const directory of accountDirectories) assert.equal(fs.readdirSync(directory).length, 4);
});

test('clampBounds rounds coordinates and clips rectangles to the available content area', () => {
  const content = { width: 800, height: 600 };
  assert.deepEqual(clampBounds({ x: 10.6, y: 20.4, width: 100.6, height: 200.4 }, content), {
    x: 11, y: 20, width: 101, height: 200,
  });
  assert.deepEqual(clampBounds({ x: -100, y: -20, width: 1000, height: 900 }, content), {
    x: 0, y: 0, width: 800, height: 600,
  });
  assert.deepEqual(clampBounds({ x: 790, y: 580, width: 200, height: 100 }, content), {
    x: 790, y: 580, width: 10, height: 20,
  });
  assert.deepEqual(clampBounds({ x: 0, y: 0, width: Number.MAX_VALUE, height: Number.MAX_VALUE }, content), {
    x: 0, y: 0, width: 800, height: 600,
  });
  for (const bounds of [
    { x: 800, y: 0, width: 100, height: 100 }, { x: 0, y: 601, width: 100, height: 100 },
    { x: 0, y: 0, width: -1, height: 100 }, { x: 0, y: 0, width: 100, height: 0 },
    { x: 0, y: 0, width: 8, height: 100 }, { x: 0, y: 0, width: 100, height: 8.49 },
  ]) assert.equal(clampBounds(bounds, content), null);
  assert.deepEqual(clampBounds({ x: 0, y: 0, width: 8.5, height: 8.5 }, content), { x: 0, y: 0, width: 9, height: 9 });
  assert.equal(clampBounds({ x: 0, y: 0, width: 100, height: 100 }, { width: 0, height: 0 }), null);
});

test('clampBounds intersects partly offscreen rectangles instead of moving them into the window', () => {
  const content = { width: 800, height: 600 };
  assert.deepEqual(clampBounds({ x: -10, y: -20, width: 100, height: 100 }, content), { x: 0, y: 0, width: 90, height: 80 });
  assert.equal(clampBounds({ x: -100, y: 10, width: 50, height: 100 }, content), null);
  assert.equal(clampBounds({ x: 10, y: -100, width: 100, height: 50 }, content), null);
});

test('clampBounds rejects every non-finite, missing, or nonnumeric requested coordinate', () => {
  const content = { width: 800, height: 600 };
  for (const input of [null, undefined, {}, false]) assert.equal(clampBounds(input, content), null);
  for (const key of ['x', 'y', 'width', 'height']) {
    for (const value of [NaN, Infinity, -Infinity, undefined, null, '10']) {
      const input = { x: 10, y: 10, width: 100, height: 100, [key]: value };
      assert.equal(clampBounds(input, content), null, `${key}=${String(value)}`);
    }
  }
});

test('clampBounds must reject non-finite content dimensions rather than emit or accept invalid bounds', () => {
  const bounds = { x: 10, y: 10, width: 100, height: 100 };
  for (const key of ['width', 'height']) {
    for (const value of [NaN, Infinity, -Infinity]) {
      const content = { width: 800, height: 600, [key]: value };
      assert.equal(clampBounds(bounds, content), null, `content.${key}=${String(value)}`);
    }
  }
});

test('isWebUrl accepts HTTPS but rejects HTTP and all non-web schemes by default', () => {
  for (const url of ['https://www.doubao.com/chat/', 'https://example.com:8443/path?q=1#fragment', 'HTTPS://EXAMPLE.COM/', 'https://localhost/']) {
    assert.equal(isWebUrl(url), true, url);
  }
  for (const url of [
    undefined, null, '', 'not a URL', '//example.com/path', 'https://',
    'http://example.com/', 'http://localhost/', 'http://127.0.0.1:3000/',
    'file:///C:/Windows/system.ini', 'javascript:alert(1)', 'data:text/html,test',
    'about:blank', 'ftp://example.com/file', 'ws://example.com/', 'wss://example.com/',
  ]) assert.equal(isWebUrl(url), false, String(url));
});

test('explicit local-test mode permits only HTTP localhost or 127.0.0.1 and does not widen other protocols or hosts', () => {
  for (const url of ['http://localhost/', 'http://localhost:3000/test', 'http://127.0.0.1:8080/', 'http://LOCALHOST/']) {
    assert.equal(isWebUrl(url, false), false, url);
    assert.equal(isWebUrl(url, true), true, url);
  }
  for (const url of [
    'http://example.com/', 'http://192.168.1.1/', 'http://0.0.0.0/', 'http://127.0.0.2/',
    'http://[::1]/', 'http://localhost.evil.example/', 'http://127.0.0.1.evil.example/',
    'http://localhost@evil.example/', 'file:///tmp/test.html', 'ftp://localhost/',
    'javascript:alert(1)', 'data:text/plain,test',
  ]) assert.equal(isWebUrl(url, true), false, url);
  assert.equal(isWebUrl('https://example.com/', true), true);
});

test('split view configuration requires two accounts, auto-swaps conflicts, clamps ratio, and cleans up on account removal', () => {
  const files = fixture();
  const store = openStore(files);
  const first = store.create({ name: '主账号' });
  assert.throws(() => store.setSplitConfig({ enabled: true }), /至少需要 2 个账号/);
  assert.equal(fs.existsSync(store.workspaceFile), false);

  const second = store.create({ name: '副账号' });
  const third = store.create({ name: '三号账号' });
  store.setSplitConfig({ enabled: true, ratio: 0.9 });
  assert.equal(store.workspace.splitEnabled, true);
  assert.equal(store.workspace.secondaryAccountId, second.id);
  assert.equal(store.workspace.splitRatio, 0.75);

  // Selecting the secondary account in primary auto-swaps both panes.
  store.select(second.id);
  assert.equal(store.state.selectedAccountId, second.id);
  assert.equal(store.workspace.secondaryAccountId, first.id);

  // Selecting the primary account in secondary also auto-swaps cleanly.
  store.setSecondaryAccount(second.id);
  assert.equal(store.state.selectedAccountId, first.id);
  assert.equal(store.workspace.secondaryAccountId, second.id);

  store.swapSplitAccounts();
  assert.equal(store.state.selectedAccountId, second.id);
  assert.equal(store.workspace.secondaryAccountId, first.id);

  store.setSplitConfig({ ratio: 0.1 });
  assert.equal(store.workspace.splitRatio, 0.25);

  const restarted = openStore(files);
  assert.equal(restarted.workspace.splitEnabled, true);
  assert.equal(restarted.workspace.secondaryAccountId, first.id);
  assert.equal(restarted.workspace.splitRatio, 0.25);

  // Removing the secondary account picks the remaining third account; removing down to 1 disables split.
  restarted.remove(first.id);
  assert.equal(restarted.workspace.splitEnabled, true);
  assert.equal(restarted.workspace.secondaryAccountId, third.id);
  restarted.remove(third.id);
  assert.equal(restarted.workspace.splitEnabled, false);
  assert.equal(restarted.workspace.secondaryAccountId, null);
});

test('per-account startUrl, zoomFactor, maxActiveViews, and windowBounds validate, clamp, and persist cleanly', () => {
  const files = fixture();
  const store = openStore(files);
  const first = store.create({ name: '专属入口' });

  for (const invalid of ['http://www.doubao.com/', 'javascript:alert(1)', 'file:///C:/test', 'not-a-url']) {
    assert.throws(() => store.setAccountStartUrl(first.id, invalid), /https:\/\//);
  }
  store.setAccountStartUrl(first.id, ' https://www.doubao.com/chat/bot-123 ');
  assert.equal(store.getAccountSettings(first.id).startUrl, 'https://www.doubao.com/chat/bot-123');
  store.setAccountZoom(first.id, 2.5);
  assert.equal(store.getAccountSettings(first.id).zoomFactor, 1.5);
  store.setAccountZoom(first.id, 0.3);
  assert.equal(store.getAccountSettings(first.id).zoomFactor, 0.75);

  for (const invalidLimit of [0, 1, 5, 10, '3', NaN]) {
    assert.throws(() => store.setMaxActiveViews(invalidLimit), /后台保活数量/);
  }
  store.setMaxActiveViews(6);
  assert.equal(store.workspace.maxActiveViews, 6);

  assert.throws(() => store.setWindowBounds({ width: 500, height: 500 }), /窗口尺寸/);
  store.setWindowBounds({ x: 120.4, y: 80.6, width: 1500, height: 920, maximized: false });
  const restarted = openStore(files);
  assert.deepEqual(restarted.getAccountSettings(first.id), {
    startUrl: 'https://www.doubao.com/chat/bot-123',
    zoomFactor: 0.75,
  });
  assert.equal(restarted.workspace.maxActiveViews, 6);
  assert.deepEqual(restarted.workspace.windowBounds, { x: 120, y: 81, width: 1500, height: 920, maximized: false });

  // Clearing back to defaults prunes the per-account entry.
  restarted.setAccountStartUrl(first.id, '');
  restarted.setAccountZoom(first.id, 1);
  assert.deepEqual(restarted.workspace.accountSettings, {});
  assert.equal(clampSplitRatio(NaN), 0.5);
  assert.equal(clampZoomFactor(NaN), 1);
  assert.equal(normalizeStartUrl(''), '');
  assert.equal(sanitizeWindowBounds(null), null);
});

test('fitWindowBoundsToDisplays preserves visible positions and rescues off-screen windows after monitor unplug', () => {
  const workAreas = [{ x: 0, y: 0, width: 1920, height: 1040 }];
  const visible = fitWindowBoundsToDisplays({ x: 100, y: 80, width: 1440, height: 960, maximized: false }, workAreas);
  assert.deepEqual(visible, { x: 100, y: 80, width: 1440, height: 960, maximized: false });

  const offscreen = fitWindowBoundsToDisplays({ x: 3200, y: 100, width: 1440, height: 960, maximized: true }, workAreas);
  assert.deepEqual(offscreen, { x: 240, y: 40, width: 1440, height: 960, maximized: true });

  const invalidWorkspace = fixture();
  const file = path.join(invalidWorkspace.directory, 'workspace-v1.json');
  fs.writeFileSync(file, '{ broken workspace json');
  const recovered = openStore(invalidWorkspace);
  assert.deepEqual(recovered.workspace, emptyWorkspace());
  assert.equal(recovered.warnings.length, 1);
  assert.throws(() => sanitizeWorkspace({ version: 2 }), /工作台配置版本/);
});

test('workspace presets save, apply and remove split layouts, survive restart, and reject removed accounts', () => {
  const files = fixture();
  const store = openStore(files);
  const first = store.create({ name: '工作账号' });
  const second = store.create({ name: '个人账号' });
  store.setSplitConfig({ enabled: true, ratio: 0.63 });
  const saved = store.saveWorkspacePreset('双屏工作');
  const preset = saved.presets[0];
  assert.equal(preset.name, '双屏工作');
  assert.equal(preset.primaryAccountId, first.id);
  assert.equal(preset.secondaryAccountId, second.id);
  assert.equal(preset.splitEnabled, true);
  assert.equal(preset.splitRatio, 0.63);

  const applied = store.applyWorkspacePreset(preset.id);
  assert.equal(store.state.selectedAccountId, first.id);
  store.select(second.id);
  store.setSplitConfig({ enabled: false });
  const reapplied = store.applyWorkspacePreset(preset.id);
  assert.equal(store.state.selectedAccountId, first.id);
  assert.equal(applied.splitEnabled, true);
  assert.equal(reapplied.splitEnabled, true);
  assert.equal(applied.splitRatio, 0.63);
  assert.equal(openStore(files).workspace.presets[0].id, preset.id);

  store.remove(first.id);
  assert.throws(() => store.applyWorkspacePreset(preset.id), /预设中的主账号已移除/);
  store.removeWorkspacePreset(preset.id);
  assert.deepEqual(store.workspace.presets, []);
  assert.throws(() => store.removeWorkspacePreset(preset.id), /工作台预设不存在/);
  assert.throws(() => store.saveWorkspacePreset(''), /预设名称/);
  for (let index = 0; index < MAX_WORKSPACE_PRESETS; index++) store.saveWorkspacePreset(`预设 ${index}`);
  assert.throws(() => store.saveWorkspacePreset('超出上限'), /最多保存/);
});

test('automatic backup history captures changed settings, skips volatile workspace touches, restores snapshots and enforces retention', () => {
  const files = fixture();
  const store = openStore(files);
  const account = store.create({ name: '首次账号' });
  assert.deepEqual(store.listAutomaticBackups(), [], 'the first account creation has no prior non-empty profile to preserve');

  store.update({ id: account.id, name: '第二版账号' });
  let backups = store.listAutomaticBackups();
  assert.equal(backups.length, 1);
  assert.equal(backups[0].accounts, 1);
  const firstFile = path.join(store.automaticBackupsDirectory, `${backups[0].id}.json`);
  assert.equal(store.previewBackup(firstFile).digest.length, 64);
  assert.equal(store.readBackup(firstFile).state.accounts[0].name, '首次账号');
  assert.equal(Object.hasOwn(JSON.parse(fs.readFileSync(firstFile, 'utf8')), 'downloads'), false);

  store.markAccountUsed(account.id, '2026-01-01T00:00:00.000Z');
  store.setWindowBounds({ x: 10, y: 10, width: 1200, height: 800, maximized: false });
  assert.equal(store.listAutomaticBackups().length, 1, 'last-used time and window movement do not create noisy history entries');

  store.setTheme('sage');
  backups = store.listAutomaticBackups();
  assert.equal(backups.length, 2);
  assert.equal(store.readBackup(path.join(store.automaticBackupsDirectory, `${backups[0].id}.json`)).preferences.theme, 'cream');
  assert.equal(store.readBackup(path.join(store.automaticBackupsDirectory, `${backups[0].id}.json`)).state.accounts[0].name, '第二版账号');

  for (let index = 0; index < 23; index++) store.update({ id: account.id, name: `账号版本 ${index}` });
  backups = store.listAutomaticBackups();
  assert.equal(backups.length, store.maxAutomaticBackups);
  assert.equal(backups[0].accounts, 1);
  assert.equal(fs.readdirSync(store.automaticBackupsDirectory).length, store.maxAutomaticBackups);
  assert.ok(backups.every(item => /^auto-\d{8}T\d{9}Z-[a-f0-9]{12}$/.test(item.id)));

  const manual = store.createAutomaticBackup({ force: true });
  assert.ok(manual && store.listAutomaticBackups().some(item => item.id === manual.id), 'manual save creates a restorable current snapshot');
  const remaining = store.removeAutomaticBackup(manual.id);
  assert.equal(remaining.some(item => item.id === manual.id), false, 'deletion removes only the validated selected snapshot');
  assert.throws(() => store.removeAutomaticBackup('../accounts-v2'), /标识无效/);
});

test('backup preview and restore validate payload, omit session/download data, and persist all selected settings', () => {
  const files = fixture();
  const store = openStore(files);
  const first = store.create({ name: '备份账号', group: '工作', note: '应随备份恢复' });
  store.setTheme('violet');
  store.setDownloadDirectory(path.join(files.root, '原下载目录'));
  store.saveWorkspacePreset('备份预设');
  const backup = path.join(files.root, 'desk-backup.json');
  store.createBackup(backup);
  const content = fs.readFileSync(backup, 'utf8');
  assert.match(content, /doubao-desk-backup/);
  assert.doesNotMatch(content, /isolation_probe|downloads-v1\.json|sessionStorage/i);
  assert.deepEqual(JSON.parse(content).state, store.state);
  assert.equal(Object.hasOwn(JSON.parse(content), 'cookies'), false);
  assert.equal(Object.hasOwn(JSON.parse(content), 'downloads'), false);
  const preview = store.previewBackup(backup);
  assert.deepEqual({ ...preview, digest: undefined }, { accounts: 1, theme: 'violet', downloadsPath: path.join(files.root, '原下载目录'), presets: 1, digest: undefined });
  assert.match(preview.digest, /^[a-f0-9]{64}$/);

  store.update({ id: first.id, name: '后来修改' });
  store.setTheme('sage');
  store.setDownloadDirectory(path.join(files.root, '后来下载目录'));
  const other = store.create({ name: '后来新增' });
  store.restoreBackup(backup);
  assert.equal(store.find(first.id).name, '备份账号');
  assert.equal(store.state.accounts.some(account => account.id === other.id), false);
  assert.equal(store.theme, 'violet');
  assert.equal(store.downloadsPath, path.join(files.root, '原下载目录'));
  assert.equal(store.workspace.presets[0].name, '备份预设');
  assert.equal(store.downloads.length, 0, 'restore must not import the download history');
  const reopened = openStore(files);
  assert.equal(reopened.find(first.id).name, '备份账号');
  assert.equal(reopened.theme, 'violet');
  assert.equal(reopened.workspace.presets[0].name, '备份预设');

  const badBackup = path.join(files.root, 'bad-backup.json');
  fs.writeFileSync(badBackup, JSON.stringify({ format: 'wrong', version: 1 }));
  const before = fs.readFileSync(store.accountsFile);
  assert.throws(() => store.restoreBackup(badBackup), /格式或版本/);
  assert.deepEqual(fs.readFileSync(store.accountsFile), before);
});

test('cross-directory restore keeps workspace references and the destination download history', () => {
  const files = fixture();
  const source = openStore(files);
  const first = source.create({ name: '工作' });
  const second = source.create({ name: '资料' });
  source.select(second.id);
  source.setSortOrder('recent');
  source.setAccountStartUrl(first.id, 'https://www.doubao.com/chat/');
  source.setAccountZoom(second.id, 1.25);
  source.setSplitConfig({ enabled: true, secondaryAccountId: first.id, ratio: 0.64 });
  source.saveWorkspacePreset('双屏');
  source.downloads = [download(files, second.id, { state: 'completed' })];
  source.saveDownloads();
  const backup = path.join(files.root, 'export.json');
  source.createBackup(backup);
  for (const existing of [false, true]) {
    const targetFiles = fixture();
    const target = openStore(targetFiles);
    if (existing) {
      const local = target.create({ name: '原账号' });
      target.downloads = [download(targetFiles, local.id, { state: 'completed' })];
      target.saveDownloads();
    }
    const history = structuredClone(target.downloads);
    target.restoreBackup(backup);
    for (const store of [target, openStore(targetFiles)]) {
      assert.deepEqual(store.state, source.state);
      assert.deepEqual(store.workspace, source.workspace);
      assert.deepEqual(store.downloads, history);
    }
  }
});

test('restore rolls back existing and newly created files after a failed configuration write', t => {
  const files = fixture();
  const source = openStore(files);
  source.create({ name: '备份账号' });
  source.setTheme('violet');
  source.saveWorkspacePreset('导入布局');
  const backup = path.join(files.root, 'export.json');
  source.createBackup(backup);
  const rename = fs.renameSync;
  let blocked;
  t.mock.method(fs, 'renameSync', (from, to) => {
    if (to === blocked) throw new Error('模拟目标文件被占用');
    return rename(from, to);
  });
  for (const existing of [true, false]) {
    const targetFiles = fixture();
    const target = openStore(targetFiles);
    if (existing) {
      target.create({ name: '本机账号' });
      target.setTheme('sage');
      target.saveWorkspacePreset('本机布局');
    }
    const snapshot = () => ({ state: target.state, workspace: target.workspace, theme: target.theme, downloadsPath: target.downloadsPath });
    const disk = () => {
      const files = [];
      const visit = directory => {
        for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
          const file = path.join(directory, entry.name);
          if (entry.isDirectory()) visit(file);
          else files.push([path.relative(target.directory, file), fs.readFileSync(file)]);
        }
      };
      visit(target.directory);
      return files.sort(([left], [right]) => left.localeCompare(right));
    };
    const before = structuredClone(snapshot());
    const originals = disk();
    for (blocked of [target.preferencesFile, target.workspaceFile]) {
      assert.throws(() => target.restoreBackup(backup), /模拟目标文件被占用/);
      assert.deepEqual(snapshot(), before);
      assert.deepEqual(disk(), originals);
    }
  }
});

test('data-file corruption backups never overwrite earlier evidence and warnings list each copy', () => {
  const files = fixture();
  const source = path.join(files.directory, 'accounts-v2.json');
  fs.writeFileSync(source, '{ invalid state');
  const first = openStore(files);
  const firstBackup = first.warnings[0].match(/已备份到 (.+?)。/)?.[1];
  assert.ok(firstBackup && fs.readFileSync(firstBackup, 'utf8') === '{ invalid state');
  const second = openStore(files);
  const secondBackup = second.warnings[0].match(/已备份到 (.+?)。/)?.[1];
  assert.ok(secondBackup && secondBackup !== firstBackup);
  assert.equal(fs.readFileSync(firstBackup, 'utf8'), '{ invalid state');
  assert.equal(fs.readFileSync(secondBackup, 'utf8'), '{ invalid state');
});

test('removeDownload and clearDownloads protect active downloads and persist atomically', () => {
  const files = fixture();
  const store = openStore(files);
  const owner = store.create({ name: '下载管理' });
  const active = download(files, owner.id, { state: 'progressing', filename: 'active.zip' });
  const done = download(files, owner.id, { state: 'completed', filename: 'done.png' });
  const failed = download(files, owner.id, { state: 'interrupted', filename: 'failed.pdf' });
  const resumable = download(files, owner.id, { state: 'interrupted', filename: 'resumable.zip', canResume: true });
  store.downloads = [active, done, failed, resumable];
  store.saveDownloads();

  assert.throws(() => store.removeDownload(active.id), /结束正在进行或可续传的下载/);
  assert.throws(() => store.removeDownload(resumable.id), /可续传的下载/);
  store.removeDownload(done.id);
  assert.deepEqual(store.downloads.map(item => item.id), [active.id, failed.id, resumable.id]);
  assert.equal(openStore(files).downloads.length, 3);

  const removed = store.clearDownloads(() => true);
  assert.equal(removed, 1);
  assert.deepEqual(store.downloads.map(item => item.id), [active.id, resumable.id]);
  assert.equal(openStore(files).downloads.length, 2);
});
