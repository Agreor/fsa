import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fold, grid, mark, segmented, shares, tiles } from '../app/charts.js';
import { renderBanks } from '../app/banks-screen.js';
import { renderCards } from '../app/cards-screen.js';
import { renderSeries } from '../app/series-screen.js';

class Node {
  constructor(tag) { this.tag = tag; this.attrs = {}; this.children = []; this.className = ''; this.textContent = ''; this.style = {}; }
  setAttribute(k, v) { this.attrs[k] = v; }
  append(...kids) { this.children.push(...kids); }
  replaceChildren(...kids) { this.children = kids; }
  addEventListener() {}
}
const doc = { createElement: (t) => new Node(t), createElementNS: (_n, t) => new Node(t) };
const all = (n) => [n, ...n.children.flatMap(all)];
const texts = (n) => all(n).filter((x) => x.textContent).map((x) => x.textContent);
const rootWith = (id) => { const box = new Node('div'); return { box, root: { ownerDocument: doc, querySelector: () => box } }; };

test('grid has a header row, row headers, numeric columns and a marked total row', () => {
  const table = all(grid(doc, ['A', 'B'], [{ cells: ['x', '1'] }, { cells: ['All', '2'], total: true }])).filter((n) => n.tag === 'tr');
  assert.equal(table.length, 3);
  assert.equal(table[1].children[0].tag, 'th');
  assert.equal(table[1].children[1].className, 'num');
  assert.equal(table[2].className, 'grid-total');
});

const item = (over = {}) => ({ cashIn: '0.00 THB', cashOut: '5.00 THB', income: '0.00 THB', transfers: '0.00 THB', cardPayments: '0.00 THB', spending: '5.00 THB', saved: '0.00 THB',
  opening: '10.00 THB', closing: '5.00 THB', change: '-5.00 THB', closedAsOf: null, partial: false,
  other: '0.00 THB', gap: '0.00 THB', ownMoves: '0.00 THB', amounts: { other: 0, gap: 0, ownMoves: 0 }, ...over });
const accountsData = (transfers) => ({ month: '2026-10', trend: {}, totals: item({ transfers }),
  accounts: [{ id: 'a', name: 'Bank A', balances: [{ value: '100.00 THB' }], ...item({ transfers }) },
    { id: 'b', name: 'Bank B', balances: [{ value: '20.00 THB' }, { value: null }], ...item() }] });

test('accounts table: Opening, Cash in, Cash out, Closing, Data to; the split of cash out is its own table', () => {
  const { box, root } = rootWith(); renderBanks(root, accountsData('0.00 THB'));
  const headers = all(box).filter((n) => n.tag === 'th' && n.attrs.scope === 'col').map((n) => n.textContent);
  assert.deepEqual(headers, ['Account', 'Opening', 'Cash in', 'Cash out', 'Closing', 'Account', 'Spending', 'Card payments', 'Saved']);
  assert.ok(texts(box).includes('All accounts'));
  assert.ok(texts(box).includes('Where cash out went'));
  assert.ok(!texts(box).includes('Data to')); // no account ends early
});

test('a Between your accounts column appears when own transfers moved a balance', () => {
  const { box, root } = rootWith();
  const data = accountsData('0.00 THB'); data.accounts[0].amounts = { other: 0, gap: 0, ownMoves: -5000 }; data.accounts[0].ownMoves = '-50.00 THB';
  renderBanks(root, data);
  assert.ok(all(box).some((n) => n.tag === 'th' && n.textContent === 'Between your accounts'));
});

test('an Other column appears only when some cash out is none of spending, card payments or saved', () => {
  const { box, root } = rootWith();
  const data = accountsData('0.00 THB'); data.accounts[0].amounts = { other: 500, gap: 0 }; data.accounts[0].other = '5.00 THB';
  renderBanks(root, data);
  assert.ok(all(box).some((n) => n.tag === 'th' && n.textContent === 'Other'));
});

test('cards table: one row per card, and one pie that adds the cards together', () => {
  const card = (name, amount) => ({ name, charges: `${amount / 100} THB`, payments: '0.00 THB', statement: null, owed: null, partial: false, note: null,
    categories: [{ category: 'Food', amount, value: `${amount / 100} THB` }] });
  const { box, root } = rootWith();
  renderCards(root, { month: '2026-10', cards: [card('Visa', 150000), card('Amex', 250000)] });
  assert.ok(texts(box).includes('Visa') && texts(box).includes('Amex'));
  assert.ok(texts(box).includes('4,000.00 THB')); // 1,500 + 2,500 in the one Food slice
});

test('accounts table shows where the data ends, and says once when opening plus movements is off closing', () => {
  const { box, root } = rootWith();
  const data = accountsData('0.00 THB');
  Object.assign(data.accounts[0], { closedAsOf: '2026-10-26', gap: '0.21 THB', amounts: { other: 0, gap: 21 } });
  renderBanks(root, data);
  assert.ok(texts(box).includes('Data to') && texts(box).includes('2026-10-26') && texts(box).includes('month end'));
  assert.ok(texts(box).some((text) => /off Closing by 0\.21 \(Bank A\)/.test(text)));
  const clean = rootWith(); renderBanks(clean.root, accountsData('0.00 THB'));
  assert.ok(!texts(clean.box).some((text) => /off Closing/.test(text)));
});

test('cards: the statement date is always named, and its figure only when the debt has moved', () => {
  const card = (name, debt, owed) => ({ name, charges: '1.00 THB', payments: '0.00 THB', statement: { asOf: '2026-10-11', debt }, owed, partial: false, note: null, categories: [] });
  const { box, root } = rootWith();
  renderCards(root, { month: '2026-10', cards: [card('Visa', '9.00 THB', '9.00 THB'), card('Amex', '5.00 THB', '8.00 THB')] });
  assert.ok(texts(box).includes('Visa: from the 2026-10-11 statement.'));
  assert.ok(texts(box).includes('Amex: from the 2026-10-11 statement, which showed 5.00 THB.'));
});

test('the chart stays in view and the tables sit behind closed drop-downs; with no chart the table is open', () => {
  const card = (name, categories) => ({ name, charges: '1.00 THB', payments: '0.00 THB', statement: null, owed: '1.00 THB', partial: false, note: null, categories });
  const withPie = rootWith();
  renderCards(withPie.root, { month: '2026-10', cards: [card('Visa', [{ category: 'Food', amount: 100 }])] });
  const folds = (box) => box.children.filter((n) => n.tag === 'details');
  assert.equal(withPie.box.children.some((n) => n.className === 'donut-wrap'), true); // the pie is not inside a fold
  assert.deepEqual(folds(withPie.box).map((n) => n.open), [false]);
  assert.ok(texts(folds(withPie.box)[0]).includes('Visa')); // the table is
  const noPie = rootWith();
  renderCards(noPie.root, { month: '2026-10', cards: [card('Visa', [])] });
  assert.deepEqual(folds(noPie.box).map((n) => n.open), [true]);
  const banks = rootWith();
  renderBanks(banks.root, accountsData('0.00 THB')); // trend is empty: no chart
  assert.deepEqual(folds(banks.box).map((n) => n.open), [true, false]);
  const charted = rootWith();
  const data = accountsData('0.00 THB');
  data.trend = { a: [{ month: '2026-09', in: 1, out: 2, inText: '1', outText: '2' }, { month: '2026-10', in: 1, out: 2, inText: '1', outText: '2' }] };
  renderBanks(charted.root, data);
  assert.deepEqual(folds(charted.box).map((n) => n.open), [false, false]);
});

test('investments: the overview and each broker are separate cards, and every chart has a visible title', () => {
  const { box, root } = rootWith();
  const slice = (label, amount) => ({ label, amount, text: String(amount) });
  const account = { id: 'k', name: 'Mexem', periods: [], gaps: [], notes: [], holdings: [], holdingsAsOf: '2026-10-28',
    holdingSlices: [slice('AAA', 300), slice('BBB', 100)], holdingsMissing: [] };
  renderSeries(root, { accounts: [account], split: { slices: [slice('Mexem', 400), slice('Crypto', 100)], total: 500, totalText: '500 EUR', missing: [] } });
  const cards = box.children.filter((n) => n.tag === 'section');
  assert.equal(cards.length, 2);
  assert.ok(texts(cards[0]).includes('Overview: all your investments') && texts(cards[0]).includes('500 EUR'));
  assert.ok(texts(cards[0]).includes('Split by account'));
  assert.deepEqual(all(cards[0]).filter((n) => n.attrs['data-figure'] === 'investments-total').map((n) => n.attrs['data-minor']), ['500']);
  assert.ok(texts(cards[1]).includes('Mexem') && texts(cards[1]).includes('What it holds, on 2026-10-28'));
  assert.equal(texts(cards[1]).includes('Overview: all your investments'), false);
  const alone = rootWith(); // a single part is no overview
  renderSeries(alone.root, { accounts: [account], split: { slices: [slice('Mexem', 400)], total: 400, totalText: '400 EUR', missing: [] } });
  assert.equal(alone.box.children.filter((n) => n.tag === 'section').length, 1);
});

test('investments: the value-over-time chart sits inside the Holdings drop-down, not in the card itself', () => {
  const { box, root } = rootWith();
  const period = (to, endAmount) => ({ from: '2026-01-01', to, start: null, deposits: null, end: `${endAmount} EUR`, marketChange: null,
    returnPct: null, endAmount, partial: false, note: null });
  const holding = { symbol: 'AAA', quantity: '1', price: '1 EUR', cost: '1 EUR', value: '1 EUR', gain: '0 EUR' };
  const account = { id: 'k', name: 'Mexem', periods: [period('2026-08-31', 100), period('2026-09-30', 120)], gaps: [], notes: [],
    holdings: [holding], holdingsAsOf: '2026-09-30', holdingSlices: [{ label: 'AAA', amount: 120, text: '120' }], holdingsMissing: [] };
  renderSeries(root, { accounts: [account], split: { slices: [], missing: [] } });
  const card = box.children.find((n) => n.tag === 'section');
  const folds = card.children.filter((n) => n.tag === 'details');
  assert.deepEqual(folds.map((n) => n.children[0].textContent), ['Holdings on 2026-09-30 (1)', 'Statement periods (2)']);
  assert.ok(texts(folds[0]).includes('Value over time'));
  assert.equal(card.children.some((n) => n.textContent === 'Value over time'), false);
});

const attr = (n, k) => n.attrs[k];
test('figures carry their exact integer: tiles, table cells, donut slices and the total', () => {
  const tile = all(tiles(doc, [{ label: 'Spending', value: '94.90', figure: { name: 'spending', minor: 9490, partial: true } }, { label: 'Note', value: 'x' }]))
    .filter((n) => attr(n, 'data-figure'));
  assert.deepEqual(tile.map((n) => [attr(n, 'data-figure'), attr(n, 'data-minor'), attr(n, 'data-partial')]), [['spending', '9490', '1']]);
  const cells = all(grid(doc, ['A', 'B', 'C'], [{ cells: ['x', '1.00', '2.00'], figures: [{ at: 1, name: 'opening', minor: 100 }, { at: 2, name: 'closing', minor: 200, ccy: 'THB' }] },
    { cells: ['All', '1.00', '2.00'], total: true }])).filter((n) => attr(n, 'data-figure'));
  assert.deepEqual(cells.map((n) => [attr(n, 'data-figure'), attr(n, 'data-minor'), attr(n, 'data-ccy')]), [['opening', '100', undefined], ['closing', '200', 'THB']]);
  const rowKinds = all(grid(doc, ['A'], [{ cells: ['x'] }, { cells: ['All'], total: true }])).filter((n) => attr(n, 'data-row')).map((n) => attr(n, 'data-row'));
  assert.deepEqual(rowKinds, ['item', 'total']);
  const pie = shares(doc, [{ label: 'A', amount: 300, text: '3.00' }, { label: 'B', amount: 100, text: '1.00' }]);
  assert.equal(attr(pie, 'data-minor'), '400');
  assert.deepEqual(all(pie).filter((n) => attr(n, 'data-figure') === 'slice').map((n) => attr(n, 'data-minor')), ['300', '100']);
  assert.equal(mark(new Node('td'), 'x', 1.5).attrs['data-figure'], undefined); // only whole minor units are marked
});

test('every fold and every segmented choice is a hook', () => {
  assert.equal(attr(fold(doc, 'More', []), 'data-check'), 'fold');
  const row = segmented(doc, [{ value: 'overview', label: 'Overview' }, { value: 'cards', label: 'Cards' }], 'overview', () => {});
  assert.deepEqual(row.children.map((n) => attr(n, 'data-choice')), ['overview', 'cards']);
});
