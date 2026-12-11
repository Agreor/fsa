import { el, fold, tiles, shares } from './charts.js';

const CHAINS = { ethereum: 'Ethereum', arbitrum: 'Arbitrum', base: 'Base', starknet: 'Starknet' };
const FAILED = { offline: 'offline', unauthorized: 'access secret not accepted', unavailable: 'server not set up',
  not_a_pool: 'not a delegation pool', bad_request: 'address not accepted', upstream: 'the service did not answer' };
const shortAddress = (value) => `${value.slice(0, 8)}…${value.slice(-4)}`;
const button = (doc, text, label, className, action) => {
  const node = el(doc, 'button', text, className);
  node.type = 'button';
  node.setAttribute('aria-label', label);
  node.addEventListener('click', action);
  return node;
};

// data: { config, view (holdingsView with valueText per row), totalText, partial, busy, message }; the add form is in index.html.
export function renderCrypto(root, data, handlers) {
  const doc = root.ownerDocument;
  const saved = root.querySelector('#crypto-addresses');
  saved.replaceChildren();
  const entries = [...data.config.evm.map((value) => ['evm', value, 'Ethereum, Arbitrum and Base']),
    ...data.config.starknet.map((value) => ['starknet', value, 'Starknet']),
    ...data.config.pools.map((value) => ['pools', value, 'Starknet delegation pool'])];
  for (const [field, value, what] of entries) {
    const item = el(doc, 'li', `${what}: ${shortAddress(value)} `);
    item.append(button(doc, 'Remove', `Remove ${what} ${value}`, 'danger', () => handlers.onRemove(field, value)));
    saved.append(item);
  }

  root.querySelector('#crypto-setup summary').textContent = entries.length ? `Addresses (${entries.length})` : 'Addresses';
  if (!entries.length) root.querySelector('#crypto-setup').open = true; // nothing to see until one is added
  const body = root.querySelector('#crypto-body');
  body.replaceChildren();
  const refresh = button(doc, data.busy ? 'Checking…' : 'Refresh now', 'Check holdings and prices now', '', handlers.onRefresh);
  refresh.disabled = Boolean(data.busy) || !entries.length;
  body.append(refresh);
  if (!entries.length) { body.append(el(doc, 'p', 'Add a public address to see what it holds. Never enter a private key or seed phrase.', 'note')); return; }
  const { view } = data;
  if (view.scannedAt) {
    body.append(tiles(doc, [{ label: 'Crypto', value: data.totalText ?? (data.partial ? 'unknown' : '-'),
      note: `${data.partial ? 'partial: ' : ''}prices from DefiLlama, ${view.pricedAt?.slice(0, 10) ?? 'not yet'}` }]));
  }
  if (data.byToken.length > 1) body.append(shares(doc, data.byToken, { caption: 'Crypto by token, all chains and positions together' }));
  if (view.rows.length) {
    const wrap = el(doc, 'div', undefined, 'grid-scroll');
    const table = el(doc, 'table', undefined, 'grid');
    table.append(el(doc, 'caption', `Crypto holdings, values in ${data.currency}`));
    const head = el(doc, 'tr');
    ['Token', 'Where', 'Amount', 'Price (USD)', 'Value', ''].forEach((text, index) => {
      const th = el(doc, 'th', text, index >= 2 && index <= 4 ? 'num' : undefined);
      th.setAttribute('scope', 'col');
      head.append(th);
    });
    const thead = el(doc, 'thead'); thead.append(head);
    const tbody = el(doc, 'tbody');
    for (const item of view.rows) {
      const tr = el(doc, 'tr');
      const name = el(doc, 'th', item.symbol); name.setAttribute('scope', 'row');
      tr.append(name, el(doc, 'td', [CHAINS[item.chain], item.label].filter(Boolean).join(', ')),
        el(doc, 'td', String(+item.amount.toPrecision(8)), 'num'), el(doc, 'td', String(+item.price.toPrecision(6)), 'num'),
        el(doc, 'td', item.valueText, 'num'));
      const cell = el(doc, 'td');
      cell.append(button(doc, 'Hide', `Hide ${item.symbol} on ${CHAINS[item.chain]}`, '', () => handlers.onHide(item.id)));
      tr.append(cell);
      tbody.append(tr);
    }
    table.append(thead, tbody);
    wrap.append(table);
    body.append(fold(doc, `Holdings (${view.rows.length})`, [wrap]));
  } else if (view.scannedAt) {
    body.append(el(doc, 'p', 'Nothing worth showing was found at these addresses.'));
  }
  const left = [view.hiddenByYou && `${view.hiddenByYou} hidden by you`, view.dust && `${view.dust} worth under 1 USD`,
    view.unpriced && `${view.unpriced} without a DefiLlama price`].filter(Boolean);
  if (left.length) body.append(el(doc, 'p', `Not shown: ${left.join(', ')}.`, 'note'));
  const said = new Set();
  for (const failure of view.failures) {
    if (said.has(`${failure.kind}:${failure.pool}`)) continue; // the same pool fails once per address
    said.add(`${failure.kind}:${failure.pool}`);
    body.append(el(doc, 'p', `Could not read ${CHAINS[failure.kind] ?? (failure.kind === 'vesu' ? 'Vesu' : 'a delegation pool')}`
      + `${failure.pool ? ` ${shortAddress(failure.pool)}` : ''}: ${FAILED[failure.code] ?? failure.code}. `
      + 'Its figures from the last check stay in; it is tried again tomorrow or with Refresh now.', 'note'));
  }
  if (view.scannedAt) {
    body.append(el(doc, 'p', `Holdings checked ${view.scannedAt.slice(0, 10)}; they are checked again monthly and prices daily when the app opens.`, 'note'));
  }
  if (data.config.hidden.length) {
    const details = el(doc, 'details');
    details.append(el(doc, 'summary', `Hidden tokens (${data.config.hidden.length})`));
    const list = el(doc, 'ul');
    for (const id of data.config.hidden) {
      const item = el(doc, 'li', `${data.symbols?.[id] ?? 'token'} on ${CHAINS[id.split(':')[0]] ?? id.split(':')[0]} (${shortAddress(id.split(':')[1])}) `);
      item.append(button(doc, 'Show again', `Show ${id} again`, '', () => handlers.onUnhide(id)));
      list.append(item);
    }
    details.append(list);
    body.append(details);
  }
}
