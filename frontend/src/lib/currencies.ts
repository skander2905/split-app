import type { Exchange, RateQuote, RatesMap } from '@/types';

export const DEFAULT_CURRENCY = 'TND';

/** Shown first in every currency picker. */
export const COMMON_CURRENCIES = ['TND', 'DZD', 'EUR', 'USD', 'MAD', 'LYD', 'EGP', 'GBP', 'TRY', 'SAR', 'AED'];

// Codes the rate source (open.er-api.com) knows.
export const CURRENCIES =
  'AED AFN ALL AMD ANG AOA ARS AUD AWG AZN BAM BBD BDT BGN BHD BIF BMD BND BOB BRL BSD BTN BWP BYN BZD CAD CDF CHF CLP CNY COP CRC CUP CVE CZK DJF DKK DOP DZD EGP ERN ETB EUR FJD FKP GBP GEL GHS GIP GMD GNF GTQ GYD HKD HNL HTG HUF IDR ILS INR IQD IRR ISK JMD JOD JPY KES KGS KHR KMF KRW KWD KYD KZT LAK LBP LKR LRD LSL LYD MAD MDL MGA MKD MMK MNT MOP MRU MUR MVR MWK MXN MYR MZN NAD NGN NIO NOK NPR NZD OMR PAB PEN PGK PHP PKR PLN PYG QAR RON RSD RUB RWF SAR SBD SCR SDG SEK SGD SHP SLE SOS SRD SSP STN SYP SZL THB TJS TMT TND TOP TRY TTD TWD TZS UAH UGX USD UYU UZS VES VND VUV WST XAF XCD XOF XPF YER ZAR ZMW ZWG'.split(
    ' ',
  );

const names = new Intl.DisplayNames(['en'], { type: 'currency' });

export function currencyName(code: string): string {
  try {
    return names.of(code) ?? code;
  } catch {
    return code;
  }
}

/** Units of `to` per 1 `from`, or null when a rate is missing. Mirrors the backend. */
export function rateBetween(rates: RatesMap, from: string, to: string): number | null {
  if (from === to) return 1;
  const a = rates[from]?.value;
  const b = rates[to]?.value;
  return a != null && b != null ? a / b : null;
}

/** True when the pair no longer follows the official rate (or has none to follow). */
export function isCustomRate(rates: RatesMap, code: string, eventCurrency: string): boolean {
  const a = rates[code]?.official;
  const b = rates[eventCurrency]?.official;
  const rate = rateBetween(rates, code, eventCurrency);
  if (rate == null) return false;
  if (a == null || b == null) return true;
  return Math.abs(rate / (a / b) - 1) > 1e-9;
}

/** True when the reset button has a typed rate to undo for this row. */
export function hasTypedRate(rates: RatesMap, code: string, eventCurrency: string): boolean {
  // A server that does not track sources: any rate off the official one was typed.
  if (!Object.values(rates).some((entry) => entry.home)) {
    return isCustomRate(rates, code, eventCurrency);
  }
  return rates[code]?.typed != null || rates[eventCurrency]?.typed?.to === code;
}

/** "1 EUR = 273 DZD", the stronger currency on the left. */
export function rateText(from: string, to: string, rate: number): string {
  return rate >= 1
    ? `1 ${from} = ${formatRate(rate)} ${to}`
    : `1 ${to} = ${formatRate(1 / rate)} ${from}`;
}

/** How the `code`/event pair was last typed, if that still names one of the two. */
export function quoteFor(rates: RatesMap, code: string, eventCurrency: string): RateQuote | null {
  const quote = rates[code]?.quote;
  return quote && (quote.from === code || quote.from === eventCurrency) ? quote : null;
}

/** Exchanges added up per pair of currencies, in the direction of the oldest one. */
export function exchangePairs(exchanges: Exchange[]) {
  const pairs = new Map<
    string,
    { from: string; to: string; given: number; got: number; count: number }
  >();
  for (const x of exchanges) {
    const key = [x.from, x.to].sort().join('/');
    const pair = pairs.get(key) ?? { from: x.from, to: x.to, given: 0, got: 0, count: 0 };
    pair.given += x.from === pair.from ? x.fromAmount : x.toAmount;
    pair.got += x.from === pair.from ? x.toAmount : x.fromAmount;
    pair.count += 1;
    pairs.set(key, pair);
  }
  return [...pairs.values()];
}

/** "1 EUR = 271 DZD" for an exchange, the stronger currency on the left. */
export function exchangeRateText(
  from: string,
  fromAmount: number,
  to: string,
  toAmount: number,
): string {
  return rateText(from, to, toAmount / fromAmount);
}

export function formatRate(rate: number): string {
  return parseFloat(rate.toPrecision(6)).toString();
}
