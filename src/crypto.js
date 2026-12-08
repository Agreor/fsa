// Talks to the Worker's /crypto routes. Errors come back as codes, like the classifier client.
function makeError(code) {
  const error = new Error(code);
  error.code = code;
  return error;
}

export function createCryptoClient({ fetch, baseUrl, getSecret }) {
  async function post(path, body) {
    let response;
    try {
      response = await fetch(`${baseUrl}${path}`, { method: 'POST',
        headers: { Authorization: `Bearer ${getSecret()}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    } catch {
      throw makeError('offline');
    }
    if (response.status === 401) throw makeError('unauthorized');
    if (response.status === 503) throw makeError('unavailable');
    if (response.status === 422) throw makeError('not_a_pool');
    if (response.status === 400 || response.status === 413) throw makeError('bad_request');
    if (response.status !== 200) throw makeError('upstream');
    try {
      return await response.json();
    } catch {
      throw makeError('upstream');
    }
  }
  return {
    // kind: ethereum | arbitrum | base | starknet | vesu | pool (pool also needs the pool address)
    async holdings(kind, address, pool) {
      const body = await post('/crypto/holdings', pool ? { kind, address, pool } : { kind, address });
      if (!Array.isArray(body?.rows)) throw makeError('upstream');
      return { rows: body.rows, receipts: Array.isArray(body.receipts) ? body.receipts : [] };
    },
    async prices(ids) {
      const body = await post('/crypto/prices', { ids });
      if (body?.prices === null || typeof body?.prices !== 'object') throw makeError('upstream');
      return body.prices;
    },
  };
}
