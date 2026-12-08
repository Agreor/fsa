// Crypto holdings: the reader's public addresses and pools (settings) and the last lookup (a cache that can be rebuilt).
// Prices refresh after a day, holdings after a month or when the addresses change; the Refresh button does both now.

export const SCAN_DAYS = 30;
export const PRICE_DAYS = 1;
export const DUST_USD = 1; // a holding worth less than this is dust and left out
const EVM = /^0x[0-9a-fA-F]{40}$/;
const STARK = /^0x[0-9a-fA-F]{1,64}$/;
const DAY = 86400000;

export const emptyConfig = () => ({ evm: [], starknet: [], pools: [], hidden: [] });

// One spelling per address: EVM in lower case, Starknet as a number without leading zeros.
export function normalise(kind, value) {
  const text = String(value ?? '').trim();
  if (kind === 'evm') return EVM.test(text) ? text.toLowerCase() : null;
  return STARK.test(text) ? `0x${BigInt(text).toString(16)}` : null;
}
export const idOf = (chain, contract) => `${chain}:${normalise(chain === 'starknet' ? 'starknet' : 'evm', contract) ?? String(contract).toLowerCase()}`;

export function configProblem(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return 'crypto settings are not an object';
  for (const [field, kind] of [['evm', 'evm'], ['starknet', 'starknet'], ['pools', 'starknet']]) {
    if (!Array.isArray(value[field]) || value[field].some((item) => normalise(kind, item) !== item)) return `crypto ${field} are not addresses`;
  }
  if (!Array.isArray(value.hidden) || value.hidden.some((item) => typeof item !== 'string')) return 'crypto hidden tokens are not a list';
  return null;
}

// Add or remove an address, pool or hidden token; returns { config } or { error }.
export function change(config, field, value, add) {
  const kind = field === 'evm' ? 'evm' : field === 'hidden' ? null : 'starknet';
  const item = kind ? normalise(kind, value) : String(value);
  if (!item) return { error: field === 'evm' ? 'An Ethereum address is 0x followed by 40 hex characters.' : 'A Starknet address is 0x followed by up to 64 hex characters.' };
  const list = config[field].filter((existing) => existing !== item);
  return { config: { ...config, [field]: add ? [...list, item] : list } };
}

const jobKey = ({ kind, address, pool }) => [kind, address, pool ?? ''].join(' ');
const configKey = (config) => JSON.stringify([config.evm, config.starknet, config.pools]);
const age = (iso, now) => (iso ? now - Date.parse(iso) : Infinity);
// A check with a failed lookup is tried again after a day instead of a month.
export const needsScan = (config, cache, now) => Boolean(config.evm.length || config.starknet.length)
  && (!cache?.scannedAt || cache.configKey !== configKey(config)
    || age(cache.scannedAt, now) >= (cache.failures?.length ? 1 : SCAN_DAYS) * DAY);
export const needsPrices = (cache, now) => Boolean(cache?.rows?.length) && age(cache.pricedAt, now) >= PRICE_DAYS * DAY;

// Every lookup one address needs. A failed lookup keeps its rows from the last check and is noted.
export async function scan(config, client, now, previous = null) {
  const jobs = [
    ...config.evm.flatMap((address) => ['ethereum', 'arbitrum', 'base'].map((kind) => ({ kind, address }))),
    ...config.starknet.flatMap((address) => [{ kind: 'starknet', address }, { kind: 'vesu', address },
      ...config.pools.map((pool) => ({ kind: 'pool', address, pool }))]),
  ];
  const rows = [], receipts = [], failures = [];
  await Promise.all(jobs.map(async (job) => {
    try {
      const found = await client.holdings(job.kind, job.address, job.pool);
      rows.push(...found.rows.map((item) => ({ ...item, address: job.address, job: jobKey(job) })));
      receipts.push(...found.receipts.map((contract) => idOf('starknet', contract)));
    } catch (error) {
      failures.push({ kind: job.kind, pool: job.pool ?? null, code: error.code ?? 'upstream' });
      rows.push(...(previous?.rows ?? []).filter((item) => item.job === jobKey(job)));
    }
  }));
  const cache = { scannedAt: new Date(now).toISOString(), configKey: configKey(config), rows, receipts, failures, prices: {}, pricedAt: null };
  return priceUp(cache, client, now);
}

export async function priceUp(cache, client, now) {
  const ids = [...new Set(cache.rows.map((item) => idOf(item.chain, item.contract)))];
  const prices = {};
  for (let index = 0; index < ids.length; index += 200) Object.assign(prices, await client.prices(ids.slice(index, index + 200)));
  return { ...cache, prices, pricedAt: new Date(now).toISOString() };
}

// What the Investments section shows. A Vesu receipt token is the same money as its Vesu position, so it is dropped.
export function holdingsView(config, cache) {
  const view = { rows: [], totalUsd: 0, hiddenByYou: 0, dust: 0, unpriced: 0, failures: cache?.failures ?? [],
    scannedAt: cache?.scannedAt ?? null, pricedAt: cache?.pricedAt ?? null };
  if (!cache) return view;
  const receipts = new Set(cache.receipts ?? []);
  for (const item of cache.rows) {
    const id = idOf(item.chain, item.contract);
    if (!item.label && item.chain === 'starknet' && receipts.has(id)) continue;
    if (!(item.amount > 0)) continue;
    if (config.hidden.includes(id)) { view.hiddenByYou += 1; continue; }
    const price = cache.prices?.[id];
    if (!Number.isFinite(price)) { view.unpriced += 1; continue; }
    const usd = (item.debt ? -1 : 1) * item.amount * price;
    if (Math.abs(usd) < DUST_USD) { view.dust += 1; continue; }
    view.rows.push({ id, chain: item.chain, symbol: item.symbol, label: item.label ?? null, amount: item.amount, price, usd, debt: Boolean(item.debt) });
    view.totalUsd += usd;
  }
  view.rows.sort((a, b) => b.usd - a.usd);
  return view;
}

// For Investments and net worth: the total in US dollar cents on the price date, partial when a lookup failed.
export function cryptoPoint(view) {
  if (!view.pricedAt || !view.rows.length) return null;
  return { amount: Math.round(view.totalUsd * 100), currency: 'USD', asOf: view.pricedAt.slice(0, 10), partial: view.failures.length > 0 };
}
