// Broker activity statement (sectioned CSV): the dated Net Asset Value anchors, net deposits and the open
// positions at the end of the period. shortcut: no trades, so no purchase dates or history of holdings.
export const input = 'text';

const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september',
  'october', 'november', 'december'];
const reason = (message) => ({ reason: message });

function splitLine(line) {
  const cells = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const char = line[i];
    if (quoted) {
      if (char === '"' && line[i + 1] === '"') { cell += '"'; i++; } else if (char === '"') quoted = false;
      else cell += char;
    } else if (char === '"') quoted = true;
    else if (char === ',') { cells.push(cell); cell = ''; } else cell += char;
  }
  cells.push(cell);
  return cells;
}

// Whole minor units from a decimal string, rounded half away from zero; never a float.
function minor(text) {
  const match = /^(-?)(\d+)(?:\.(\d+))?$/.exec((text ?? '').trim());
  if (!match) return null;
  const fraction = (match[3] ?? '').padEnd(3, '0');
  let value = Number(match[2]) * 100 + Number(fraction.slice(0, 2)) + (fraction[2] >= '5' ? 1 : 0);
  if (!Number.isSafeInteger(value)) return null;
  if (match[1]) value = -value;
  return value === 0 ? 0 : value;
}

function isoDate(text) {
  const match = /^([A-Za-z]+) (\d{1,2}), (\d{4})$/.exec(text.trim());
  const month = match ? MONTHS.indexOf(match[1].toLowerCase()) : -1;
  if (month < 0) return null;
  const date = new Date(Date.UTC(Number(match[3]), month, Number(match[2])));
  return date.getUTCMonth() === month && date.getUTCDate() === Number(match[2])
    ? date.toISOString().slice(0, 10) : null;
}

// Open positions by header name, summary lines only. Quantity and prices stay decimal text (fractional
// shares, sub-cent prices); values are whole minor units. Absent section: no positions, not a rejection.
function positionsOf(rows) {
  const header = rows.find((row) => row[0] === 'Open Positions' && row[1] === 'Header');
  if (!header) return [];
  const at = (name) => header.indexOf(name);
  const col = Object.fromEntries(['DataDiscriminator', 'Asset Category', 'Currency', 'Symbol', 'Quantity', 'Cost Price',
    'Cost Basis', 'Close Price', 'Value', 'Unrealized P/L'].map((name) => [name, at(name)]));
  if (Object.values(col).some((index) => index < 0)) return null;
  const positions = [];
  for (const row of rows.filter((r) => r[0] === 'Open Positions' && r[1] === 'Data' && r[col.DataDiscriminator] === 'Summary')) {
    const [value, costBasis, unrealized] = [col.Value, col['Cost Basis'], col['Unrealized P/L']].map((i) => minor(row[i]));
    const decimal = (i) => (/^-?\d+(?:\.\d+)?$/.test((row[i] ?? '').trim()) ? row[i].trim() : null);
    const [quantity, costPrice, closePrice] = [col.Quantity, col['Cost Price'], col['Close Price']].map(decimal);
    const currency = (row[col.Currency] ?? '').trim();
    if (!row[col.Symbol]?.trim() || !/^[A-Z]{3}$/.test(currency) || [value, costBasis, unrealized, quantity, costPrice, closePrice].includes(null)) return null;
    positions.push({ symbol: row[col.Symbol].trim(), kind: row[col['Asset Category']].trim(), currency, quantity, costPrice, closePrice, value, costBasis, unrealized });
  }
  return positions;
}

export function parse(text, _context) {
  if (typeof text !== 'string' || !text.trim()) return reason('Not an activity statement');
  const rows = text.replace(/^﻿/, '').split(/\r?\n/).filter(Boolean).map(splitLine);
  const data = (section) => rows.filter((row) => row[0] === section && row[1] === 'Data');
  const field = (section, name) => data(section).find((row) => row[2] === name)?.[3];
  if (field('Statement', 'Title') !== 'Activity Statement') return reason('Not an activity statement');

  const [startText, endText = startText] = (field('Statement', 'Period') ?? '').split(' - ');
  const from = isoDate(startText);
  const to = isoDate(endText);
  if (!from || !to || from > to) return reason('The statement period could not be read');
  const currency = (field('Account Information', 'Base Currency') ?? '').trim();
  if (!/^[A-Z]{3}$/.test(currency)) return reason('The base currency could not be read');

  const classes = data('Net Asset Value').filter((row) => row.length >= 8);
  const total = classes.find((row) => row[2].trim() === 'Total');
  const prior = total && minor(total[3]);
  const current = total && minor(total[6]);
  if (!total || prior === null || current === null) return reason('The net asset value total is missing');
  const parts = classes.filter((row) => row !== total).map((row) => minor(row[6]));
  if (parts.some((value) => value === null)
    || Math.abs(parts.reduce((sum, value) => sum + value, 0) - current) > parts.length) {
    return reason('Net asset value: the asset classes do not add up to the total');
  }
  const start = field('Change in NAV', 'Starting Value');
  const end = field('Change in NAV', 'Ending Value');
  if ((start !== undefined && Math.abs(minor(start) - prior) > 1)
    || (end !== undefined && Math.abs(minor(end) - current) > 1)) {
    return reason('Net asset value: it does not match the change in NAV section');
  }

  // Net deposits over the period; the section omits the line when it is zero. shortcut: no dates for the
  // individual deposits, so the series times them at the middle of the period.
  const flows = field('Change in NAV', 'Deposits & Withdrawals');
  const netDeposits = flows === undefined ? 0 : minor(flows);
  if (netDeposits === null) return reason('Net asset value: the deposits and withdrawals could not be read');

  const positions = positionsOf(rows);
  if (positions === null) return reason('Open positions: a line could not be read');

  const before = new Date(`${from}T00:00:00Z`);
  before.setUTCDate(before.getUTCDate() - 1);
  return { rows: [], coverage: { from, to }, netDeposits, ...(positions.length ? { positions } : {}), balances: [
    { currency, asOf: before.toISOString().slice(0, 10), amount: prior },
    { currency, asOf: to, amount: current },
  ] };
}
