import test from 'node:test';
import assert from 'node:assert/strict';
import worker from '../worker/index.js';
import { encodeBalanceCalls, decodeBalances, validRequest } from '../worker/crypto.js';
import { emptyConfig, change, configProblem, needsScan, needsPrices, scan, holdingsView, cryptoPoint, idOf }
  from '../src/crypto-holdings.js';
import { createCryptoClient } from '../src/crypto.js';
import { loadSeries } from '../app/series-data.js';

// Synthetic addresses, built so no real address shape sits in the source.
const evm = (digit) => `0x${digit.repeat(40)}`;
const DAY = 86400000;
const word = (n) => BigInt(n).toString(16).padStart(64, '0');

test('Multicall balance calls encode one balanceOf per token and decode success flags and amounts', () => {
  const data = encodeBalanceCalls([evm('a'), evm('b')], evm('c'));
  assert.ok(data.startsWith('0x82ad56cb'));
  assert.equal((data.length - 10) / 64, 2 + 2 + 2 * 6); // head, length, two offsets, two 6-word tuples
  assert.ok(data.includes(`70a08231${'0'.repeat(24)}${'c'.repeat(40)}`));
  // aggregate3 answer: [(true, 32 bytes = 5), (false, empty)]
  const answer = `0x${word(32)}${word(2)}${word(64)}${word(160)}`
    + `${word(1)}${word(64)}${word(32)}${word(5)}`
    + `${word(0)}${word(64)}${word(0)}`;
  assert.deepEqual(decodeBalances(answer, 2), [5n, 0n]);
  assert.throws(() => decodeBalances(answer, 3));
});

test('the Worker accepts only a known kind with an address of the right shape', () => {
  assert.equal(validRequest({ kind: 'ethereum', address: evm('a') }), true);
  assert.equal(validRequest({ kind: 'base', address: '0x1' }), false);
  assert.equal(validRequest({ kind: 'starknet', address: '0x1' }), true);
  assert.equal(validRequest({ kind: 'pool', address: '0x1' }), false);
  assert.equal(validRequest({ kind: 'pool', address: '0x1', pool: '0x2' }), true);
  assert.equal(validRequest({ kind: 'other', address: '0x1' }), false);
});

test('crypto routes need the secret, refuse bad input and never call out for it', async () => {
  const placeholder = 'placeholder-not-real';
  const env = { ACCESS_SECRET: placeholder };
  const post = (path, body, bearer = env.ACCESS_SECRET) => worker.fetch(new Request(`https://fn.test${path}`,
    { method: 'POST', headers: { Authorization: `Bearer ${bearer}` }, body: JSON.stringify(body) }), env);
  const originalFetch = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async () => { calls += 1; return new Response('{}', { status: 500 }); };
  try {
    assert.equal((await post('/crypto/holdings', { kind: 'starknet', address: '0x1' }, 'wrong')).status, 401);
    assert.equal((await post('/crypto/holdings', { kind: 'ethereum', address: '0x1' })).status, 400);
    assert.equal((await post('/crypto/prices', { ids: ['bitcoin'] })).status, 400);
    assert.equal(calls, 0);
    assert.equal((await post('/crypto/holdings', { kind: 'starknet', address: '0x1' })).status, 502);
    assert.equal(calls, 3); // a failing service is tried three times
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('addresses are kept in one spelling and bad ones are refused', () => {
  let config = emptyConfig();
  config = change(config, 'evm', evm('A'), true).config;
  config = change(config, 'starknet', '0x0001f', true).config;
  config = change(config, 'starknet', '0x1F', true).config; // the same address again
  assert.deepEqual(config, { evm: [evm('a')], starknet: ['0x1f'], pools: [], hidden: [] });
  assert.equal(configProblem(config), null);
  assert.match(change(config, 'evm', '0x12', true).error, /40 hex/);
  assert.deepEqual(change(config, 'starknet', '0x1f', false).config.starknet, []);
  assert.match(configProblem({ ...config, pools: ['0x01'] }), /pools/);
});

test('holdings are read monthly or when addresses change, prices daily', () => {
  const config = change(emptyConfig(), 'starknet', '0x1', true).config;
  assert.equal(needsScan(emptyConfig(), null, 0), false);
  assert.equal(needsScan(config, null, 0), true);
  const now = Date.parse('2026-12-08T00:00:00Z');
  const cache = { scannedAt: new Date(now - 29 * DAY).toISOString(), configKey: JSON.stringify([[], ['0x1'], []]),
    rows: [{}], pricedAt: new Date(now - DAY / 2).toISOString() };
  assert.equal(needsScan(config, cache, now), false);
  assert.equal(needsScan(config, { ...cache, scannedAt: new Date(now - 30 * DAY).toISOString() }, now), true);
  assert.equal(needsScan(change(config, 'pools', '0x2', true).config, cache, now), true);
  assert.equal(needsPrices(cache, now), false);
  assert.equal(needsPrices({ ...cache, pricedAt: new Date(now - DAY).toISOString() }, now), true);
});

test('the view drops receipts, hidden tokens, dust and unpriced tokens, and counts a loan as negative', () => {
  const token = (n) => `0x${n}`;
  const cache = { scannedAt: '2026-12-08T00:00:00Z', pricedAt: '2026-12-08T00:00:00Z', failures: [],
    receipts: [idOf('starknet', token('a'))],
    rows: [
      { chain: 'starknet', symbol: 'STRK', contract: token('1'), amount: 100 },
      { chain: 'starknet', symbol: 'vToken', contract: token('0a'), amount: 5 }, // receipt for a Vesu deposit
      { chain: 'starknet', symbol: 'ETH', contract: token('2'), amount: 1, label: 'Vesu Prime, lent' },
      { chain: 'starknet', symbol: 'USDC', contract: token('3'), amount: 50, label: 'Vesu Prime, borrowed', debt: true },
      { chain: 'starknet', symbol: 'DUST', contract: token('4'), amount: 1 },
      { chain: 'starknet', symbol: 'JUNK', contract: token('5'), amount: 1000 },
      { chain: 'base', symbol: 'NOPRICE', contract: evm('b'), amount: 3 },
    ],
    prices: { 'starknet:0x1': 0.05, 'starknet:0xa': 1, 'starknet:0x2': 2000, 'starknet:0x3': 1, 'starknet:0x4': 0.5,
      'starknet:0x5': 1 } };
  const config = { ...emptyConfig(), hidden: ['starknet:0x5'] };
  const view = holdingsView(config, cache);
  assert.deepEqual(view.rows.map(({ symbol, usd }) => [symbol, usd]), [['ETH', 2000], ['STRK', 5], ['USDC', -50]]);
  assert.equal(view.totalUsd, 1955);
  assert.deepEqual([view.hiddenByYou, view.dust, view.unpriced], [1, 1, 1]);
  assert.deepEqual(cryptoPoint(view), { amount: 195500, currency: 'USD', asOf: '2026-12-08', partial: false });
});

test('a failed lookup is kept as a note and makes the total partial; the rest still counts', async () => {
  const config = { ...emptyConfig(), starknet: ['0x1'], pools: ['0x9'] };
  const client = {
    async holdings(kind) {
      if (kind === 'pool') throw Object.assign(new Error('x'), { code: 'not_a_pool' });
      return kind === 'starknet' ? { rows: [{ chain: 'starknet', symbol: 'STRK', contract: '0x1', amount: 100 }], receipts: [] }
        : { rows: [], receipts: [] };
    },
    async prices(ids) { return Object.fromEntries(ids.map((id) => [id, 0.05])); },
  };
  const cache = await scan(config, client, Date.parse('2026-12-08T00:00:00Z'));
  assert.deepEqual(cache.failures, [{ kind: 'pool', pool: '0x9', code: 'not_a_pool' }]);
  const view = holdingsView(config, cache);
  assert.equal(view.totalUsd, 5);
  assert.equal(cryptoPoint(view).partial, true);
  // The next check keeps the pool's last figures when it fails again, and a failed check is retried after a day.
  const staked = { ...cache, rows: [...cache.rows, { chain: 'starknet', symbol: 'STRK', contract: '0x1', amount: 100, label: 'staked',
    job: 'pool 0x1 0x9' }] };
  const again = await scan(config, client, Date.parse('2026-12-09T00:00:00Z'), staked);
  assert.equal(holdingsView(config, again).totalUsd, 10);
  assert.equal(needsScan(config, again, Date.parse('2026-12-10T00:00:00Z')), true);
});

test('the client maps Worker answers to error codes', async () => {
  const answer = (status, body = {}) => async () => new Response(JSON.stringify(body), { status });
  const make = (fetch) => createCryptoClient({ fetch, baseUrl: '.', getSecret: () => 's' });
  await assert.rejects(make(answer(422)).holdings('pool', '0x1', '0x2'), { code: 'not_a_pool' });
  await assert.rejects(make(answer(401)).prices(['starknet:0x1']), { code: 'unauthorized' });
  await assert.rejects(make(async () => { throw new Error('down'); }).prices(['starknet:0x1']), { code: 'offline' });
  assert.deepEqual(await make(answer(200, { prices: { a: 1 } })).prices(['a']), { a: 1 });
});

test('Investments splits the newest broker values and the crypto total, and names what has no rate', async () => {
  const accounts = [{ id: 'b', name: 'Broker A', kind: 'broker' }, { id: 'c', name: 'Broker B', kind: 'broker' }];
  const batches = [
    { id: '1', account: 'b', balances: [{ asOf: '2026-10-31', currency: 'EUR', amount: 100 }, { asOf: '2026-11-30', currency: 'EUR', amount: 300 }] },
    { id: '2', account: 'c', balances: [{ asOf: '2026-11-30', currency: 'XXX', amount: 5 }] },
  ];
  const convert = async ({ amount, currency }) => (currency === 'XXX' ? { unavailable: true } : { amount });
  const { split } = await loadSeries({ accounts, batches, crypto: { amount: 700, currency: 'USD', asOf: '2026-12-08' }, convert,
    displayCurrency: 'EUR', formatAmount: (amount) => String(amount) });
  assert.deepEqual(split.slices.map(({ label, amount }) => [label, amount]), [['Crypto', 700], ['Broker A', 300]]);
  assert.deepEqual(split.missing, ['Broker B']);
});
