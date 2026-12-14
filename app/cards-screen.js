import { el, fold, grid, shares } from './charts.js';
import { codeOf } from './settings.js';

// One table for every credit card, then one pie of the month's charges across all cards.
export function renderCards(root, data) {
  const doc = root.ownerDocument;
  const box = root.querySelector('#cards-list');
  box.replaceChildren();
  if (!data.cards.length) { box.append(el(doc, 'p', 'No credit cards yet.')); return; }
  const rows = data.cards.map((card) => {
    const atLeast = card.partial ? 'at least ' : '';
    const figure = (at, name, minor) => ({ at, name, minor, partial: card.partial });
    return { figures: card.minor ? [figure(1, 'card-charges', card.minor.charges), figure(2, 'card-payments', card.minor.payments)] : [],
      cells: [card.name, atLeast + card.charges, atLeast + card.payments, card.owed ?? 'needs a statement'] };
  });
  const detail = [grid(doc, ['Card', 'Charges this month', 'Payments this month', 'Card debt now'], rows,
    { caption: `Credit cards, ${data.month}` })];
  // Card debt now is the last statement plus what came after it; say which statement, and its figure when it has moved.
  for (const card of data.cards.filter(({ statement }) => statement)) {
    detail.push(el(doc, 'p', `${card.name}: from the ${card.statement.asOf} statement${card.statement.debt !== card.owed ? `, which showed ${card.statement.debt}` : ''}.`, 'note'));
  }
  for (const card of data.cards.filter(({ partial, note }) => partial && note)) detail.push(el(doc, 'p', `${card.name}: ${card.note}`, 'note'));
  const sums = new Map();
  for (const card of data.cards) for (const { category, amount } of card.categories) sums.set(category, (sums.get(category) ?? 0) + amount);
  const slices = [...sums].map(([label, amount]) => ({ label, amount })).sort((a, b) => b.amount - a.amount);
  if (slices.length) {
    const code = codeOf(data.cards[0].charges); // the display currency's code is left off the figures
    const decimals = (data.cards[0].charges.match(/\.(\d+)/)?.[1] ?? '00').length;
    const fmt = (amount) => `${(amount / 10 ** decimals).toFixed(decimals).replace(/\B(?=(\d{3})+(?!\d))/g, ',')}${code ? ` ${code}` : ''}`;
    box.append(shares(doc, slices.map(({ label, amount }) => ({ label, amount, text: fmt(amount) })), { caption: 'Credit card charges by category' }));
  }
  box.append(fold(doc, `Cards this month (${data.cards.length})`, detail, { open: !slices.length })); // no pie: the table is all there is
}
