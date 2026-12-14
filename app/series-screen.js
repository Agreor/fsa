import { fold, grid, line, shares, tiles } from './charts.js';

const el = (doc, tag, text) => {
  const node = doc.createElement(tag);
  node.textContent = text;
  return node;
};

const card = (doc, ...nodes) => {
  const section = doc.createElement('section'); // each block is its own card
  section.append(...nodes);
  return section;
};

// Overview card (all investments together), then one card per broker account. A chart always has a visible title.
export function renderSeries(root, data) {
  const doc = root.ownerDocument;
  const box = root.querySelector('#series-body');
  box.replaceChildren();
  const split = data.split ?? { slices: [], missing: [] };
  if (split.slices.length > 1) {
    const partial = split.missing.length > 0 || split.cryptoPartial;
    box.append(card(doc, el(doc, 'h3', 'Overview: all your investments'),
      tiles(doc, [{ label: 'Total', value: `${partial ? 'at least ' : ''}${split.totalText}`, note: 'brokers and crypto, at their newest values',
        figure: { name: 'investments-total', minor: split.total, partial } }]),
      el(doc, 'h4', 'Split by account'),
      shares(doc, split.slices, { caption: 'How the investments split, at their newest values' }),
      ...(split.cryptoPartial ? [el(doc, 'p', 'Crypto is partial: holdings or prices are incomplete.')] : []),
      ...(split.missing.length ? [el(doc, 'p', `Left out of the split, no exchange rate: ${split.missing.join(', ')}.`)] : [])));
  }
  if (!data.accounts.length) { box.append(card(doc, el(doc, 'p', 'No broker accounts yet.'))); return; }
  for (const account of data.accounts) {
    const blocks = [el(doc, 'h3', account.name)];
    if (!account.periods.length && !account.notes.length) blocks.push(el(doc, 'p', 'No statements imported yet.'));
    if (account.holdingSlices.length) {
      blocks.push(el(doc, 'h4', `What it holds, on ${account.holdingsAsOf}`),
        shares(doc, account.holdingSlices, { caption: `${account.name}: holdings on ${account.holdingsAsOf}` }));
    }
    if (account.holdingsMissing.length) {
      blocks.push(el(doc, 'p', `Left out of the chart, no exchange rate: ${account.holdingsMissing.join(', ')}.`));
    }
    const valued = account.periods.filter(({ endAmount }) => endAmount !== null);
    const inside = []; // behind the Holdings drop-down: the table, then the value over time
    if (valued.length > 1) { // value at the end of each statement period
      inside.push(el(doc, 'h4', 'Value over time'), line(doc, valued.map((period) => ({ label: period.to.slice(2, 7), value: period.endAmount, text: period.end })),
        { caption: `${account.name}: value at the end of each period`, floor: -Infinity }));
    }
    if (account.holdings.length) {
      inside.unshift(grid(doc, ['Asset', 'Quantity', 'Price', 'Cost', 'Value', 'Gain or loss'],
        account.holdings.map((h) => ({ cells: [h.symbol, h.quantity, h.price, h.cost, h.value, h.gain],
          figures: [{ at: 4, name: 'holding-value', minor: h.valueMinor, ccy: h.currency }] })),
        { caption: `Holdings on ${account.holdingsAsOf}` }));
    }
    if (inside.length) {
      blocks.push(fold(doc, account.holdings.length ? `Holdings on ${account.holdingsAsOf} (${account.holdings.length})` : 'Value over time', inside));
    }
    const lines = [];
    for (const period of account.periods) {
      lines.push(el(doc, 'h4', `${period.from} to ${period.to}`));
      if (period.start !== null) {
        const figs = [`Start: ${period.start}`];
        if (period.marketChange !== null) {
          figs.push(`Net deposits: ${period.deposits}`, `End: ${period.end}`,
            `Market change: ${period.marketChange}`, `Return for the period: ${period.returnPct}`);
        } else figs.push(`End: ${period.end}`);
        lines.push(el(doc, 'p', figs.join(' | ')));
      }
      if (period.note) lines.push(el(doc, 'p', period.note));
    }
    for (const note of account.notes) lines.push(el(doc, 'p', note));
    for (const gap of account.gaps) lines.push(el(doc, 'p', `No statement covers ${gap.from} to ${gap.to}.`));
    if (lines.length) {
      blocks.push(fold(doc, `Statement periods (${account.periods.length})`, lines));
    }
    box.append(card(doc, ...blocks));
  }
}
