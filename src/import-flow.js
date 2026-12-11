export async function prepareImport({ bytes, name, accountId, source, reader, askPassword, ocr }) {
  if (!bytes?.byteLength || !name || !accountId) return { status: 'rejected', reason: 'Choose a non-empty file and account.' };
  const digest = async () => [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))].map((b) => b.toString(16).padStart(2, '0')).join('');
  const isPdf = bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46; // %PDF
  if (source.readPicture && isPdf) { // a statement that is a picture: render the pages and read them
    if (!ocr) return { status: 'rejected', reason: 'Reading pictures is not available here.' };
    const pages = await reader.renderPages(bytes, { scale: 3, makeCanvas: ocr.makeCanvas });
    const parsed = await source.readPicture(pages, ocr);
    return parsed?.reason ? { status: 'rejected', reason: parsed.reason } : { status: 'ready', parsed, fileHash: await digest() };
  }
  let input;
  if (source.input === 'text') input = new TextDecoder().decode(bytes);
  else {
    const read = await reader.extractPdf(bytes, askPassword);
    if (read?.error) return { status: 'rejected', code: read.error };
    input = read.pages;
  }
  const parsed = await source.parse(input, { account: accountId });
  if (parsed?.reason) return { status: 'rejected', reason: parsed.reason };
  return { status: 'ready', parsed, fileHash: await digest() };
}

// What kind of statement is this? Each reader already rejects files that are not its own, so try them all.
// A PDF is extracted once, so a password is asked once. A match is not tied to an account: the caller picks that.
// shortcut: a file two readers both accept is refused, not ranked; rank them when that really happens.
export async function detectImport({ bytes, name, candidates, reader, askPassword, ocr }) {
  if (!bytes?.byteLength || !name) return { status: 'rejected', reason: 'Choose a non-empty file.' };
  const isPdf = bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46; // %PDF
  let extraction;
  const once = { ...reader, extractPdf: (data, ask) => (extraction ??= reader.extractPdf(data, ask)) };
  const accepted = [];
  const reasons = [];
  let noText = false;
  for (const { id, source } of candidates.filter(({ source }) => (source.input === 'text') !== isPdf)) {
    const result = await prepareImport({ bytes, name, accountId: id, source, reader: once, askPassword, ocr });
    if (result.status === 'ready') accepted.push({ ...result, sourceId: id });
    else if (result.code === 'no_text') noText = true;
    else if (result.code) return result; // a wrong password and the like say the same for every reader
    else reasons.push(result.reason);
  }
  if (accepted.length === 1) return accepted[0];
  if (accepted.length > 1) return { status: 'rejected', reason: 'This file matches more than one kind of statement.' };
  if (noText) { // a PDF without text is a picture: only the picture reader can use it
    const picture = candidates.find(({ source }) => source.readPicture);
    if (!picture) return { status: 'rejected', code: 'no_text' };
    const read = await prepareImport({ bytes, name, accountId: picture.id, source: picture.source, reader, ocr });
    return read.status === 'ready' ? { ...read, sourceId: picture.id } : read;
  }
  return { status: 'rejected', reason: `This is not a statement the app reads. ${[...new Set(reasons)].join('; ')}`.trim() };
}

export async function commitImport({ parsed, fileHash, name, accountId, store }) {
  const result = await store.addBatch(accountId, parsed, { fileHash, name });
  if (result.duplicateFile) return { status: 'duplicate_file', added: 0, skipped: result.skipped };
  return { status: 'imported', batchId: result.batchId, added: result.added, skipped: result.skipped };
}

export function capturePreview(prepared, { name, accountId }) {
  return { ...prepared, name, accountId: prepared.accountId ?? accountId };
}

export async function savePreview(preview, store) {
  const { parsed, fileHash, name, accountId } = preview;
  return commitImport({ parsed, fileHash, name, accountId, store });
}

export async function runImport(input) {
  const prepared = await prepareImport(input);
  if (prepared.status !== 'ready') return prepared;
  return commitImport({ ...prepared, name: input.name, accountId: input.accountId, store: input.store });
}
