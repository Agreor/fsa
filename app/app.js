import * as pdfjs from './vendor/pdfjs/pdf.min.mjs';
import { createPdfReader } from './src/pdf-reader.js';
import { createStore, indexedDbBackend } from './src/store.js';
import { createBackup } from './src/backup.js';
import { checkPersistence, lastBackup, recordBackup, safetyNotes, storedPersistence } from './src/safety.js';
import { createTransfers } from './src/transfers.js';
import * as s1 from './src/sources/s1.js';
import * as s2 from './src/sources/s2.js';
import * as s3 from './src/sources/s3.js';
import * as s5 from './src/sources/s5.js';
import { detectImport, savePreview } from './src/import-flow.js';
import { listAccounts, addAccount, editAccount, createPreviewRunner, sharedHints,
  transferAccounts, storage, targetsFor, KIND_NAMES } from './accounts.js';
import { createSources } from './sources.js';
import { createFlow } from './flow.js';
import { createAccessSecret, PDF_PASSWORD_KEY } from './src/access-secret.js';
import { createRateClient } from './src/rates.js';
import { createMonths } from './src/months.js';
import { createCategories, CATEGORIES, UNCATEGORISED } from './src/categories.js';
import { rowIdentity } from './src/contracts.js';
import { createCurrencySetting, convertedHeading, formatAmount, showCurrency } from './settings.js';
import { createLatest, createRatesFlow } from './rates-flow.js';
import { createMonthData, createActions, monthsWithRows } from './month-data.js';
import { renderMonth } from './month-screen.js';
import { loadHome } from './home-data.js';
import { renderHome } from './home-screen.js';
import { createEntries } from './src/entries.js';
import { renderEntries } from './entries-screen.js';
import { loadDashboard } from './dashboard-data.js';
import { renderDashboard } from './dashboard-screen.js';
import { renderSpending } from './spending-screen.js';
import { segmented, tiles } from './charts.js';
import { loadSeries } from './series-data.js';
import { renderSeries } from './series-screen.js';
import { createApprovals, isUnusual } from './src/approvals.js';
import { merchantKey } from './src/merchant.js';
import { loadFlags } from './flags-data.js';
import { createRecurring, recurringKey, recurringLookup } from './src/recurring.js';
import { loadRecurring } from './recurring-data.js';
import { renderReview } from './review-screen.js';
import { matchTrips } from './src/trips.js';
import * as s6 from './src/sources/s6.js';
import * as s7 from './src/sources/s7.js';
import { loadBanks } from './banks-data.js';
import { renderBanks } from './banks-screen.js';
import { loadCards } from './cards-data.js';
import { renderCards } from './cards-screen.js';
import { matchesRefund } from './src/months.js';
import { createBalances } from './src/balances.js';
import { createChecksData, createChecksActions, parseAmount } from './checks-data.js';
import { renderChecks } from './checks-screen.js';
import { renderBackup } from './backup-screen.js';
import { createClassifierClient } from './src/classifier.js';
import { createCryptoClient } from './src/crypto.js';
import { emptyConfig, configProblem, change as changeCrypto, needsScan, needsPrices, scan as scanCrypto, priceUp,
  holdingsView, cryptoPoint, idOf } from './src/crypto-holdings.js';
import { renderCrypto } from './crypto-screen.js';
import { createClassifyFlow } from './classify-data.js';
import { renderClassify } from './classify-screen.js';

const sources = createSources({ s1, s2, s3, s5, s6, s7 });

const reader = createPdfReader({ pdfjs, workerSrc: './vendor/pdfjs/pdf.worker.min.mjs' });
const backend = indexedDbBackend('fsa');
const store = createStore(backend);
const flow = createFlow({ store, savePreview, afterChange: () => applyTrips(), makeTransfers: () => createTransfers({ backend,
  accounts: transferAccounts(listAccounts()) }) });
const $ = (selector) => document.querySelector(selector);
const accessStore = createAccessSecret(storage);
const pdfPassword = createAccessSecret(storage, PDF_PASSWORD_KEY); // opt-in; never part of a backup
const currencySetting = createCurrencySetting(storage);
const rateClient = createRateClient({ fetch: (...args) => fetch(...args), baseUrl: '.',
  getSecret: () => accessStore.get() });
const cryptoClient = createCryptoClient({ fetch: (...args) => fetch(...args), baseUrl: '.', getSecret: () => accessStore.get() });
// Addresses are settings (kept in the backup); the last lookup is a cache, rebuilt when missing.
const CRYPTO_KEY = 'fsa.crypto';
const CRYPTO_CACHE_KEY = 'fsa.crypto-cache';
const readJson = (key) => { try { return JSON.parse(storage.getItem(key)); } catch { return null; } };
const cryptoConfig = () => { const value = readJson(CRYPTO_KEY); return value && !configProblem(value) ? value : emptyConfig(); };
const cryptoCache = () => readJson(CRYPTO_CACHE_KEY);
const ratesFlow = createRatesFlow({ client: rateClient, hasSecret: () => Boolean(accessStore.get()) });
const conversion = createLatest();
const monthRefresh = createLatest();
const makeTransfers = () => createTransfers({ backend, accounts: transferAccounts(listAccounts()) });
const makeCategories = () => {
  const accounts = listAccounts();
  return createCategories({ backend, rowIdentity,
    accountKinds: Object.fromEntries(accounts.map(({ id, kind }) => [id, kind])) });
};
const makeMonths = () => {
  const accounts = listAccounts();
  return createMonths({ backend, accounts: transferAccounts(accounts), categories: createCategories({ backend, rowIdentity,
    accountKinds: Object.fromEntries(accounts.map(({ id, kind }) => [id, kind])) }),
  transfers: makeTransfers(), client: rateClient });
};
const monthData = createMonthData({ listRows: () => store.listRows(), rowIdentity,
  ensureRates: (rows, currency) => ratesFlow.ensure(rows, currency), makeMonths, makeTransfers,
  makeCategories, categoryNames: CATEGORIES, listRoles: () => backend.list('role:'), formatAmount });
const makeBalances = () => createBalances({ backend });
const checksData = createChecksData({ listAccounts, listBatches: () => store.listBatches(),
  listRows: () => store.listRows(), makeBalances, formatAmount });
const checksRefresh = createLatest();
let checksError = '';
async function refreshChecks() {
  const ticket = checksRefresh.next();
  try {
    const data = await checksData.load();
    if (!checksRefresh.isCurrent(ticket)) return;
    const actions = createChecksActions({ makeBalances, refresh: () => { refreshChecks(); refreshMonth(); },
      report(message) { checksError = message; $('#checks-status').textContent = message; } });
    const clear = (run) => (...args) => { checksError = ''; return run(...args); };
    renderChecks($('[data-region="checks"]'), data, { onSetOpening: clear(actions.setOpening),
      onUseSuggestion: clear(actions.useSuggestion), onClear: clear(actions.clearOpening) });
    $('#checks-status').textContent = checksError;
  } catch (error) {
    if (checksRefresh.isCurrent(ticket)) {
      $('#checks-status').textContent = `Could not load statement checks: ${error.message}`;
    }
  }
}
let selectedMonth = null;
$('#currency').value = currencySetting.get();
showCurrency($('#currency').value);
$('#converted-heading').textContent = convertedHeading($('#currency').value);
$('#secret-status').textContent = accessStore.get() ? 'Secret saved on this device.' : 'No secret saved.';
$('#save-secret').addEventListener('click', () => {
  const value = $('#secret').value;
  if (!value.trim()) { $('#secret-status').textContent = 'Type the secret first.'; return; }
  accessStore.set(value); $('#secret').value = '';
  $('#secret-status').textContent = accessStore.get() ? 'Secret saved on this device.' : 'No secret saved.';
  if (prepared?.status === 'ready') updateConverted(prepared.parsed.rows);
  refreshMonth();
});
$('#clear-secret').addEventListener('click', () => {
  accessStore.clear(); $('#secret').value = ''; $('#secret-status').textContent = 'No secret saved.';
  if (prepared?.status === 'ready') updateConverted(prepared.parsed.rows);
  refreshMonth();
});
$('#currency').addEventListener('change', (event) => {
  conversion.next();
  const currency = currencySetting.set(event.currentTarget.value);
  showCurrency(currency);
  if (prepared?.status === 'ready') updateConverted(prepared.parsed.rows);
  refreshMonth();
});
const accountSelect = $('#account-select');
let prepared;
let askPassword;
let batches = [];
let lastActionError = '';
const saveButton = $('#save');
saveButton.disabled = true;
// Text recognition for statements that are pictures. The engine is large, so it loads on first use
// and is released after each import.
let ocrWorker = null;
const ocr = {
  makeCanvas: (width, height) => Object.assign(document.createElement('canvas'), { width, height }),
  async recognise(canvas, { whitelist, psm }) {
    if (!ocrWorker) {
      const { default: { createWorker } } = await import('./vendor/ocr/tesseract.esm.min.js');
      ocrWorker = await createWorker('eng', 1, { workerPath: './vendor/ocr/worker.min.js', corePath: './vendor/ocr/',
        langPath: './vendor/ocr/', workerBlobURL: false });
    }
    await ocrWorker.setParameters({ tessedit_char_whitelist: whitelist, tessedit_pageseg_mode: psm === 'line' ? '7' : '6' });
    return (await ocrWorker.recognize(canvas)).data.text.trim();
  },
  onProgress: (done, total) => { $('#message').textContent = `Reading the picture: ${done} of ${total}`; },
};
// The account trip statements are saved to: the first one of its kind, made on first use.
const tripAccount = () => {
  const found = listAccounts().find(({ kind }) => kind === 'trips');
  if (found) return found;
  const accounts = addAccount({ name: 'Trips', source: 's6', kind: 'trips' });
  renderAccounts();
  return accounts.at(-1);
};
const releaseOcr = async () => { const worker = ocrWorker; ocrWorker = null; try { await worker?.terminate(); } catch { /* already gone */ } };
const previewRunner = createPreviewRunner({
  selection: () => ({ file: $('#file').files[0] }),
  prepare: async ({ bytes, name }) => {
    const candidates = sources.ids.map((id) => ({ id, source: sources.sourceModule(id) }));
    try {
      const found = await detectImport({ bytes, name, candidates, reader, askPassword, ocr });
      if (found.status === 'rejected' && found.code === 'no_text') {
        return { ...found, reason: 'This PDF is a picture and could not be read as a trip statement.' };
      }
      return found.sourceId === 's6' ? { ...found, accountId: tripAccount().id } : found; // trips need no choice
    } finally { await releaseOcr(); }
  },
  save: (preview) => flow.save(preview),
});
function invalidatePreview() {
  conversion.next();
  previewRunner.invalidate(); prepared = undefined; saveButton.disabled = true; $('#preview').hidden = true;
}
$('#file').addEventListener('change', invalidatePreview);

const accountById = (id) => listAccounts().find((account) => account.id === id);
// The account being edited, shown in the form; the form is hidden until an import has made one.
function fillAccountForm() {
  const account = accountById(accountSelect.value);
  $('#rename-input').value = account?.name ?? '';
  $('#hints-input').value = account?.hints.join(', ') ?? '';
  $('#evidence-input').checked = account?.hintsAreEvidence ?? false;
}
function renderAccounts(keep) {
  const accounts = listAccounts();
  accountSelect.replaceChildren(...accounts.map(({ id, name }) => Object.assign(
    document.createElement('option'), { value: id, textContent: name })));
  if (keep && accounts.some(({ id }) => id === keep)) accountSelect.value = keep;
  $('#account-edit').hidden = !accounts.length;
  $('#no-accounts').hidden = accounts.length > 0;
  fillAccountForm();
}
accountSelect.addEventListener('change', fillAccountForm);
$('#account-edit').addEventListener('submit', (event) => {
  event.preventDefault();
  const id = accountSelect.value;
  const result = editAccount(id, { name: $('#rename-input').value, hints: $('#hints-input').value,
    hintsAreEvidence: $('#evidence-input').checked });
  if (result.error) { $('#account-warning').textContent = result.error; return; }
  const warnings = sharedHints(result.accounts).map(({ hint, accounts: names }) =>
    `Two accounts share the word "${hint}": ${names.join(', ')}. Transfers may pair with the wrong one.`);
  $('#account-warning').textContent = ['Saved.', ...warnings].join(' ');
  renderAccounts(id);
  refreshChecks(); refreshSeries(); refreshBatches();
});
const batchLabel = (batch) => {
  const account = listAccounts().find(({ id }) => id === batch.account)?.name ?? 'Account';
  return batch.coverage ? `${account}, ${batch.coverage.from} to ${batch.coverage.to}` : account;
};
function renderBatches() {
  const list = $('#batches');
  list.replaceChildren(...batches.map((batch) => {
    const li = document.createElement('li');
    const label = document.createElement('label');
    const box = document.createElement('input');
    box.type = 'checkbox'; box.value = batch.id;
    label.append(box, ` ${batchLabel(batch)}`);
    li.append(label);
    return li;
  }));
  $('#undo-batches').hidden = $('#undo-help').hidden = !batches.length;
  $('#saved-title').textContent = batches.length ? `Saved imports (${batches.length})` : 'Saved imports';
}
$('#undo-batches').addEventListener('click', async () => {
  const ids = [...document.querySelectorAll('#batches input:checked')].map((box) => box.value);
  if (!ids.length) { $('#message').textContent = 'Tick the imports to undo first.'; return; }
  $('#message').textContent = '';
  try {
    for (const id of ids) {
      const result = await flow.undo(id);
      if (result.reconcileError) $('#message').textContent = `Saved, but transfer matching failed: ${result.reconcileError}`;
    }
  } catch (error) {
    $('#message').textContent = `Could not undo the import: ${error.message}`;
  } finally {
    await Promise.allSettled([refreshBatches(), refreshMonth(), refreshChecks()]);
  }
});
async function refreshBatches() { batches = await store.listBatches(); renderBatches(); }
// Rates must cover the month end that Home and Banks convert balances at, not just the row dates.
const monthEndRow = (month) => {
  if (!month) return [];
  const [year, number] = month.split('-').map(Number);
  return [{ date: new Date(Date.UTC(year, number, 0)).toISOString().slice(0, 10), currency: '-' }];
};
const entries = createEntries({ backend });
const entriesForm = $('#entry-form');
const today = new Date().toISOString().slice(0, 10);
entriesForm.elements.asOf.value = today;
entriesForm.elements.asOf.max = today;
async function refreshEntries() {
  try {
    const items = (await entries.list()).map((entry) => ({ name: entry.name, asOf: entry.asOf,
      label: `${entry.name} (${entry.kind}): ${formatAmount(entry.amount, entry.currency)}`
        + ` as of ${entry.asOf}`
        + (entry.payoutAge === null ? '' : `, payout age ${entry.payoutAge}`) }));
    renderEntries($('[data-entries-screen]'), items, { async onRemove(name, asOf) {
      await entries.remove(name, asOf);
      refreshEntries(); refreshHome();
    } });
    $('#entries-status').textContent = '';
  } catch (error) { $('#entries-status').textContent = `Could not load entries: ${error.message}`; }
}
entriesForm.addEventListener('input', () => { $('#entries-status').textContent = ''; });
entriesForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  const form = entriesForm.elements;
  const amount = parseAmount(form.amount.value);
  try {
    if (amount === null) throw new TypeError('enter a number with up to two decimals, like 1234.56');
    if (form.asOf.value > today) throw new TypeError('the date cannot be in the future');
    const replaced = (await entries.list()).some((entry) => entry.name === form.name.value.trim() && entry.asOf === form.asOf.value);
    await entries.add({ name: form.name.value, kind: form.kind.value, amount,
      currency: form.currency.value.trim().toUpperCase(), asOf: form.asOf.value,
      payoutAge: form.payoutAge.value === '' ? null : Number(form.payoutAge.value) });
    form.name.value = ''; form.amount.value = ''; form.payoutAge.value = '';
    await refreshEntries();
    $('#entries-status').textContent = replaced ? 'Saved, replacing the earlier value for this date.' : 'Saved.';
    refreshHome();
  } catch (error) { $('#entries-status').textContent = `Could not save: ${error.message}`; }
});
let cryptoBusy = false;
async function renderCryptoSection() {
  const config = cryptoConfig();
  const view = holdingsView(config, cryptoCache());
  const displayCurrency = $('#currency').value;
  const symbols = Object.fromEntries((cryptoCache()?.rows ?? []).map((item) => [idOf(item.chain, item.contract), item.symbol]));
  let totalText = null;
  let currency = 'USD';
  const point = cryptoPoint(view);
  for (const item of view.rows) { item.valueText = formatAmount(Math.round(item.usd * 100), 'USD'); item.valueMinor = Math.round(item.usd * 100); }
  if (point && point.amount !== null) {
    await ratesFlow.ensure([{ date: point.asOf, currency: '-' }], displayCurrency).catch(() => {});
    const converted = await rateClient.convert({ amount: point.amount, currency: 'USD' }, displayCurrency, point.asOf);
    totalText = converted.unavailable ? formatAmount(point.amount, 'USD') : formatAmount(converted.amount, displayCurrency);
    if (!converted.unavailable) {
      currency = displayCurrency;
      for (const item of view.rows) {
        item.valueMinor = Math.round((converted.amount * item.usd) / view.totalUsd);
        item.valueText = formatAmount(item.valueMinor, displayCurrency);
      }
    }
  }
  // One slice per token across chains, wallets and positions; a loan counts against its token.
  const sums = new Map();
  for (const item of view.rows) sums.set(item.symbol, (sums.get(item.symbol) ?? 0) + item.valueMinor);
  const byToken = [...sums].filter(([, amount]) => amount > 0).sort((a, b) => b[1] - a[1])
    .map(([label, amount]) => ({ label, amount, text: formatAmount(amount, currency) }));
  renderCrypto($('[data-crypto-screen]'), { config, view, byToken, totalText, partial: Boolean(point?.partial), busy: cryptoBusy,
    currency, symbols }, {
    onRemove: (field, value) => saveCrypto(changeCrypto(config, field, value, false)),
    onHide: (id) => saveCrypto(changeCrypto(config, 'hidden', id, true)),
    onUnhide: (id) => saveCrypto(changeCrypto(config, 'hidden', id, false)),
    onRefresh: () => refreshCrypto(true),
  });
}
function saveCrypto({ config, error }) {
  if (error) { $('#crypto-status').textContent = error; return false; }
  try { storage.setItem(CRYPTO_KEY, JSON.stringify(config)); } catch (failure) { $('#crypto-status').textContent = `Could not save: ${failure.message}`; return false; }
  if (!cryptoBusy) $('#crypto-status').textContent = ''; // mid-check, keep the progress message
  refreshCrypto(false);
  return true;
}
// Holdings are read again monthly or when the addresses change, prices daily; force does both now.
async function refreshCrypto(force) {
  const config = cryptoConfig();
  const cache = cryptoCache();
  const now = Date.now();
  const scanDue = config.evm.length + config.starknet.length > 0 && (force || needsScan(config, cache, now));
  const priceDue = !scanDue && needsPrices(cache, now);
  if (cryptoBusy || (!scanDue && !priceDue) || !accessStore.get()) {
    if (!accessStore.get() && scanDue) $('#crypto-status').textContent = 'Save the access secret on the Data tab to look up crypto holdings.';
    await renderCryptoSection(); refreshHome(); refreshSeries(); return;
  }
  cryptoBusy = true;
  await renderCryptoSection();
  $('#crypto-status').textContent = scanDue ? 'Checking holdings and prices…' : 'Updating prices…';
  try {
    const next = scanDue ? await scanCrypto(config, cryptoClient, now, cache) : await priceUp(cache, cryptoClient, now);
    storage.setItem(CRYPTO_CACHE_KEY, JSON.stringify(next));
    $('#crypto-status').textContent = '';
  } catch (error) {
    $('#crypto-status').textContent = `Could not update crypto: ${error.code ?? error.message}. The last figures stay.`;
  } finally {
    cryptoBusy = false;
  }
  // An address added while this check ran is checked now rather than at the next open.
  if (JSON.stringify(cryptoConfig()) !== JSON.stringify(config) && needsScan(cryptoConfig(), cryptoCache(), Date.now())) {
    return refreshCrypto(false);
  }
  await renderCryptoSection();
  refreshHome(); refreshSeries();
}
$('#crypto-form').addEventListener('submit', (event) => {
  event.preventDefault();
  const form = event.target.elements;
  if (saveCrypto(changeCrypto(cryptoConfig(), form.field.value, form.address.value, true))) form.address.value = '';
});
const homeRefresh = createLatest();
async function refreshHome() {
  const ticket = homeRefresh.next();
  try {
    const rows = await store.listRows();
    const displayCurrency = $('#currency').value;
    const batches = await store.listBatches();
    const entryList = await entries.list();
    const points = [...batches.flatMap((batch) => batch.balances ?? []), ...entryList]
      .map(({ asOf }) => ({ date: asOf, currency: '-' }));
    const cryptoDate = cryptoCache()?.pricedAt?.slice(0, 10);
    if (cryptoDate) points.push({ date: cryptoDate, currency: '-' });
    await ratesFlow.ensure([...rows, ...monthEndRow(monthsWithRows(rows)[0]), ...points], displayCurrency);
    const crypto = cryptoPoint(holdingsView(cryptoConfig(), cryptoCache()));
    const data = await loadHome({ accounts: listAccounts(), rows, batches, entries: entryList, crypto,
      makeBalances,
      convert: (amount, currency, date) => rateClient.convert(amount, currency, date),
      displayCurrency, formatAmount });
    const dashboard = await loadDashboard({ months: monthsWithRows(rows), displayCurrency, formatAmount,
      monthView: (month) => makeMonths().monthView(month, displayCurrency) });
    const suggestedList = (await backend.list('transfer:')).filter(({ state }) => state === 'suggested');
    const suggested = suggestedList.length;
    const suggestedMonths = [...new Set(suggestedList.flatMap(({ legs }) => legs.map(({ date }) => date?.slice(0, 7))).filter(Boolean))].sort();
    const attention = [
      ...(suggested ? [`${suggested} suggested transfer${suggested === 1 ? '' : 's'} to confirm in Money${suggestedMonths.length ? ` (${suggestedMonths.join(', ')})` : ''}.`] : []),
      ...data.lines.filter(({ partial, note }) => partial && note).map(({ label, note }) => `${label}: ${note}`)];
    if (!homeRefresh.isCurrent(ticket)) return;
    renderHome($('[data-home-screen]'), { ...data, dashboard, attention });
    $('#home-status').textContent = '';
  } catch (error) {
    if (homeRefresh.isCurrent(ticket)) {
      $('#home-status').textContent = `Could not load Home: ${error.message}`;
    }
  }
}
const approvals = createApprovals({ backend });
const recurring = createRecurring({ backend });
const reviewRefresh = createLatest();
async function refreshReview() {
  const ticket = reviewRefresh.next();
  const status = $('#review-status');
  try {
    const approvalList = await approvals.list();
    const ruleList = await makeCategories().listRules();
    const rowList = await store.listRows();
    const lineCategories = await makeCategories().listLines();
    const flags = loadFlags({ rows: rowList, approvals: approvalList,
      transfers: await backend.list('transfer:'), accounts: listAccounts(), rowIdentity, merchantKey,
      isUnusual, ruleKeys: new Set(ruleList.map(({ key }) => key)), lineIds: new Set(lineCategories.keys()) });
    if (!reviewRefresh.isCurrent(ticket)) return;
    const record = ({ key, currency, min, max, count }) => approvals.approve({ key, currency, min, max, count });
    // A merchant that already has a category needs no question: remember its range and look again.
    if (flags.silent.length) {
      await Promise.all(flags.silent.map(record));
      return refreshReview();
    }
    const count = flags.todo.length + flags.outOfRange.length;
    $('[data-tab-button="review"]').textContent = count ? `Review (${count})` : 'Review';
    const change = async (write) => {
      try { await write(); status.textContent = ''; } catch (error) {
        status.textContent = `Could not save: ${error.message}`;
      }
      refreshMonth();
    };
    const charges = new Map();
    for (const row of rowList) {
      const key = merchantKey(row.description);
      if (key) charges.set(key, (charges.get(key) ?? 0) + 1);
    }
    const rules = ruleList.map((rule) => ({ ...rule, charges: charges.get(rule.key) ?? 0 }));
    const byLine = new Map();
    for (const row of rowList) {
      const category = lineCategories.get(rowIdentity(row));
      if (!category) continue;
      const key = merchantKey(row.description);
      const group = byLine.get(key) ?? { key, name: key, charges: [] };
      group.charges.push({ date: row.date, amount: -row.amount, currency: row.currency, rowId: rowIdentity(row), category });
      byLine.set(key, group);
    }
    const lineGroups = [...byLine.values()].sort((a, b) => a.key.localeCompare(b.key));
    if (!reviewRefresh.isCurrent(ticket)) return;
    const setCategory = (item, category) => Promise.all([makeCategories().correct(item.key, category), record(item)]);
    renderReview($('[data-review-screen]'), { todo: flags.todo.filter(({ person }) => !person),
      people: flags.todo.filter(({ person }) => person), outOfRange: flags.outOfRange, approvals: approvalList,
      rules, lineGroups, categories: [UNCATEGORISED, ...CATEGORIES], currency: $('#currency').value,
      recurring: loadRecurring({ rows: rowList, transfers: await backend.list('transfer:'), accounts: listAccounts(),
        rules: await recurring.list(), rowIdentity, recurringKey, merchantKey }) }, {
      onRecurring: (item, choice) => change(() => recurring.set(item.sample, choice)),
      onRecurringRemove: (key) => change(() => recurring.remove(key)),
      onPick: (item, category) => category !== UNCATEGORISED && change(() => setCategory(item, category)),
      onPeople: (items) => change(() => Promise.all(items.map((item) => setCategory(item, 'Other')))),
      onLine: (rowId, category) => change(() => (category === UNCATEGORISED
        ? makeCategories().clearLine(rowId) : makeCategories().correctRow(rowId, category))),
      onRuleChange: (key, category) => category !== UNCATEGORISED
        && change(() => makeCategories().correct(key, category)),
      onRuleRemove: (key) => change(() => makeCategories().forget(key)),
      onRuleAdd: ({ name, category }) => change(async () => {
        const key = merchantKey(name);
        if (!key || category === UNCATEGORISED) throw new TypeError('enter a merchant name and choose a category');
        await makeCategories().correct(key, category);
      }),
      onExtend: (flag) => change(() => approvals.approve({ key: flag.key, currency: flag.currency,
        min: Math.min(flag.min, flag.amount), max: Math.max(flag.max, flag.amount), count: flag.count })),
    }, formatAmount);
    if (status.textContent.startsWith('Could not load')) status.textContent = '';
  } catch (error) {
    if (reviewRefresh.isCurrent(ticket)) status.textContent = `Could not load Review: ${error.message}`;
  }
}
const seriesRefresh = createLatest();
async function refreshSeries() {
  const ticket = seriesRefresh.next();
  try {
    const batches = await store.listBatches();
    const displayCurrency = $('#currency').value;
    const points = batches.flatMap((batch) => (batch.balances ?? [])
      .map(({ asOf }) => ({ date: asOf, currency: '-' })));
    const crypto = cryptoPoint(holdingsView(cryptoConfig(), cryptoCache()));
    if (crypto) points.push({ date: crypto.asOf, currency: '-' });
    await ratesFlow.ensure(points, displayCurrency);
    const data = await loadSeries({ accounts: listAccounts(), batches, crypto, displayCurrency, formatAmount,
      convert: (amount, currency, date) => rateClient.convert(amount, currency, date) });
    if (!seriesRefresh.isCurrent(ticket)) return;
    renderSeries($('[data-series-screen]'), data);
    $('#series-status').textContent = '';
  } catch (error) {
    if (seriesRefresh.isCurrent(ticket)) {
      $('#series-status').textContent = `Could not load Investments: ${error.message}`;
    }
  }
}
const dashboardRefresh = createLatest();
async function refreshDashboard() {
  const ticket = dashboardRefresh.next();
  try {
    const rows = await store.listRows();
    const displayCurrency = $('#currency').value;
    await ratesFlow.ensure(rows, displayCurrency);
    const data = await loadDashboard({ months: monthsWithRows(rows), displayCurrency, formatAmount,
      monthView: (month) => makeMonths().monthView(month, displayCurrency) });
    if (!dashboardRefresh.isCurrent(ticket)) return;
    renderDashboard($('[data-dashboard-screen]'), data, selectedMonth);
    renderSpending($('[data-spending-screen]'), data);
    $('#dashboard-status').textContent = '';
  } catch (error) {
    if (dashboardRefresh.isCurrent(ticket)) {
      $('#dashboard-status').textContent = `Could not load Spending: ${error.message}`;
    }
  }
}
const banksRefresh = createLatest();
async function refreshBanks() {
  const ticket = banksRefresh.next();
  try {
    const rows = await store.listRows();
    const displayCurrency = $('#currency').value;
    const month = selectedMonth ?? monthsWithRows(rows)[0] ?? null;
    const trendMonths = monthsWithRows(rows).filter((value) => !month || value <= month).slice(0, 6).reverse(); // oldest first
    await ratesFlow.ensure([...rows, ...trendMonths.flatMap((value) => monthEndRow(value)), ...monthEndRow(month)], displayCurrency);
    const inputs = { accounts: listAccounts(), rows, batches: await store.listBatches(), transfers: await backend.list('transfer:'),
      roles: await backend.list('role:'), recurringRule: recurringLookup(await backend.list('recurring:')),
      rowIdentity, matchesRefund, makeBalances,
      convert: (amount, currency, date) => rateClient.convert(amount, currency, date),
      displayCurrency, formatAmount };
    const data = await loadBanks({ month, ...inputs });
    // Cash in and out of each account over the last months, for the small chart in each block.
    data.trend = {};
    for (const value of trendMonths) {
      for (const { id, amounts } of (await loadBanks({ month: value, ...inputs })).accounts) {
        (data.trend[id] ??= []).push({ month: value, in: amounts.cashIn, out: amounts.cashOut,
          inText: formatAmount(amounts.cashIn, displayCurrency), outText: formatAmount(amounts.cashOut, displayCurrency) });
      }
    }
    if (!banksRefresh.isCurrent(ticket)) return;
    renderBanks($('[data-banks-screen]'), data);
    // Cash on hand: the closing balance of the bank accounts, shown on the Overview next to the month's cash out and in.
    const behind = data.accounts.some(({ closedAsOf }) => closedAsOf);
    $('#cash-on-hand').replaceChildren(...(data.totals ? [tiles(document, [{ label: 'Cash on hand',
      value: data.totals.closing, note: data.totals.balanceUnknown ? 'incomplete: accounts with no balance are left out'
        : behind ? 'as of the latest statement or transaction' : `end of ${data.month}` }])] : []));
    $('#banks-status').textContent = data.month ? `Month: ${data.month}` : '';
  } catch (error) {
    if (banksRefresh.isCurrent(ticket)) {
      $('#banks-status').textContent = `Could not load Banks: ${error.message}`;
    }
  }
}
const cardsRefresh = createLatest();
async function refreshCards() {
  const ticket = cardsRefresh.next();
  try {
    const rows = await store.listRows();
    const displayCurrency = $('#currency').value;
    await ratesFlow.ensure(rows, displayCurrency);
    const data = await loadCards({ month: selectedMonth ?? monthsWithRows(rows)[0] ?? null,
      accounts: listAccounts(), rows, batches: await store.listBatches(),
      transfers: await backend.list('transfer:'), roles: await backend.list('role:'),
      categoryOf: (row) => makeCategories().categoryOf(row), rowIdentity,
      convert: (amount, currency, date) => rateClient.convert(amount, currency, date),
      displayCurrency, formatAmount });
    if (!cardsRefresh.isCurrent(ticket)) return;
    renderCards($('[data-cards-screen]'), data);
    $('#cards-status').textContent = data.month ? `Month: ${data.month}` : '';
  } catch (error) {
    if (cardsRefresh.isCurrent(ticket)) {
      $('#cards-status').textContent = `Could not load Cards: ${error.message}`;
    }
  }
}
async function refreshMonth() {
  refreshHome();
  renderCryptoSection().catch(() => {});
  refreshEntries();
  refreshDashboard();
  refreshSeries();
  refreshReview();
  refreshBanks();
  refreshCards();
  const ticket = monthRefresh.next();
  try {
    const data = await monthData.load(selectedMonth, $('#currency').value);
    if (!monthRefresh.isCurrent(ticket)) return;
    selectedMonth = data.empty ? null : data.month;
    const actions = createActions({ makeMonths, makeTransfers, makeCategories,
      report(message) { lastActionError = message; $('#month-status').textContent = message; },
      refresh: refreshMonth });
    renderMonth($('[data-month-screen]'), data, {
      onMonth(value) { selectedMonth = value; refreshMonth(); },
      onMark: (rowId, choice) => { lastActionError = ''; return actions.mark(rowId, choice); },
      onCategory: (row, category) => { lastActionError = ''; return actions.correct(row, category); },
      onConfirm: (id) => { lastActionError = ''; return actions.confirm(id); },
      onNotTransfer: (rowIds) => { lastActionError = ''; return actions.notTransfer(rowIds); },
    });
    const ratesMessage = ({ no_secret: 'Enter the access secret to see converted amounts.',
      offline: 'Offline: converted amounts are unavailable.', unauthorized: 'The access secret was rejected.',
      upstream: 'Rates are unavailable right now.' })[data.ratesStatus?.status] ?? '';
    const incompleteMessage = data.incomplete && !ratesMessage
      ? data.incompleteNote : data.incomplete && ratesMessage ? ` ${data.incompleteNote}` : '';
    $('#month-status').textContent = [ratesMessage + incompleteMessage, lastActionError]
      .filter(Boolean).join(' ');
  } catch (error) {
    if (monthRefresh.isCurrent(ticket)) {
      $('#month-status').textContent = [lastActionError, `Could not load the month: ${error.message}`]
        .filter(Boolean).join(' ');
    }
  }
}
async function updateConverted(rows) {
  if (!rows.length) return; // a trip list has no amounts to convert
  const ticket = conversion.next();
  const currency = $('#currency').value;
  const result = await ratesFlow.ensure(rows, currency);
  if (!conversion.isCurrent(ticket)) return;
  const converted = ratesFlow.convertRows(rows, currency);
  $('#converted-heading').textContent = convertedHeading(currency);
  const tableRows = $('#preview tbody').querySelectorAll('tr');
  if (tableRows.length === converted.items.length) tableRows.forEach((tr, index) => {
    const amount = converted.items[index].amount;
    tr.lastElementChild.textContent = amount === null ? '-' : formatAmount(amount, currency);
  });
  $('#rates-status').textContent = result.status === 'no_secret'
    ? 'Enter the access secret to see converted amounts.'
    : result.status === 'offline' ? 'Offline: converted amounts are unavailable.'
      : result.status === 'unauthorized' ? 'The access secret was rejected.'
        : result.status === 'upstream' ? 'Rates are unavailable right now.'
          : result.status === 'ok' && converted.partial ? 'Some amounts could not be converted.' : '';
}
// A trip list previews as its trips, with the category each would give.
function showTrips(trips) {
  $('#preview table').hidden = false;
  conversion.next();
  $('#converted-heading').textContent = 'Category';
  $('#preview tbody').replaceChildren(...trips.map((trip) => {
    const tr = document.createElement('tr');
    for (const value of [trip.date, trip.service, formatAmount(trip.amount, '').trim(), trip.category ?? 'none']) {
      const td = document.createElement('td'); td.textContent = value; tr.append(td);
    }
    return tr;
  }));
  $('#preview').hidden = false;
}
function showRows(rows) {
  conversion.next();
  $('#preview table').hidden = !rows.length; // a broker statement has no transactions: no empty table
  $('#preview tbody').replaceChildren(...rows.map((row) => {
    const tr = document.createElement('tr');
    const values = [row.date, row.description, formatAmount(row.amount, row.currency), '-'];
    for (const value of values) {
      const td = document.createElement('td'); td.textContent = value; tr.append(td);
    }
    return tr;
  }));
  $('#preview').hidden = false;
  updateConverted(rows);
}
const READ_ERRORS = {
  no_text: 'This PDF has no readable text (it may be a scan).',
  unreadable: 'This file could not be read. Bank and card statements are read from PDF files.',
  wrong_password: 'That password was not accepted.',
  password_needed: 'This PDF needs a password.',
};
const showSavedPassword = () => { $('#password-saved').hidden = !pdfPassword.get(); };
showSavedPassword();
$('#password-wrap').addEventListener('submit', (event) => event.preventDefault());
$('#forget-password').addEventListener('click', () => { pdfPassword.clear(); showSavedPassword(); });
$('#prepare').addEventListener('click', async () => {
  invalidatePreview();
  const file = $('#file').files[0];
  if (!file || !file.size) { $('#message').textContent = 'Choose a non-empty file.'; return; }
  const password = $('#password');
  let typed = null;
  askPassword = async ({ wrong } = {}) => {
    const saved = wrong ? null : pdfPassword.get();
    if (saved) return saved; // a remembered password goes first; a rejected one falls back to asking
    $('#password-wrap').hidden = false;
    // The account name is the "username", so a key manager can store and fill one password per account.
    $('#password-user').value = 'Statement PDF';
    password.value = '';
    password.placeholder = wrong ? 'Try again' : '';
    $('#message').textContent = wrong ? 'That password was not accepted. Try again.' : 'This PDF needs a password.';
    password.focus();
    return new Promise((resolve) => password.addEventListener('change', () => {
      const value = password.value || null;
      typed = value;
      password.value = '';
      resolve(value);
    }, { once: true }));
  };
  try {
    const result = await previewRunner.preview();
    password.value = ''; $('#password-wrap').hidden = true;
    if (typed && result?.status === 'ready' && $('#remember-password').checked) { pdfPassword.set(typed); showSavedPassword(); }
    // Offer the password to the browser's own key manager; it asks the user and stores it there, not here.
    if (typed && result?.status === 'ready' && globalThis.PasswordCredential) {
      try {
        await navigator.credentials.store(new PasswordCredential({ id: $('#password-user').value || 'PDF', password: typed }));
      } catch { /* the browser declined; nothing else depends on it */ }
    }
    typed = null; $('#remember-password').checked = false;
    if (!result) return;
    prepared = result;
    if (result.status !== 'ready') {
      conversion.next();
      $('#message').textContent = READ_ERRORS[result.code] || result.reason || result.code || 'This file could not be read.';
      return;
    }
    if (prepared.parsed.trips) showTrips(prepared.parsed.trips); else showRows(prepared.parsed.rows);
    showTarget(prepared);
    saveButton.disabled = false;
    const last = prepared.parsed.balances?.at(-1);
    $('#message').textContent = !prepared.parsed.rows.length && last
      ? `No transactions. Saves the statement value ${formatAmount(last.amount, last.currency)}`
        + ` on ${last.asOf}.` : '';
  } catch (error) {
    password.value = ''; $('#password-wrap').hidden = true;
    $('#message').textContent = error.message;
  }
});
// After a statement is recognised, say what it is and where it goes: its account, or a new one.
const targetSelect = $('#target-select');
function showTarget(result) {
  const wrap = $('#target');
  result.fixed = Boolean(result.accountId);
  if (result.fixed) { wrap.hidden = true; return; } // a reader already chose (trip lists)
  const kind = sources.defaultsFor(result.sourceId).kind;
  const { matches, newName } = targetsFor(result.sourceId, kind, listAccounts());
  $('#recognised').textContent = `Recognised: ${KIND_NAMES[kind].toLowerCase()} statement, ${result.parsed.coverage?.from ?? '?'} to ${result.parsed.coverage?.to ?? '?'}.`;
  const option = (value, text) => Object.assign(document.createElement('option'), { value, textContent: text });
  targetSelect.replaceChildren(...(matches.length > 1 ? [option('', 'Choose an account')] : []),
    ...matches.map(({ id, name }) => option(id, name)), option('new', `New ${KIND_NAMES[kind].toLowerCase()} account`));
  targetSelect.value = matches.length === 1 ? matches[0].id : matches.length ? '' : 'new';
  $('#new-name').value = newName;
  wrap.hidden = false;
  syncNewName();
}
const syncNewName = () => { $('#new-name-wrap').hidden = targetSelect.value !== 'new'; };
targetSelect.addEventListener('change', syncNewName);
// The account the file is saved to; a new one is made now, with the name typed or the suggested one.
function chooseTarget() {
  if (prepared.fixed) return prepared.accountId;
  if (!targetSelect.value) { $('#message').textContent = 'Choose which account this statement belongs to.'; return null; }
  if (targetSelect.value !== 'new') return targetSelect.value;
  const name = $('#new-name').value.trim() || 'New account';
  if (listAccounts().some((item) => item.name.toLowerCase() === name.toLowerCase())) {
    $('#message').textContent = `An account called "${name}" already exists. Choose another name.`;
    return null;
  }
  const kind = sources.defaultsFor(prepared.sourceId).kind;
  const accounts = addAccount({ name, source: prepared.sourceId, kind });
  renderAccounts();
  return accounts.at(-1).id;
}
$('#save').addEventListener('click', async () => {
  if (!prepared || prepared.status !== 'ready') return;
  const accountId = chooseTarget();
  if (!accountId) return;
  prepared.accountId = accountId;
  try {
    const result = await previewRunner.save();
    $('#message').textContent = result.reconcileError
      ? `Saved, but transfer matching failed: ${result.reconcileError}`
      : result.status === 'duplicate_file' ? 'This file was already imported.'
        : `Import saved.${result.tripsMatched ? ` ${result.tripsMatched} card charge${result.tripsMatched === 1 ? '' : 's'} got a category from the trips.` : ''}`;
    if (result.tripsMatched) showTab('review');
    invalidatePreview(); await refreshBatches(); refreshMonth(); refreshChecks();
  } catch (error) { $('#message').textContent = error.message; }
});
$('#cancel').addEventListener('click', () => { invalidatePreview(); $('#message').textContent = ''; });
renderAccounts(); refreshBatches(); refreshChecks();
// Transfer pairs are derived from the rows and the pairing rules; recompute them at start so a newer rule applies
// to rows saved earlier. A failure is not fatal: the screens show the pairs stored last, and Month says why.
makeTransfers().reconcile().catch((error) => { lastActionError = `Transfer matching failed: ${error.message}`; }).finally(refreshMonth);
if ('serviceWorker' in navigator) navigator.serviceWorker.register('./sw.js');
const backup = createBackup({ backend, storage });
const backupState = { pending: null, message: '', safety: null };
let pickedText = '';
let pickGeneration = 0;
function downloadFile(name, content) {
  const url = URL.createObjectURL(new Blob([content], { type: 'application/json' }));
  const link = document.createElement('a');
  link.href = url; link.download = name; link.click();
  URL.revokeObjectURL(url);
}
function refreshSafety() {
  backupState.safety = safetyNotes({ persistence: storedPersistence(storage),
    lastBackupAt: lastBackup(storage) });
  const banner = $('#safety-banner');
  banner.hidden = !backupState.safety.warn;
  banner.textContent = `Back up your data. ${backupState.safety.backup} ${backupState.safety.storage}`;
}
function showBackup(message = '', pending = null) {
  backupState.message = message; backupState.pending = pending;
  refreshSafety();
  renderBackup($('[data-region="backup"]'), backupState, {
    async onDownload() {
      try {
        const { text, fileName } = await backup.exportBackup();
        downloadFile(fileName, text);
        recordBackup({ settings: storage });
        showBackup('Backup downloaded.', backupState.pending);
      }
      catch (error) { showBackup(`Could not make the backup: ${error.message}`, backupState.pending); }
    },
    async onPick(file) {
      const generation = ++pickGeneration; // a newer pick or a cancel makes this read stale
      pickedText = '';
      showBackup();
      if (!file) return;
      try {
        const picked = await file.text();
        if (generation !== pickGeneration) return;
        const result = backup.inspect(picked);
        if (result.ok) pickedText = picked;
        showBackup(result.ok ? '' : `Cannot use this file: ${result.reason}.`, result.ok ? result : null);
      } catch (error) {
        if (generation === pickGeneration) showBackup(`Could not read the file: ${error.message}`);
      }
    },
    async onRestore() {
      if (!pickedText) return;
      const picked = pickedText;
      pickGeneration++; pickedText = '';
      $('main').inert = true; // no import or edit may write while the data is being replaced
      const result = await backup.restore(picked);
      if (!result.ok) { $('main').inert = false; return showBackup(`Cannot restore: ${result.reason}.`); }
      // Transfer pairs are derived from the rows and the accounts; recompute them so no screen shows stale ones.
      try { await makeTransfers().reconcile(); } catch (error) { return showBackup(`Restored, but transfer matching failed: ${error.message}`); }
      showBackup('Restored. Reloading.');
      setTimeout(() => location.reload(), 800);
    },
    onCancel() { pickGeneration++; pickedText = ''; showBackup(); },
  });
}
showBackup();
checkPersistence({ storageManager: navigator.storage, settings: storage }).then(() => showBackup());

const classifyFlow = createClassifyFlow({ makeCategories, listRows: () => store.listRows(),
  classifier: createClassifierClient({ fetch: (...args) => fetch(...args), baseUrl: '.',
    getSecret: () => accessStore.get() }),
  hasSecret: () => Boolean(accessStore.get()), refresh: () => refreshMonth() });
const classifyState = { view: null, selected: new Set(), busy: false, message: '' };
function showClassify(patch = {}) {
  Object.assign(classifyState, patch);
  renderClassify($('[data-region="classify"]'), classifyState, {
    async onFind() {
      showClassify({ busy: true, message: '' });
      try {
        const view = await classifyFlow.find();
        showClassify({ busy: false, view, selected: new Set(view.items.map(({ text }) => text)) });
      } catch (error) {
        showClassify({ busy: false, message: `Could not look for merchants: ${error.message}` });
      }
    },
    onToggle(text, on) {
      if (on) classifyState.selected.add(text); else classifyState.selected.delete(text);
      showClassify();
    },
    onSelectAll(on) {
      showClassify({ selected: new Set(on ? classifyState.view.items.map(({ text }) => text) : []) });
    },
    async onSend() {
      if (classifyState.busy) return;
      showClassify({ busy: true, message: 'Sending...' });
      try {
        const { message, done } = await classifyFlow.send([...classifyState.selected]);
        showClassify({ busy: false, message, ...(done ? { view: null, selected: new Set() } : {}) });
      } catch (error) { showClassify({ busy: false, message: `Could not classify: ${error.message}` }); }
    },
    onCancel() { classifyFlow.cancel(); showClassify({ view: null, selected: new Set(), message: '' }); },
  });
}
showClassify();

const TAB_KEY = 'fsa.tab';
const MONEY_VIEWS = [['overview', 'Overview'], ['spending', 'Spending'], ['accounts', 'Accounts'], ['cards', 'Cards']];
const VIEW_KEY = 'fsa.moneyview';
let moneyView = 'overview';
try { const saved = storage.getItem(VIEW_KEY); if (MONEY_VIEWS.some(([value]) => value === saved)) moneyView = saved; } catch { /* default view */ }
let currentTab = 'home';
function showMoneyViews() {
  for (const node of document.querySelectorAll('[data-money-view]')) node.hidden = currentTab !== 'money' || node.dataset.moneyView !== moneyView;
  $('#money-views').replaceChildren(segmented(document, MONEY_VIEWS.map(([value, label]) => ({ value, label })), moneyView, (value) => {
    moneyView = value;
    try { storage.setItem(VIEW_KEY, value); } catch { /* remembering the view is optional */ }
    showMoneyViews();
  }, 'Choose a view'));
}
function showTab(name) {
  currentTab = name;
  for (const node of document.querySelectorAll('[data-tab]')) node.hidden = node.dataset.tab !== name;
  showMoneyViews();
  for (const node of document.querySelectorAll('[data-tab-button]')) {
    node.setAttribute('aria-current', node.dataset.tabButton === name ? 'page' : 'false');
  }
  try { storage.setItem(TAB_KEY, name); } catch { /* remembering the tab is optional */ }
}
for (const node of document.querySelectorAll('[data-tab-button]')) {
  node.addEventListener('click', () => showTab(node.dataset.tabButton));
}
let startTab = 'home';
try { startTab = storage.getItem(TAB_KEY) || 'home'; } catch { /* default tab */ }
showTab(document.querySelector(`[data-tab-button="${startTab}"]`) ? startTab : 'home');
refreshCrypto(false).catch(() => {});


// Trips give a card charge its category: same amount, within two days, nearest first. Categories the
// user set on a charge stay; ones from a trip list that is gone or no longer matches are removed.
// shortcut: only charges whose text mentions the service are matched, and only one service for now.
const isTripMerchant = (description) => /grab/i.test(description);
async function applyTrips() {
  const [batches, rows, records] = await Promise.all([store.listBatches(), store.listRows(),
    makeCategories().listLineRecords()]);
  const live = new Map(batches.filter((batch) => batch.trips?.length).map((batch) => [batch.id, batch]));
  const own = new Set(records.filter(({ source }) => source !== 'trip').map(({ rowId }) => rowId));
  const free = rows.filter((row) => !own.has(rowIdentity(row)));
  const trips = [...live.values()].flatMap((batch) => batch.trips.filter(({ category }) => category)
    .map((trip) => ({ ...trip, batch: batch.id })));
  const { matches } = matchTrips({ trips, rows: free, rowIdentity, isMerchant: isTripMerchant });
  const wanted = new Map(matches.map(({ row, trip }) => [rowIdentity(row), { rowId: rowIdentity(row),
    category: trip.category, batch: trip.batch }]));
  const had = new Map(records.filter(({ source }) => source === 'trip').map((record) => [record.rowId, record]));
  const set = [...wanted.values()].filter(({ rowId, category }) => had.get(rowId)?.category !== category);
  const remove = [...had.keys()].filter((rowId) => !wanted.has(rowId));
  if (set.length || remove.length) await makeCategories().applyTripLines({ set, remove });
  return set.length;
}
