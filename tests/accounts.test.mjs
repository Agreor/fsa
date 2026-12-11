import test from 'node:test';
import assert from 'node:assert/strict';
import { addAccount, createPreviewRunner, listAccounts, normaliseAccount, sharedHints,
  transferAccounts } from '../app/accounts.js';
import { createSources, SOURCE_DEFAULTS } from '../app/sources.js';

const storage = () => {
  const values = {};
  globalThis.localStorage = { getItem: (key) => values[key] ?? null,
    setItem: (key, value) => { values[key] = value; } };
  return values;
};

test('account kinds migrate and invalid kinds become bank', () => {
  for (const [old, kind] of [['current', 'bank'], ['savings', 'bank'], ['credit', 'credit_card'],
    ['other', 'bank']]) assert.equal(normaliseAccount({ id: 'a', kind: old }).kind, kind);
});
test('hints parse, trim and deduplicate regardless of case', () => {
  assert.deepEqual(normaliseAccount({ hints: ' alpha, beta,ALPHA, ' }).hints, ['alpha', 'beta']);
  assert.deepEqual(normaliseAccount({ hints: [' X ', 'x', 'Y'] }).hints, ['X', 'Y']);
  assert.deepEqual(normaliseAccount({ hints: '' }).hints, []);
  assert.deepEqual(normaliseAccount({}).hints, []);
});
test('corrupt storage and invalid entries are ignored', () => {
  const values = storage();
  values['fsa.accounts'] = '{';
  assert.deepEqual(listAccounts(), []);
  values['fsa.accounts'] = '{}';
  assert.deepEqual(listAccounts(), []);
  values['fsa.accounts'] = JSON.stringify([null, {}, { name: 'missing' }, { id: 'ok', kind: 'cash' }]);
  assert.deepEqual(listAccounts().map(({ id }) => id), ['ok']);
});
test('shared hints fold case, accents and punctuation, not repeats on one account', () => {
  const account = (id, hints) => ({ id, name: id, hints });
  assert.deepEqual(sharedHints([account('a', ['Élite card', 'ÉLITE-card']),
    account('b', ['elite card'])]), [{ hint: 'elite card', accounts: ['a', 'b'] }]);
  assert.deepEqual(sharedHints([account('a', ['alpha', 'ALPHA'])]), []);
  assert.deepEqual(sharedHints([]), []);
});
test('transfer account map contains only matching fields', () => {
  assert.deepEqual(transferAccounts([{ id: 'a', kind: 'bank', hints: ['alpha'],
    hintsAreEvidence: true }]), { a: { kind: 'bank', hints: ['alpha'], hintsAreEvidence: true } });
});
test('source registry resolves known ids and defaults unknown ids', () => {
  const modules = Object.fromEntries(['s1', 's2', 's3', 's5', 's6', 's7'].map((id) => [id, { parse() {} }]));
  const { sourceModule, defaultsFor } = createSources(modules);
  assert.deepEqual(SOURCE_DEFAULTS, {
    s1: { label: 'S1', kind: 'bank' },
    s2: { label: 'S2', kind: 'debit_card' },
    s3: { label: 'S3', kind: 'broker' },
    s5: { label: 'S5', kind: 'credit_card' },
    s6: { label: 'Trip list', kind: 'trips' },
    s7: { label: 'S7', kind: 'bank' },
  });
  for (const id of ['s1', 's2', 's3', 's5', 's6', 's7']) assert.equal(typeof sourceModule(id).parse, 'function');
  assert.equal(sourceModule('unknown'), undefined);
  assert.equal(sourceModule('constructor'), undefined);
  assert.equal(sourceModule('__proto__'), undefined);
  assert.deepEqual(defaultsFor('unknown'), { kind: 'bank' });
  assert.deepEqual(defaultsFor('s2'), { kind: 'debit_card' });
});
const previewRunner = (prepare, file = { name: 'A.pdf', size: 1,
  arrayBuffer: async () => new ArrayBuffer(0) }, save = async () => 'saved') =>
  createPreviewRunner({ selection: () => ({ accountId: 'a1', file }), prepare, save });

test('a rejected prepare result is returned with its reason and leaves current empty', async () => {
  const runner = previewRunner(async () => ({ status: 'rejected', reason: 'Wrong source' }));
  assert.deepEqual(await runner.preview(), { status: 'rejected', reason: 'Wrong source',
    name: 'A.pdf', accountId: 'a1' });
  assert.equal(runner.current, undefined);
});
test('a superseded preview resolves to undefined and does not clear the newer ready preview',
  async () => {
    const pending = [];
    const runner = previewRunner(() => new Promise((resolve, reject) => pending.push({ resolve,
      reject })));
    const first = runner.preview(), second = runner.preview();
    await Promise.resolve();
    pending[1].resolve({ status: 'ready', parsed: { rows: ['B'] } });
    const newer = await second;
    pending[0].resolve({ status: 'ready', parsed: { rows: ['A'] } });
    assert.equal(await first, undefined);
    assert.equal(runner.current, newer);
  });
test('an empty selection returns undefined', async () => {
  const runner = previewRunner(async () => assert.fail('prepare should not run'),
    { name: 'empty.pdf', size: 0 });
  assert.equal(await runner.preview(), undefined);
});
test('an error from a superseded request is swallowed and from the latest request is thrown',
  async () => {
    const pending = [];
    const runner = previewRunner(() => new Promise((resolve, reject) => pending.push({ resolve,
      reject })));
    const first = runner.preview(), second = runner.preview();
    await Promise.resolve();
    pending[0].reject(new Error('stale'));
    assert.equal(await first, undefined);
    pending[1].reject(new Error('latest'));
    await assert.rejects(second, /latest/);
  });
test('save() after a rejected result does nothing', async () => {
  let saves = 0;
  const runner = previewRunner(async () => ({ status: 'rejected' }), undefined,
    async () => { saves++; });
  await runner.preview();
  await runner.save();
  assert.equal(saves, 0);
});
test('addAccount creates a new id each time', () => {
  storage();
  let serial = 0;
  const original = Object.getOwnPropertyDescriptor(globalThis, 'crypto');
  Object.defineProperty(globalThis, 'crypto', { configurable: true,
    value: { randomUUID: () => `id-${++serial}` } });
  const first = addAccount({ name: 'A', source: 's1' });
  const second = addAccount({ name: 'A', source: 's1' });
  assert.notEqual(first[0].id, second[1].id);
  Object.defineProperty(globalThis, 'crypto', original);
});

test('a reader may choose the account itself, and the preview keeps it for saving', async () => {
  const file = { name: 'a.pdf', size: 3, arrayBuffer: async () => new Uint8Array(3).buffer };
  const saved = [];
  const runner = createPreviewRunner({ selection: () => ({ accountId: 'chosen', file }),
    prepare: async () => ({ status: 'ready', accountId: 'picked-by-reader' }), save: async (preview) => saved.push(preview.accountId) });
  const preview = await runner.preview();
  assert.equal(preview.accountId, 'picked-by-reader');
  await runner.save();
  assert.deepEqual(saved, ['picked-by-reader']);
  const plain = createPreviewRunner({ selection: () => ({ accountId: 'chosen', file }), prepare: async () => ({ status: 'ready' }), save: async () => {} });
  assert.equal((await plain.preview()).accountId, 'chosen');
});

test('editAccount keeps the id, refuses an empty or taken name, and sets the transfer words', async () => {
  const { editAccount } = await import('../app/accounts.js');
  storage();
  const before = addAccount({ name: 'Account S1', source: 's1' });
  addAccount({ name: 'Savings', source: 's2' });
  const id = before.find(({ name }) => name === 'Account S1').id;
  assert.ok(editAccount(id, { name: '  Bangkok Bank ' }).accounts);
  assert.deepEqual(listAccounts().map(({ id: i, name }) => [i === id, name]).filter(([same]) => same), [[true, 'Bangkok Bank']]);
  assert.match(editAccount(id, { name: 'savings' }).error, /already exists/);
  assert.match(editAccount(id, { name: '   ' }).error, /Type a name/);
  assert.match(editAccount('nope', { name: 'X' }).error, /no longer exists/);
  assert.equal(editAccount(id, { name: 'BANGKOK BANK' }).error, undefined); // its own name in another case is fine
  editAccount(id, { hints: 'bkk, BKK, bank ', hintsAreEvidence: true });
  const edited = listAccounts().find((account) => account.id === id);
  assert.deepEqual([edited.name, edited.hints, edited.hintsAreEvidence], ['BANGKOK BANK', ['bkk', 'bank'], true]);
});

test('targetsFor lists the accounts of a source and names a new one without clashing', async () => {
  const { targetsFor } = await import('../app/accounts.js');
  const accounts = [{ id: 'a', name: 'Mexem', source: 's3' }, { id: 'b', name: 'Broker account', source: 's1' }];
  assert.deepEqual(targetsFor('s3', 'broker', accounts), { matches: [accounts[0]], newName: 'Broker account 2' });
  assert.deepEqual(targetsFor('s5', 'credit_card', accounts), { matches: [], newName: 'Credit card account' });
});
