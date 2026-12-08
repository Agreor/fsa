// Crypto holdings for a public address, read from free keyless services so the phone never contacts them itself.
// Holdings: Ethereum, Arbitrum and Base from their public nodes against Uniswap's token list; Starknet
// from a public node against AVNU's verified token list; Vesu positions from Vesu's API; delegation pools from the pool
// contract. Prices: DefiLlama only. Nothing is stored here: an address passes through and is gone.

export const KINDS = ['ethereum', 'arbitrum', 'base', 'starknet', 'vesu', 'pool'];
const EVM = /^0x[0-9a-fA-F]{40}$/;
const STARK = /^0x[0-9a-fA-F]{1,64}$/;
const NATIVE = `0x${'0'.repeat(40)}`;
const MULTICALL = '0xcA11bde05977b3631167028862bE2a173976CA11'; // pii-ok: Multicall3, the same public contract on every EVM chain
// Blockscout did not answer the deployed Worker for Ethereum, so every EVM chain uses a public node.
const EVM_CHAINS = { ethereum: { chainId: 1, rpc: 'https://ethereum-rpc.publicnode.com' },
  arbitrum: { chainId: 42161, rpc: 'https://arb1.arbitrum.io/rpc' }, base: { chainId: 8453, rpc: 'https://mainnet.base.org' } };
// Lido tokens missing from Uniswap's list. shortcut: a token outside both lists is not seen; add it here when one is missed.
const EXTRA = {
  1: [{ address: '0xae7ab96520DE3A18E5e111B5EaAb095312D7fE84', symbol: 'stETH', decimals: 18 }, // pii-ok: Lido stETH contract
    { address: '0x7f39C581F595B53c5cb19bD0b3f8dA6c935E2Ca0', symbol: 'wstETH', decimals: 18 }], // pii-ok: Lido wstETH contract
  42161: [{ address: '0x5979D7b546E38E414F7E9822514be443A4800529', symbol: 'wstETH', decimals: 18 }], // pii-ok: Lido wstETH on Arbitrum
  8453: [{ address: '0xc1CBa3fCea344f92D9239c08C0568f6F2F0ee452', symbol: 'wstETH', decimals: 18 }], // pii-ok: Lido wstETH on Base
};
const STARK_RPC = 'https://starknet-rpc.publicnode.com';
// Starknet selectors are keccak256(name) truncated to 250 bits; checked against the live contracts on 2026-12-08.
const SEL = {
  balanceOf: '0x2e4263afad30923c891518314c3c95dbe830a16874e8abc5777a9a20b54c76e', // pii-ok: public selector
  member: '0xa0ec7d248e7cac7ad635c76ae431955a3ded9d7d9da3f80ee03c5c2383d9bf', // get_pool_member_info_v1
  params: '0x1bbe983762bed00ab1fb31234611c56f8561e3cdcc963d7b5eb3875517a7435', // contract_parameters_v1
  decimals: '0x4c4fb1ab068f6039d5780c68dd0fa2f8742cceb3426d19667778ca7f3518a9',
  symbol: '0x216b05c387bab9ac31918a3e61672f4618601f3c598a2f3f2710f37053e1ea4',
};

export function validRequest(body) {
  if (body === null || typeof body !== 'object' || !KINDS.includes(body.kind) || typeof body.address !== 'string') return false;
  const pattern = ['ethereum', 'arbitrum', 'base'].includes(body.kind) ? EVM : STARK;
  if (!pattern.test(body.address)) return false;
  return body.kind !== 'pool' || (typeof body.pool === 'string' && STARK.test(body.pool));
}

export function validPriceIds(ids) {
  return Array.isArray(ids) && ids.length > 0 && ids.length <= 200
    && ids.every((id) => typeof id === 'string' && /^(ethereum|arbitrum|base|starknet):0x[0-9a-fA-F]{1,64}$/.test(id));
}

// Free services time out (Blockscout 524) or rate-limit (Base 429) now and then: two more tries, a second apart.
async function getJson(url, init, tries = 3) {
  const res = await globalThis.fetch(url, init);
  if (res.status === 200) return res.json();
  if (tries > 1 && (res.status === 429 || res.status >= 500)) {
    await new Promise((resolve) => setTimeout(resolve, 1000));
    return getJson(url, init, tries - 1);
  }
  throw Object.assign(new Error('upstream'), { status: res.status });
}
const rpc = (url, calls) => getJson(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(calls) });
const amount = (raw, decimals) => Number(raw) / 10 ** Number(decimals);
const row = (chain, symbol, contract, value, extra = {}) => ({ chain, symbol, contract, amount: value, ...extra });

// Multicall3 aggregate3((address target, bool allowFailure, bytes callData)[]): one eth_call reads every balance.
const word = (hex) => hex.replace(/^0x/, '').padStart(64, '0');
export function encodeBalanceCalls(tokens, address) {
  const data = `70a08231${word(address.toLowerCase())}`; // balanceOf(address), 36 bytes
  const tuples = tokens.map((token) => word(token) + word('1') + word((96).toString(16)) + word((36).toString(16))
    + data.padEnd(128, '0'));
  const offsets = tuples.map((_, index) => word((32 * tokens.length + 192 * index).toString(16)));
  return `0x82ad56cb${word('20')}${word(tokens.length.toString(16))}${offsets.join('')}${tuples.join('')}`;
}
export function decodeBalances(hex, count) {
  const body = hex.replace(/^0x/, '');
  const at = (byte) => BigInt(`0x${body.slice(byte * 2, byte * 2 + 64) || '0'}`);
  const start = Number(at(0)); // the array
  if (Number(at(start)) !== count) throw new Error('upstream');
  return Array.from({ length: count }, (_, index) => {
    const tuple = start + 32 + Number(at(start + 32 + 32 * index));
    if (at(tuple) !== 1n) return 0n; // the call failed: no balanceOf on that token
    const bytes = tuple + Number(at(tuple + 32));
    return Number(at(bytes)) >= 32 ? at(bytes + 32) : 0n;
  });
}

async function evmChain(kind, address) {
  const { chainId, rpc: url } = EVM_CHAINS[kind];
  const list = [...(await getJson('https://tokens.uniswap.org')).tokens.filter((t) => t.chainId === chainId), ...EXTRA[chainId]];
  const [native, call] = await rpc(url, [
    { jsonrpc: '2.0', id: 0, method: 'eth_getBalance', params: [address, 'latest'] },
    { jsonrpc: '2.0', id: 1, method: 'eth_call', params: [{ to: MULTICALL, data: encodeBalanceCalls(list.map((t) => t.address), address) }, 'latest'] },
  ]).then((replies) => [0, 1].map((id) => replies.find((reply) => reply.id === id)?.result));
  if (native === undefined || call === undefined) throw new Error('upstream');
  const rows = [row(kind, 'ETH', NATIVE, amount(BigInt(native), 18))];
  decodeBalances(call, list.length).forEach((raw, index) => {
    if (raw > 0n) rows.push(row(kind, list[index].symbol, list[index].address, amount(raw, list[index].decimals)));
  });
  return rows;
}

const starkCall = (contract, selector, calldata = [], id = 0) => ({ jsonrpc: '2.0', id, method: 'starknet_call',
  params: { request: { contract_address: contract, entry_point_selector: selector, calldata }, block_id: 'latest' } });

async function starknet(address) {
  const tokens = [];
  for (let page = 0; page < 5; page += 1) {
    const data = await getJson(`https://starknet.api.avnu.fi/v1/starknet/tokens?page=${page}&size=100&tag=Verified`);
    tokens.push(...data.content);
    if (data.content.length < 100) break;
  }
  const answers = new Map();
  for (let index = 0; index < tokens.length; index += 50) {
    const replies = await rpc(STARK_RPC, tokens.slice(index, index + 50).map((t, offset) => starkCall(t.address, SEL.balanceOf, [address], index + offset)));
    for (const reply of [replies].flat()) answers.set(reply.id, reply.result);
  }
  const rows = [];
  tokens.forEach((t, index) => {
    const result = answers.get(index); // a token without balanceOf answers with an error: skipped
    if (!result) return;
    const raw = BigInt(result[0]) + (BigInt(result[1] ?? '0x0') << 128n);
    if (raw > 0n) rows.push(row('starknet', t.symbol, t.address, amount(raw, t.decimals)));
  });
  return rows;
}

// A deposit is an asset and a loan a debt; the vTokens a deposit leaves in the wallet are receipts for the same money.
async function vesu(address) {
  const rows = [], receipts = [];
  for (let page = 1; page <= 10; page += 1) {
    const body = await getJson(`https://api.vesu.xyz/positions?walletAddress=${address}&page=${page}`);
    for (const p of body.data ?? []) {
      if (p.collateralShares?.address) receipts.push(p.collateralShares.address);
      const where = `Vesu ${p.pool?.name ?? 'pool'}`;
      const c = p.collateral, d = p.debt;
      if (c && BigInt(c.value) > 0n) rows.push(row('starknet', c.symbol, c.address, amount(BigInt(c.value), c.decimals),
        { label: `${where}, ${p.type === 'earn' ? 'lent' : 'collateral'}` }));
      if (d && BigInt(d.value) > 0n) rows.push(row('starknet', d.symbol, d.address, amount(BigInt(d.value), d.decimals),
        { label: `${where}, borrowed`, debt: true }));
    }
    if (!body.pagination?.nextPage) break;
  }
  return { rows, receipts };
}

async function pool(address, poolAddress) {
  const result = async (call) => {
    const [reply] = [await rpc(STARK_RPC, [call])].flat();
    if (!reply?.result) throw Object.assign(new Error('not_a_pool'), { code: 'not_a_pool' });
    return reply.result;
  };
  const [, , , token] = await result(starkCall(poolAddress, SEL.params)); // [staker, removed, staking contract, token, commission]
  const [decimals, symbolWords, info] = await Promise.all([result(starkCall(token, SEL.decimals)),
    result(starkCall(token, SEL.symbol)), result(starkCall(poolAddress, SEL.member, [address]))]);
  const symbolFelt = symbolWords.length > 1 ? symbolWords[1] : symbolWords[0]; // a short string, or a ByteArray's first word
  const symbolHex = BigInt(symbolFelt).toString(16);
  const symbol = new TextDecoder().decode(Uint8Array.from((symbolHex.length % 2 ? `0${symbolHex}` : symbolHex).match(/../g) ?? [], (h) => parseInt(h, 16)));
  if (BigInt(info[0]) !== 0n) return []; // Option::None: nothing staked by this address
  const short = `${poolAddress.slice(0, 8)}…`;
  const rows = [];
  for (const [what, felt] of [['staked', info[2]], ['unclaimed rewards', info[3]], ['leaving the pool', info[5]]]) {
    if (BigInt(felt) > 0n) rows.push(row('starknet', symbol, token, amount(BigInt(felt), BigInt(decimals[0])), { label: `${what}, pool ${short}` }));
  }
  return rows;
}

export async function holdings(body) {
  if (body.kind in EVM_CHAINS) return { rows: await evmChain(body.kind, body.address) };
  if (body.kind === 'starknet') return { rows: await starknet(body.address) };
  if (body.kind === 'vesu') return vesu(body.address);
  return { rows: await pool(body.address, body.pool) };
}

// DefiLlama, the one price source; a price under 90% confidence counts as none.
export async function prices(ids) {
  const found = {};
  for (let index = 0; index < ids.length; index += 80) {
    const part = ids.slice(index, index + 80);
    const { coins } = await getJson(`https://coins.llama.fi/prices/current/${part.join(',')}`);
    for (const id of part) if (coins?.[id]?.confidence >= 0.9 && Number.isFinite(coins[id].price)) found[id] = coins[id].price;
  }
  return found;
}
