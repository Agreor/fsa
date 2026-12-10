import test from 'node:test';
import assert from 'node:assert/strict';
import { parse } from '../src/sources/s3.js';
import { validateParsed } from '../src/contracts.js';

const csv = ({ period = 'March 3, 2026 - March 28, 2026', base = 'EUR', prior = '1000.005', cash = '300.5',
  stock = '900.25', total = '1200.75', start = prior, end = total, drop = [] } = {}) => [
  'Statement,Header,Field Name,Field Value',
  'Statement,Data,Title,Activity Statement',
  `Statement,Data,Period,"${period}"`,
  'Account Information,Header,Field Name,Field Value',
  `Account Information,Data,Base Currency,${base}`,
  'Net Asset Value,Header,Asset Class,Prior Total,Current Long,Current Short,Current Total,Change',
  `Net Asset Value,Data,Cash ,0,${cash},0,${cash},0`,
  `Net Asset Value,Data,Stock,0,${stock},0,${stock},0`,
  `Net Asset Value,Data,Total,${prior},${total},0,${total},0`,
  'Change in NAV,Data,Starting Value,' + start,
  'Change in NAV,Data,Ending Value,' + end,
  'Codes,Data,"A, quoted ""code""",x',
].filter((line) => !drop.some((word) => line.includes(word))).join('\r\n');

test('reads the dated net asset value anchors in minor units, rounding half away from zero', () => {
  const result = parse('﻿' + csv(), { account: 'b1' });
  assert.deepEqual(result, { rows: [], coverage: { from: '2026-03-03', to: '2026-03-28' },
    netDeposits: 0, balances: [
    { currency: 'EUR', asOf: '2026-03-02', amount: 100001 },
    { currency: 'EUR', asOf: '2026-03-28', amount: 120075 }] });
  assert.equal(validateParsed(result).reason, undefined);
});

test('the day before a statement that starts on the first of a month, and a one-day period', () => {
  assert.equal(parse(csv({ period: 'March 1, 2026 - March 1, 2026' }), {}).balances[0].asOf, '2026-02-28');
  assert.deepEqual(parse(csv({ period: 'March 5, 2026' }), {}).coverage,
    { from: '2026-03-05', to: '2026-03-05' });
});

test('rejects what is not a usable activity statement', () => {
  for (const [name, input] of [['empty', ''], ['not csv', 'hello'],
    ['bad period', csv({ period: 'Marsh 3, 2026' })],
    ['reversed period', csv({ period: 'March 9, 2026 - March 3, 2026' })],
    ['bad currency', csv({ base: 'EURO' })],
    ['missing total', csv({ drop: ['Data,Total'] })], ['classes do not add up', csv({ stock: '800' })],
    ['change in NAV differs', csv({ end: '1200.00' })], ['cut short', csv().slice(0, 120)]]) {
    assert.equal(typeof parse(input, {}).reason, 'string', name);
  }
  assert.equal(parse(undefined, {}).reason, 'Not an activity statement');
});

test('reads net deposits from the change in NAV section, defaulting to zero', () => {
  const withFlows = (value) => csv().replace('Change in NAV,Data,Ending Value',
    `Change in NAV,Data,Deposits & Withdrawals,${value}\r\nChange in NAV,Data,Ending Value`);
  assert.equal(parse(withFlows('250.004'), {}).netDeposits, 25000);
  assert.equal(parse(withFlows('-100'), {}).netDeposits, -10000);
  assert.equal(typeof parse(withFlows('lots'), {}).reason, 'string');
  assert.equal(parse(csv(), {}).netDeposits, 0);
});

test('reads open positions by header name, summary lines only, and keeps decimals as text', () => {
  const lines = (extra = []) => csv().replace('Net Asset Value,Header', [
    'Open Positions,Header,DataDiscriminator,Asset Category,Currency,Symbol,Quantity,Mult,Cost Price,Cost Basis,Close Price,Value,Unrealized P/L,Code',
    'Open Positions,Data,Summary,Stocks,USD,AAA,2.5,1,10.125,25.31,12.5,31.25,5.94,',
    'Open Positions,Data,Lot,Stocks,USD,AAA,2.5,1,10.125,25.31,12.5,31.25,5.94,',
    'Open Positions,Total,,Stocks,USD,,,,,25.31,,31.25,5.94,',
    ...extra, 'Net Asset Value,Header'].join('\r\n'));
  const result = parse(lines(), {});
  assert.deepEqual(result.positions, [{ symbol: 'AAA', kind: 'Stocks', currency: 'USD', quantity: '2.5',
    costPrice: '10.125', closePrice: '12.5', value: 3125, costBasis: 2531, unrealized: 594 }]);
  assert.deepEqual(validateParsed(result), []);
  assert.equal(parse(csv(), {}).positions, undefined);
  assert.equal(typeof parse(lines(['Open Positions,Data,Summary,Stocks,USD,BBB,x,1,1,1,1,1,1,']), {}).reason, 'string');
});
