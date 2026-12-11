import { fold, line, shares } from './charts.js';

const el = (doc, tag, text) => {
  const node = doc.createElement(tag);
  node.textContent = text;
  return node;
};

export function renderSeries(root, data) {
  const doc = root.ownerDocument;
  const box = root.querySelector('#series-body');
  box.replaceChildren();
  const { slices, missing, cryptoPartial } = data.split ?? { slices: [], missing: [] };
  if (slices.length > 1) box.append(shares(doc, slices, { caption: 'How the investments split, at their newest values' }));
  if (cryptoPartial) box.append(el(doc, 'p', 'Crypto is partial: holdings or prices are incomplete.'));
  if (missing.length) box.append(el(doc, 'p', `Left out of the split, no exchange rate: ${missing.join(', ')}.`));
  if (!data.accounts.length) { box.append(el(doc, 'p', 'No broker accounts yet.')); return; }
  for (const account of data.accounts) {
    box.append(el(doc, 'h3', account.name));
    if (!account.periods.length && !account.notes.length) box.append(el(doc, 'p', 'No statements imported yet.'));
    if (account.holdingSlices.length) {
      box.append(shares(doc, account.holdingSlices, { caption: `${account.name}: holdings on ${account.holdingsAsOf}` }));
    }
    if (account.holdingsMissing.length) {
      box.append(el(doc, 'p', `Left out of the chart, no exchange rate: ${account.holdingsMissing.join(', ')}.`));
    }
    const valued = account.periods.filter(({ endAmount }) => endAmount !== null);
    if (valued.length > 1) { // value at the end of each statement period
      box.append(line(doc, valued.map((period) => ({ label: period.to.slice(2, 7), value: period.endAmount, text: period.end })),
        { caption: `${account.name}: value at the end of each period`, floor: -Infinity }));
    }
    if (account.holdings.length) { // the lists sit behind a drop-down: the chart says it, the list backs it
      const table = doc.createElement('table');
      table.className = 'grid';
      table.append(el(doc, 'caption', `Holdings on ${account.holdingsAsOf}`));
      const head = table.createTHead().insertRow();
      ['Asset', 'Quantity', 'Price', 'Cost', 'Value', 'Gain or loss'].forEach((name, i) => {
        const th = el(doc, 'th', name);
        if (i) th.className = 'num';
        head.append(th);
      });
      const body = table.createTBody();
      for (const h of account.holdings) {
        const row = body.insertRow();
        [h.symbol, h.quantity, h.price, h.cost, h.value, h.gain].forEach((text, i) => {
          const td = row.insertCell();
          td.textContent = text;
          if (i) td.className = 'num';
        });
      }
      const scroll = doc.createElement('div');
      scroll.style.overflowX = 'auto';
      scroll.append(table);
      box.append(fold(doc, `Holdings on ${account.holdingsAsOf} (${account.holdings.length})`, [scroll]));
    }
    const lines = [];
    for (const period of account.periods) {
      lines.push(el(doc, 'h4', `${period.from} to ${period.to}`));
      if (period.start !== null) {
        const parts = [`Start: ${period.start}`];
        if (period.marketChange !== null) {
          parts.push(`Net deposits: ${period.deposits}`, `End: ${period.end}`,
            `Market change: ${period.marketChange}`, `Return for the period: ${period.returnPct}`);
        } else parts.push(`End: ${period.end}`);
        lines.push(el(doc, 'p', parts.join(' | ')));
      }
      if (period.note) lines.push(el(doc, 'p', period.note));
    }
    for (const note of account.notes) lines.push(el(doc, 'p', note));
    for (const gap of account.gaps) lines.push(el(doc, 'p', `No statement covers ${gap.from} to ${gap.to}.`));
    if (lines.length) {
      box.append(fold(doc, `Statement periods (${account.periods.length})`, lines));
    }
  }
}
