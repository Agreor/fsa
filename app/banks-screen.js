import { columns, el, fold, grid, segmented } from './charts.js';
import { codeOf, shownCurrency } from './settings.js';

const SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
let shown = 0; // which account's monthly chart is shown; kept across redraws

// One table for every bank and debit account (a row each, then the total), then one monthly chart for the chosen account.
export function renderBanks(root, data) {
  const doc = root.ownerDocument;
  const box = root.querySelector('#banks-accounts');
  box.replaceChildren();
  if (!data.accounts.length) { box.append(el(doc, 'p', 'No bank accounts yet.')); return; }
  // The table reads left to right: Opening + Cash in - Cash out = Closing. Where the cash went is a second, smaller table.
  const currency = codeOf(data.totals.income) || shownCurrency(); // shown once in the caption, not in every cell
  const bare = (text) => text.replace(/ [A-Z]{3}(?= |$)/g, '');
  const plus = (item, text) => bare(text) + (item.partial ? ' +' : '');
  const early = data.accounts.some(({ closedAsOf }) => closedAsOf); // a Data to column only when some account's data ends before the month does
  const moved = [...data.accounts, data.totals].some((item) => item.amounts.ownMoves); // own-account transfers move the balance but are not cash in or out
  const cells = (name, item, upTo) => [name, bare(item.opening), plus(item, item.cashIn), plus(item, item.cashOut), ...(moved ? [bare(item.ownMoves)] : []), bare(item.closing), ...(early ? [upTo] : [])];
  // The exact integers behind the cells, for checks that read numbers; the text above is what the person sees.
  const balanceFigures = (item) => {
    const f = (at, name, minor) => ({ at, name, minor, partial: item.partial });
    return [f(1, 'opening', item.amounts.opening), f(2, 'cash-in', item.amounts.cashIn), f(3, 'cash-out', item.amounts.cashOut),
      ...(moved ? [f(4, 'own-moves', item.amounts.ownMoves)] : []), f(moved ? 5 : 4, 'closing', item.amounts.closing)];
  };
  const rows = data.accounts.map((account) => ({ figures: balanceFigures(account), cells: cells(account.name, account, account.closedAsOf ?? 'month end') }));
  if (data.accounts.length > 1) rows.push({ figures: balanceFigures(data.totals), cells: cells('All accounts', data.totals, ''), total: true });
  const balanceTable = (grid(doc, ['Account', 'Opening', 'Cash in', 'Cash out', ...(moved ? ['Between your accounts'] : []), 'Closing', ...(early ? ['Data to'] : [])], rows,
    { caption: `Bank accounts, ${data.month}, amounts in ${currency}` }));
  const showOther = [...data.accounts, data.totals].some((item) => item.amounts.other !== 0);
  const split = (name, item) => [name, plus(item, item.spending), plus(item, item.cardPayments), plus(item, item.saved), ...(showOther ? [bare(item.other)] : [])];
  const splitFigures = (item) => [['spending', item.amounts.spending], ['card-payments', item.amounts.cardPayments], ['saved', item.amounts.saved],
    ...(showOther ? [['other', item.amounts.other]] : [])].map(([name, minor], i) => ({ at: i + 1, name, minor, partial: item.partial }));
  const splitRows = data.accounts.map((account) => ({ figures: splitFigures(account), cells: split(account.name, account) }));
  if (data.accounts.length > 1) splitRows.push({ figures: splitFigures(data.totals), cells: split('All accounts', data.totals), total: true });
  const splitTable = (grid(doc, ['Account', 'Spending', 'Card payments', 'Saved', ...(showOther ? ['Other'] : [])], splitRows,
    { caption: `Cash out by use, ${data.month}, amounts in ${currency}` }));
  const off = data.accounts.filter(({ gap, amounts }) => gap !== null && Math.abs(amounts.gap) >= 1);
  const notes = [...data.accounts.filter(({ balances }) => balances.some(({ note, value }) => note || !value)).flatMap(({ name, balances }) =>
    balances.filter(({ note }) => note).map(({ note }) => `${name}: ${note}`)),
  ...(off.length ? [`Opening + Cash in - Cash out is off Closing by ${off.map(({ name, gap }) => `${bare(gap)} (${name})`).join(', ')}. Usually exchange-rate differences on foreign-currency accounts; otherwise a statement may be missing.`] : [])];
  const incomplete = [...data.accounts, data.totals].filter((item) => item.partial && item.note).map((item) => item.note);
  const noteNodes = [...notes, ...incomplete].map((text) => el(doc, 'p', text, 'note'));

  const withTrend = data.accounts.filter(({ id }) => data.trend?.[id]?.length > 1);
  if (withTrend.length) {
    if (shown >= withTrend.length) shown = 0;
    box.append(el(doc, 'h3', 'Cash in and out by month'));
    if (withTrend.length > 1) {
      box.append(segmented(doc, withTrend.map(({ name }, index) => ({ value: index, label: name })), shown,
        (index) => { shown = index; renderBanks(root, data); }, 'Choose an account'));
    }
    const account = withTrend[shown];
    box.append(columns(doc, data.trend[account.id].map((month) => ({ label: SHORT[Number(month.month.slice(5)) - 1], a: month.in, b: month.out,
      text: `${month.month}: cash in ${month.inText}, cash out ${month.outText}` })),
    { aName: 'Cash in', bName: 'Cash out', caption: `${account.name}: cash in and out by month` }));
  }
  // The monthly chart is the overview; the month's tables sit behind drop-downs (open when there is no chart).
  box.append(fold(doc, `Balances, ${data.month}`, [balanceTable, ...noteNodes], { open: !withTrend.length }));
  box.append(fold(doc, 'Where cash out went', [splitTable]));
}
