const KEY = 'fsa.accounts';
// Reading window.localStorage throws when the browser blocks site data; fall back to memory for the session.
const memory = new Map();
const store = () => { try { return globalThis.localStorage; } catch { return null; } };
export const storage = {
  getItem: (key) => (store() ? store().getItem(key) : memory.get(key) ?? null),
  setItem: (key, value) => { if (store()) store().setItem(key, value); else memory.set(key, String(value)); },
  removeItem: (key) => { if (store()) store().removeItem(key); else memory.delete(key); },
};
export const KINDS = ['bank', 'debit_card', 'credit_card', 'broker', 'cash', 'trips'];
const hintsOf = (value) => {
  const hints = (Array.isArray(value) ? value : typeof value === 'string' ? value.split(',') : [])
    .map((hint) => String(hint).trim()).filter(Boolean);
  return hints.filter((hint, i) => hints.findIndex((item) =>
    item.toLowerCase() === hint.toLowerCase()) === i);
};
export function normaliseAccount(raw) {
  const kind = ({ current: 'bank', savings: 'bank', credit: 'credit_card' })[raw.kind] ?? raw.kind;
  return { id: raw.id, name: raw.name, source: raw.source, kind: KINDS.includes(kind) ? kind : 'bank',
    hints: hintsOf(raw.hints), hintsAreEvidence: raw.hintsAreEvidence === true };
}
export function listAccounts() {
  try {
    const stored = JSON.parse(storage.getItem(KEY) || '[]');
    return Array.isArray(stored) ? stored.filter((item) => item && typeof item === 'object' && item.id)
      .map(normaliseAccount) : [];
  } catch { return []; }
}
export function addAccount(account) {
  const accounts = listAccounts();
  accounts.push(normaliseAccount({ ...account, id: crypto.randomUUID() }));
  storage.setItem(KEY, JSON.stringify(accounts));
  return accounts;
}
// Change an account's name or the words other accounts use for it. Rows, balances and transfers refer to the
// id, so nothing else changes. Only the fields given are touched.
export function editAccount(id, { name, hints, hintsAreEvidence }) {
  const accounts = listAccounts();
  const target = accounts.find((account) => account.id === id);
  if (!target) return { error: 'That account no longer exists.' };
  if (name !== undefined) {
    const label = String(name).trim().slice(0, 60);
    if (!label) return { error: 'Type a name.' };
    if (accounts.some((account) => account.id !== id && account.name.toLowerCase() === label.toLowerCase())) {
      return { error: `An account called "${label}" already exists. Choose another name.` };
    }
    target.name = label;
  }
  if (hints !== undefined) target.hints = hintsOf(hints);
  if (hintsAreEvidence !== undefined) target.hintsAreEvidence = hintsAreEvidence === true;
  storage.setItem(KEY, JSON.stringify(accounts));
  return { accounts };
}
const comparable = (value) => value.normalize('NFD').replace(/[\u0300-\u036f]/g, '')
  .toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
export function sharedHints(accounts) {
  const found = new Map();
  for (const account of accounts) for (const hint of new Set(account.hints.map(comparable).filter(Boolean))) {
    if (!found.has(hint)) found.set(hint, { hint, names: [], ids: new Set() });
    const match = found.get(hint);
    if (!match.ids.has(account.id)) match.names.push(account.name);
    match.ids.add(account.id);
  }
  return [...found.values()].filter((match) => match.ids.size > 1)
    .map(({ hint, names }) => ({ hint, accounts: names }));
}
export function transferAccounts(accounts) {
  return Object.fromEntries(accounts.map(({ id, kind, hints, hintsAreEvidence }) =>
    [id, { kind, hints, hintsAreEvidence }]));
}

// Where a recognised statement can go: the accounts that already use its source, and a name for a new one.
export const KIND_NAMES = { bank: 'Bank', debit_card: 'Debit card', credit_card: 'Credit card', broker: 'Broker',
  cash: 'Cash', trips: 'Trip list' };
export function targetsFor(sourceId, kind, accounts) {
  const label = `${KIND_NAMES[kind] ?? 'Bank'} account`;
  const taken = new Set(accounts.map(({ name }) => name.toLowerCase()));
  let name = label;
  for (let n = 2; taken.has(name.toLowerCase()); n++) name = `${label} ${n}`;
  return { matches: accounts.filter(({ source }) => source === sourceId), newName: name };
}

export function createPreviewRunner({ selection, prepare, save }) {
  let generation = 0;
  let current;
  return {
    get current() { return current; },
    invalidate() { generation++; current = undefined; },
    async preview() {
      const token = ++generation;
      const { accountId, file } = selection();
      current = undefined;
      if (!file || !file.size) return;
      const name = file.name;
      let result;
      try {
        const bytes = new Uint8Array(await file.arrayBuffer());
        result = await prepare({ bytes, name, accountId });
      } catch (error) {
        if (token !== generation) return;
        throw error;
      }
      if (token !== generation) return;
      const preview = { ...result, name, accountId: result.accountId ?? accountId }; // a reader may pick the account
      if (result.status === 'ready') current = preview;
      return preview;
    },
    async save() {
      if (!current) return;
      return save(current);
    },
  };
}
