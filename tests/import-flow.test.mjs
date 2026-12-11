import test from 'node:test';
import assert from 'node:assert/strict';
import { prepareImport, commitImport, runImport, detectImport } from '../src/import-flow.js';

const parsed = { rows: [{ date: '2026-01-02', description: 'Coffee', amount: -250, currency: 'EUR', account: 'a1', occurrence: 1 }], coverage: null, balances: [] };
function harness({ pages = { pages: [] }, outcome = parsed } = {}) {
  const saved = [];
  const reader = { extractPdf: async (_bytes, askPassword) => { await askPassword?.(); return pages; } };
  const source = { parse: (input, context) => { assert.deepEqual(input, pages.pages); assert.equal(context.account, 'a1'); return outcome; } };
  const store = { addBatch: async (...args) => { saved.push(args); return { batchId: 'b1', added: 1, skipped: 0 }; } };
  return { saved, reader, source, store };
}

test('prepare returns parsed rows and a SHA-256 hash, then commit saves them', async () => {
  const h = harness();
  const ready = await prepareImport({ bytes: new Uint8Array([1, 2]), name: 'x.pdf', accountId: 'a1', source: h.source, reader: h.reader });
  assert.equal(ready.status, 'ready');
  assert.equal(ready.fileHash, 'a12871fee210fb8619291eaea194581cbd2531e4b23759d225f6806923f63222');
  assert.deepEqual(await commitImport({ ...ready, accountId: 'a1', name: 'x.pdf', store: h.store }), { status: 'imported', batchId: 'b1', added: 1, skipped: 0 });
  assert.equal(h.saved.length, 1);
});

test('reader and parser rejection leave the store untouched', async () => {
  const h = harness({ pages: { error: 'unreadable' } });
  assert.deepEqual(await runImport({ bytes: new Uint8Array([1]), name: 'x.pdf', accountId: 'a1', source: h.source, reader: h.reader, store: h.store }), { status: 'rejected', code: 'unreadable' });
  assert.equal(h.saved.length, 0);
  const p = harness({ outcome: { reason: 'not this bank' } });
  assert.deepEqual(await runImport({ bytes: new Uint8Array([1]), name: 'x.pdf', accountId: 'a1', source: p.source, reader: p.reader, store: p.store }), { status: 'rejected', reason: 'not this bank' });
  assert.equal(p.saved.length, 0);
});

test('missing or empty input is rejected without reading or saving', async () => {
  const h = harness();
  h.reader = { extractPdf: async () => { assert.fail('reader must not receive an empty import'); } };
  for (const bytes of [undefined, new Uint8Array()]) {
    const result = await runImport({ bytes, name: 'x.pdf', accountId: 'a1', source: h.source, reader: h.reader, store: h.store });
    assert.equal(result.status, 'rejected');
  }
  assert.equal(h.saved.length, 0);
});

test('duplicate file and password callback are passed through without retention', async () => {
  let called = false;
  const h = harness();
  h.reader = { extractPdf: async (_bytes, askPassword) => { assert.equal(await askPassword({}), 'secret'); called = true; return { pages: [] }; } };
  h.store.addBatch = async () => ({ duplicateFile: true, added: 0, skipped: 1 });
  const result = await runImport({ bytes: new Uint8Array([1]), name: 'x.pdf', accountId: 'a1', source: h.source, reader: h.reader, store: h.store, askPassword: async () => 'secret' });
  assert.deepEqual(result, { status: 'duplicate_file', added: 0, skipped: 1 });
  assert.equal(called, true);
  assert.equal(JSON.stringify(result).includes('secret'), false);
});

test('a text source is decoded and parsed without the PDF reader', async () => {
  let seen;
  const source = { input: 'text', parse: (text) => { seen = text; return { rows: [], coverage: { from: '2026-01-01', to: '2026-01-02' }, balances: [] }; } };
  const reader = { extractPdf: () => { throw new Error('the PDF reader must not run'); } };
  const ready = await prepareImport({ bytes: new TextEncoder().encode('a,b'), name: 'x.csv', accountId: 'a1', source, reader });
  assert.equal(ready.status, 'ready');
  assert.equal(seen, 'a,b');
});

const PDF = new Uint8Array([0x25, 0x50, 0x44, 0x46, 1]);
const CSV = new TextEncoder().encode('a,b');
const pdfSource = (marker) => ({ parse: (pages) => (pages.includes(marker) ? { rows: [], balances: [] } : { reason: `no ${marker}` }) });
const textSource = (marker) => ({ input: 'text', parse: (text) => (text.includes(marker) ? { rows: [], balances: [] } : { reason: `no ${marker}` }) });

test('detect picks the one reader that accepts the file, asks for a password once, and ignores the account', async () => {
  let extractions = 0;
  const reader = { extractPdf: async (_bytes, ask) => { extractions++; await ask?.(); return { pages: ['m2'] }; } };
  let asked = 0;
  const candidates = [{ id: 's1', source: pdfSource('m1') }, { id: 's2', source: pdfSource('m2') }, { id: 's3', source: textSource('a,') }];
  const found = await detectImport({ bytes: PDF, name: 'x.pdf', candidates, reader, askPassword: async () => { asked++; return 'pw'; } });
  assert.equal(found.status, 'ready');
  assert.equal(found.sourceId, 's2');
  assert.deepEqual([extractions, asked], [1, 1]);
  const text = await detectImport({ bytes: CSV, name: 'x.csv', candidates, reader });
  assert.equal(text.sourceId, 's3');
  assert.equal(extractions, 1); // a text file never touches the PDF reader
});

test('detect refuses a file nobody or several readers accept, and passes extraction errors through', async () => {
  const reader = { extractPdf: async () => ({ pages: ['m1'] }) };
  const none = await detectImport({ bytes: PDF, name: 'x.pdf', reader, candidates: [{ id: 's1', source: pdfSource('zz') }] });
  assert.equal(none.status, 'rejected');
  assert.match(none.reason, /not a statement the app reads.*no zz/);
  const two = await detectImport({ bytes: PDF, name: 'x.pdf', reader,
    candidates: [{ id: 's1', source: pdfSource('m1') }, { id: 's2', source: pdfSource('m1') }] });
  assert.match(two.reason, /more than one/);
  const wrong = await detectImport({ bytes: PDF, name: 'x.pdf', candidates: [{ id: 's1', source: pdfSource('m1') }],
    reader: { extractPdf: async () => ({ error: 'wrong_password' }) } });
  assert.equal(wrong.code, 'wrong_password');
});

test('detect reads a PDF without text as a picture with the picture reader only', async () => {
  const picture = { input: 'text', parse: () => ({ reason: 'x' }), readPicture: async () => ({ rows: [], balances: [], trips: [] }) };
  const reader = { extractPdf: async () => ({ error: 'no_text' }), renderPages: async () => [] };
  const found = await detectImport({ bytes: PDF, name: 'x.pdf', reader, ocr: {},
    candidates: [{ id: 's1', source: pdfSource('m1') }, { id: 's6', source: picture }] });
  assert.equal(found.sourceId, 's6');
});
