import { test } from 'node:test';
import assert from 'node:assert/strict';
import { shares, tiles } from '../app/charts.js';

class Node {
  constructor(tag) { this.tag = tag; this.attrs = {}; this.children = []; this.className = ''; this.textContent = ''; this.style = {}; }
  setAttribute(k, v) { this.attrs[k] = v; }
  append(...kids) { this.children.push(...kids); }
}
const doc = { createElement: (t) => new Node(t), createElementNS: (_ns, t) => new Node(t) };
const all = (n) => [n, ...n.children.flatMap(all)];
const rows = (n) => Array.from({ length: n }, (_, i) => ({ label: `C${i}`, amount: 100 - i * 10, text: `${100 - i * 10}` }));

test('any positive spending is a pie, so months never switch form', () => {
  for (const n of [1, 2, 3, 8]) assert.equal(shares(doc, rows(n)).className, 'donut-wrap');
  assert.equal(shares(doc, []).className, 'bars');
  const mixed = [...rows(3), { label: 'Refund', amount: -5, text: '-5' }];
  assert.equal(all(shares(doc, mixed)).filter((n) => n.className === 'donut-name').length, 3);
});

test('six categories show four coloured slices and a grey Other', () => {
  const arcs = all(shares(doc, rows(6))).filter((n) => n.attrs.class?.startsWith('slice '));
  assert.deepEqual(arcs.map((a) => a.attrs.class), ['slice slice-1', 'slice slice-2', 'slice slice-3', 'slice slice-4', 'slice slice-other']);
});

test('legend shares add up to 100 and the folded row shows its money', () => {
  const r = Array.from({ length: 7 }, (_, i) => ({ label: `C${i}`, amount: 1000, text: '10.00 EUR' })); // minor units
  const legend = all(shares(doc, r));
  const pcts = legend.filter((n) => n.tag === 'strong').map((n) => Number(n.textContent.replace('%', '')));
  assert.equal(pcts.reduce((a, b) => a + b, 0), 100);
  assert.equal(legend.filter((n) => n.className === 'donut-value').at(-1).textContent, '30.00 EUR');
});

test('a real Other is not duplicated', () => {
  const r = [...rows(5), { label: 'Other', amount: 5, text: '5' }];
  r.unshift({ label: 'Other', amount: 500, text: '500' });
  const names = all(shares(doc, r)).filter((n) => n.className === 'donut-name').map((n) => n.textContent);
  assert.equal(new Set(names).size, names.length);
});

test('the folded row keeps the thousands separators of the others', () => {
  const r = Array.from({ length: 7 }, (_, i) => ({ label: `C${i}`, amount: 150000, text: '1,500.00 THB' }));
  assert.equal(all(shares(doc, r)).filter((n) => n.className === 'donut-value').at(-1).textContent, '4,500.00 THB');
});

test('tiles take a colour tone from their label, or from an explicit tone', () => {
  const row = tiles(doc, [{ label: 'Cash in', value: '1' }, { label: 'Cash out', value: '2' }, { label: 'Other', value: '3' },
    { label: 'Cash on hand', value: '4', tone: 'hero' }]);
  assert.deepEqual(row.children.map((tile) => tile.className), ['tile tone-good', 'tile tone-warn', 'tile', 'tile tone-hero']);
});
