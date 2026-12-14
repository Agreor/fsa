import { groupDigits } from './settings.js';
// Small chart pieces built with the DOM: stat tiles, horizontal bars, paired columns, a segmented choice.
// Geometry is set through the style object (allowed under the page's security policy); colours and
// spacing live in style.css. Every mark also has a title (hover text) and the figures stay as text.
export const el = (doc, tag, text, className) => {
  const node = doc.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (className) node.className = className;
  return node;
};
// Checks read figures, not wording: a node that shows an amount also carries its name and the exact integer in minor units
// (in the display currency unless `ccy` says otherwise). `partial` says the figure is a lower bound.
export function mark(node, name, minor, { ccy, partial } = {}) {
  if (!Number.isSafeInteger(minor)) return node;
  node.setAttribute('data-figure', name);
  node.setAttribute('data-minor', String(minor));
  if (ccy) node.setAttribute('data-ccy', ccy);
  if (partial) node.setAttribute('data-partial', '1');
  return node;
}

// Detail behind a drop-down, closed unless `open`: the chart gives the overview, this backs it up.
export function fold(doc, summary, nodes, { open = false } = {}) {
  const details = el(doc, 'details', undefined, 'fold-inline');
  details.open = open;
  details.setAttribute('data-check', 'fold');
  details.append(el(doc, 'summary', summary), ...nodes);
  return details;
}
const pct = (part, whole) => (whole > 0 ? Math.max(0, Math.min(100, (part * 100) / whole)) : 0);

// tiles: [{ label, value, note?, figure?: { name, minor, partial? } }]
export function tiles(doc, items) {
  const row = el(doc, 'div', undefined, 'tiles');
  for (const { label, value, note, figure } of items) {
    const tile = el(doc, 'div', undefined, 'tile');
    const shown = el(doc, 'strong', value, 'tile-value');
    if (figure) mark(shown, figure.name, figure.minor, { partial: figure.partial });
    tile.append(el(doc, 'span', label, 'tile-label'), shown);
    if (note) tile.append(el(doc, 'span', note, 'tile-note'));
    row.append(tile);
  }
  return row;
}

// rows: [{ label, amount (number, for length), text (value shown at the tip), hint? }]; one hue, biggest first.
export function bars(doc, rows, { caption } = {}) {
  const box = el(doc, 'div', undefined, 'bars');
  if (caption) { box.setAttribute('role', 'group'); box.setAttribute('aria-label', caption); }
  const max = Math.max(0, ...rows.map(({ amount }) => amount));
  for (const row of rows) {
    const line = el(doc, 'div', undefined, 'bar-row');
    line.title = `${row.label}: ${row.text}${row.hint ? ` (${row.hint})` : ''}`;
    const track = el(doc, 'div', undefined, 'bar-track');
    const fill = el(doc, 'div', undefined, 'bar-fill');
    fill.style.width = `${pct(row.amount, max)}%`;
    track.append(fill);
    line.append(el(doc, 'span', row.label, 'bar-label'), track, el(doc, 'span', row.text, 'bar-value'));
    box.append(line);
  }
  return box;
}

// groups: [{ label, a (number), b (number), text }]; a = first series (context), b = second (the focus).
export function columns(doc, groups, { aName, bName, caption }) {
  const wrap = el(doc, 'div', undefined, 'columns-chart');
  const legend = el(doc, 'div', undefined, 'legend');
  for (const [name, className] of [[aName, 'key-a'], [bName, 'key-b']]) {
    const item = el(doc, 'span', undefined, 'legend-item');
    item.append(el(doc, 'span', undefined, `key ${className}`), el(doc, 'span', name));
    legend.append(item);
  }
  wrap.append(legend);
  const max = Math.max(0, ...groups.flatMap(({ a, b }) => [a, b]));
  const plot = el(doc, 'div', undefined, 'columns');
  if (caption) { plot.setAttribute('role', 'group'); plot.setAttribute('aria-label', caption); }
  for (const group of groups) {
    const cell = el(doc, 'div', undefined, 'column-group');
    cell.title = group.text;
    const pair = el(doc, 'div', undefined, 'column-pair');
    for (const [value, className] of [[group.a, 'col-a'], [group.b, 'col-b']]) {
      const col = el(doc, 'div', undefined, `col ${className}`);
      col.style.height = `${pct(value, max)}%`;
      pair.append(col);
    }
    const tag = el(doc, 'span', groups.length > 8 ? group.label.slice(0, 1) : group.label, 'column-label');
    tag.title = group.label;
    cell.append(pair, tag);
    plot.append(cell);
  }
  wrap.append(plot);
  return wrap;
}

const SVG = 'http://www.w3.org/2000/svg';

const COLOURED = 5; // slices with a colour of their own; with more, the tail folds into a grey Other

// Spending by category: always a pie (donut) so every month, range and card looks the same; the tail beyond four folds into Other.
// Only spending counts as a slice; a category that nets to a refund or zero is left out. Bars remain for the case of nothing to split.
export function shares(doc, rows, { caption } = {}) {
  const slices = rows.filter(({ amount }) => amount > 0);
  return slices.length ? donut(doc, slices, { caption }) : bars(doc, rows, { caption });
}

// shortcut: the money text is read back from the first row ("420.00 EUR", or "420.00" in the display currency) for its decimals and code; when it does not parse, the folded row shows a count instead.
function sumText(rows, amount) {
  const m = /^-?[\d,]+(?:\.(\d+))?(?:\s+(\S+))?$/.exec(rows[0].text);
  const decimals = m?.[1]?.length ?? 0;
  if (!m) return null;
  const [whole, fraction] = (amount / 10 ** decimals).toFixed(decimals).split('.'); // amounts are in minor units
  return `${whole.replace(/^(-?)(\d+)$/, (_, sign, digits) => sign + groupDigits(digits))}${fraction ? `.${fraction}` : ''}${m[2] ? ` ${m[2]}` : ''}`;
}

// Whole-number shares that add up to 100 (largest remainder).
function wholeShares(amounts) {
  const total = amounts.reduce((sum, a) => sum + a, 0);
  const exact = amounts.map((a) => (total > 0 ? (a * 100) / total : 0));
  const floors = exact.map(Math.floor);
  let left = Math.round(exact.reduce((sum, v) => sum + v, 0)) - floors.reduce((sum, v) => sum + v, 0);
  exact.map((v, i) => [v - floors[i], i]).sort((x, y) => y[0] - x[0]).forEach(([, i]) => { if (left-- > 0) floors[i] += 1; });
  return floors;
}

function donut(doc, rows, { caption }) {
  const total = rows.reduce((sum, { amount }) => sum + amount, 0);
  const shown = rows.length <= COLOURED ? [...rows] : rows.slice(0, COLOURED - 1);
  const rest = rows.length <= COLOURED ? [] : rows.slice(COLOURED - 1);
  if (rest.length) {
    const amount = rest.reduce((sum, row) => sum + row.amount, 0);
    shown.push({ label: shown.some(({ label }) => label === 'Other') ? 'Everything else' : 'Other', amount,
      text: sumText(rows, amount) ?? `${rest.length} more`, other: true });
  }
  const whole = wholeShares(shown.map(({ amount }) => amount));
  const wrap = el(doc, 'div', undefined, 'donut-wrap');
  const svg = doc.createElementNS(SVG, 'svg');
  svg.setAttribute('viewBox', '0 0 42 42');
  svg.setAttribute('class', 'donut');
  svg.setAttribute('role', 'img');
  if (caption) svg.setAttribute('aria-label', caption);
  const list = el(doc, 'ul', undefined, 'donut-legend');
  let offset = 0; // the ring has a circumference of 100, so a share is its own dash length
  shown.forEach((row, index) => {
    const share = pct(row.amount, total);
    const kind = row.other ? 'slice-other' : `slice-${index + 1}`;
    const dash = Math.max(0, share - (shown.length > 1 ? 0.6 : 0));
    const arc = doc.createElementNS(SVG, 'circle');
    arc.setAttribute('class', `slice ${kind}`);
    arc.setAttribute('cx', '21'); arc.setAttribute('cy', '21'); arc.setAttribute('r', '15.9155');
    arc.setAttribute('stroke-dasharray', `${dash} ${100 - dash}`);
    arc.setAttribute('stroke-dashoffset', String(25 - offset)); // start at the top
    const title = doc.createElementNS(SVG, 'title');
    title.textContent = `${row.label}: ${row.text} (${whole[index]}%)`;
    arc.append(title);
    svg.append(arc);
    offset += share;
    const item = el(doc, 'li');
    mark(item, 'slice', row.amount);
    item.append(el(doc, 'span', undefined, `key ${kind}`), el(doc, 'span', row.label, 'donut-name'),
      el(doc, 'strong', `${whole[index]}%`), el(doc, 'span', row.text, 'donut-value'));
    list.append(item);
  });
  mark(wrap, 'donut-total', total);
  wrap.append(svg, list);
  return wrap;
}

// rows: [{ label, text }]; plain figures where bars would compare unlike things.
export function figures(doc, rows, { caption } = {}) {
  const table = el(doc, 'table', undefined, 'figures');
  if (caption) table.append(el(doc, 'caption', caption));
  const body = el(doc, 'tbody');
  for (const { label, text } of rows) {
    const tr = el(doc, 'tr');
    tr.append(el(doc, 'th', label), el(doc, 'td', text));
    body.append(tr);
  }
  table.append(body);
  return table;
}

// A table with a header row: headers: [text], rows: [{ cells: [text], total?, figures?: [{ at, name, minor, ccy?, partial? }] }]. Scrolls sideways on a narrow screen.
export function grid(doc, headers, rows, { caption } = {}) {
  const wrap = el(doc, 'div', undefined, 'grid-scroll');
  const table = el(doc, 'table', undefined, 'grid');
  if (caption) table.append(el(doc, 'caption', caption));
  const head = el(doc, 'thead'), headRow = el(doc, 'tr');
  headers.forEach((text, index) => { const th = el(doc, 'th', text); th.setAttribute('scope', 'col'); if (index) th.className = 'num'; headRow.append(th); });
  head.append(headRow);
  const body = el(doc, 'tbody');
  for (const { cells, total, figures: marks = [] } of rows) {
    const tr = el(doc, 'tr', undefined, total ? 'grid-total' : undefined);
    tr.setAttribute('data-row', total ? 'total' : 'item');
    cells.forEach((text, index) => {
      const cell = el(doc, index ? 'td' : 'th', text);
      if (index) cell.className = 'num'; else cell.setAttribute('scope', 'row');
      const found = marks.find(({ at }) => at === index);
      if (found) mark(cell, found.name, found.minor, { ccy: found.ccy, partial: found.partial });
      tr.append(cell);
    });
    body.append(tr);
  }
  table.append(head, body);
  wrap.append(table);
  return wrap;
}

// points: [{ label, value (number, percent), text }] oldest first. One line, a dot per month, a zero baseline.
export function line(doc, points, { caption, floor = -100 } = {}) {
  const wrap = el(doc, 'div', undefined, 'line-chart');
  const svg = doc.createElementNS(SVG, 'svg');
  svg.setAttribute('viewBox', '0 0 100 40');
  svg.setAttribute('preserveAspectRatio', 'none');
  svg.setAttribute('class', 'line');
  svg.setAttribute('role', 'img');
  if (caption) svg.setAttribute('aria-label', caption);
  const plotted = points.map(({ value }) => Math.max(floor, value)); // percentages: one tiny-income month must not flatten the rest
  // Percentages sit on a zero baseline; a value line (floor off) is scaled to its own range so a rise is visible.
  const range = floor === -Infinity;
  const low = range ? Math.min(...plotted) * 0.98 : Math.min(0, ...plotted), high = range ? Math.max(...plotted) * 1.02 : Math.max(1, ...plotted);
  const x = (i) => (points.length === 1 ? 50 : 4 + (i * 92) / (points.length - 1));
  const y = (v) => 36 - ((v - low) * 32) / (high - low);
  const base = doc.createElementNS(SVG, 'line');
  base.setAttribute('class', 'line-base');
  for (const [k, v] of [['x1', 0], ['x2', 100], ['y1', y(0)], ['y2', y(0)]]) base.setAttribute(k, String(v));
  if (!range) svg.append(base);
  const path = doc.createElementNS(SVG, 'polyline');
  path.setAttribute('class', 'line-path');
  path.setAttribute('points', plotted.map((value, i) => `${x(i)},${y(value)}`).join(' '));
  svg.append(path);
  wrap.append(svg);
  const labels = el(doc, 'div', undefined, 'line-labels');
  for (const point of points) {
    const label = el(doc, 'span', points.length > 6 ? point.label : `${point.label} ${point.text}`);
    label.title = `${point.label}: ${point.text}`;
    labels.append(label);
  }
  wrap.append(labels);
  return wrap;
}

// options: [{ value, label }]; the chosen one is pressed. onChoose(value).
export function segmented(doc, options, chosen, onChoose, label = 'Choose a range') {
  const row = el(doc, 'div', undefined, 'segmented');
  row.setAttribute('role', 'group');
  row.setAttribute('aria-label', label);
  for (const { value, label } of options) {
    const button = el(doc, 'button', label);
    button.setAttribute('data-choice', String(value));
    button.setAttribute('aria-pressed', String(value === chosen));
    button.addEventListener('click', () => onChoose(value));
    row.append(button);
  }
  return row;
}
