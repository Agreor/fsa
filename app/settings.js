export const CURRENCIES = ['EUR', 'THB'];

export function convertedHeading(currency) {
  return `In ${CURRENCIES.includes(currency) ? currency : 'EUR'}`;
}

export function createCurrencySetting(storage) {
  return {
    get() {
      try {
        const value = storage.getItem('fsa.currency');
        return CURRENCIES.includes(value) ? value : 'EUR';
      } catch { return 'EUR'; }
    },
    set(currency) {
      if (!CURRENCIES.includes(currency)) throw new TypeError('Unsupported currency');
      try { storage.setItem('fsa.currency', currency); } catch {}
      return currency;
    },
  };
}

// 1234567 -> "1,234,567": a comma every three digits so large amounts can be read at a glance.
export const groupDigits = (digits) => String(digits).replace(/\B(?=(\d{3})+(?!\d))/g, ',');

// The chosen display currency. Its code is left off every amount, because the top bar already names it; an amount
// in any other currency keeps its code. Unset (as in tests), every amount carries its code.
let shown = null;
// The page also names its display currency, so a check knows which currency the data-minor figures are in.
export const showCurrency = (code) => { shown = code; globalThis.document?.documentElement?.setAttribute('data-ccy', code); };
export const shownCurrency = () => shown;
// The code at the end of an amount text, or '' when it was left off.
export const codeOf = (text) => /(?<=\d) ([A-Z]{3})$/.exec(text)?.[1] ?? '';

export function formatAmount(minor, currency) {
  const value = BigInt(minor);
  const sign = value < 0n ? '-' : '';
  const magnitude = value < 0n ? -value : value;
  return `${sign}${groupDigits(magnitude / 100n)}.${String(magnitude % 100n).padStart(2, '0')}${currency === shown ? '' : ` ${currency}`}`;
}
