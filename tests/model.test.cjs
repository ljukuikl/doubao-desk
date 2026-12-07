const { test } = require('node:test');
const assert = require('node:assert/strict');
const M = require('../model.js');

test('initial state contains six clearly separate mock records', () => {
  const state = M.createInitialState();
  assert.equal(state.accounts.length, 6);
  assert.equal(new Set(state.accounts.map(a => a.id)).size, 6);
  assert.equal(state.accounts.filter(a => a.status === 'ready').length, 4);
  state.accounts[0].name = 'changed';
  assert.equal(M.createInitialState().accounts[0].name, '日常灵感');
});
test('filter by group, name, and note; pinned records come first', () => {
  const state = M.createInitialState();
  assert.equal(M.filterAccounts(state.accounts, '', '工作').length, 3);
  assert.equal(M.filterAccounts(state.accounts, '标题')[0].name, '内容创作');
  assert.equal(M.filterAccounts(state.accounts, '工作', '个人').length, 0);
  assert.equal(M.filterAccounts(state.accounts)[0].id, 'demo-01');
});
test('whitespace search finds all accounts without mutating the source', () => {
  const state = M.createInitialState();
  const original = JSON.stringify(state.accounts);
  assert.equal(M.filterAccounts(state.accounts, '  ').length, 6);
  assert.equal(JSON.stringify(state.accounts), original);
});
test('new mock record is validated and can be edited without changing its ID', () => {
  const initial = M.createInitialState();
  const state = M.upsertAccount(initial, { id: 'new', name: ' 新账号 ', group: '工作', note: 'test', status: 'signin', color: 'sage' });
  assert.equal(state.accounts.length, 7);
  assert.equal(state.accounts.at(-1).name, '新账号');
  const edited = M.upsertAccount(state, { ...state.accounts.at(-1), name: '重命名' });
  assert.equal(edited.accounts.at(-1).id, 'new');
  assert.equal(edited.accounts.length, 7);
  assert.equal(initial.accounts.length, 6);
});
test('blank record names are rejected', () => {
  assert.throws(() => M.upsertAccount(M.createInitialState(), { id: 'x', name: '   ' }));
});
test('deleting a selected account selects an existing record', () => {
  let state = M.createInitialState();
  state = M.removeAccount(state, state.selectedAccountId);
  assert.equal(state.accounts.length, 5);
  assert.equal(state.selectedAccountId, 'demo-02');
  for (const account of [...state.accounts]) state = M.removeAccount(state, account.id);
  assert.equal(state.accounts.length, 0);
  assert.equal(state.selectedAccountId, null);
  assert.equal(M.loadState(M.serializeState(state)).accounts.length, 0);
});
test('invalid or unsupported storage falls back to defaults', () => {
  for (const raw of [null, '', '{bad', 'null', '{"version":2,"accounts":[]}', '{}']) assert.equal(M.loadState(raw).accounts.length, 6);
});
test('storage round-trip preserves mock preferences but strips unknown fields', () => {
  const initial = M.createInitialState();
  initial.accounts[0].cookie = 'must-not-persist';
  initial.token = 'must-not-persist';
  initial.density = 'compact';
  const raw = M.serializeState(initial);
  assert.ok(!raw.includes('must-not-persist'));
  const loaded = M.loadState(raw);
  assert.equal(loaded.density, 'compact');
  assert.equal(loaded.accounts[0].name, '日常灵感');
});
test('storage validates types, deduplicates IDs and repairs selection', () => {
  const state = M.loadState(JSON.stringify({ version: 1, density: 'bad', selectedAccountId: 'missing', accounts: [null, { id: 'a', name: 'one', group: 'unknown', color: 'invalid', status: 'invalid' }, { id: 'a', name: 'duplicate' }, { id: 'b', name: '  ' }] }));
  assert.equal(state.accounts.length, 1);
  assert.equal(state.selectedAccountId, 'a');
  assert.equal(state.accounts[0].group, '常用');
  assert.equal(state.accounts[0].color, 'blue');
  assert.equal(state.density, 'comfortable');
});
test('empty state accepts a new selection and account limit is enforced', () => {
  const empty = { version: 1, accounts: [], selectedAccountId: null, density: 'comfortable' };
  assert.equal(M.upsertAccount(empty, { id: 'first', name: 'First' }).selectedAccountId, 'first');
  const full = { ...empty, accounts: Array.from({ length: 200 }, (_, i) => ({ id: `a${i}`, name: `Name ${i}` })) };
  assert.throws(() => M.upsertAccount(full, { id: 'extra', name: 'extra' }));
  assert.equal(M.upsertAccount(full, { id: 'a0', name: 'edited' }).accounts.length, 200);
});
