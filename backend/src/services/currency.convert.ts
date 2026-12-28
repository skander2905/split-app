// ─── Currency conversion (pure, no I/O) ───────────────────────────────────────
import {
  calculateSettlements,
  computeBalances,
  type Balance,
  type ExpenseInput,
  type ParticipantInput,
  type PaymentInput,
  type Transaction,
} from './settlement.algorithm';

export const DEFAULT_CURRENCY = 'TND';

/**
 * `value` is what 1 unit of the currency is worth in a shared pivot, so any
 * pair converts as value[from] / value[to] and all pairs stay consistent.
 * `official` is the same thing at the official rate; null when it was never
 * fetched. A null `value` means the rate is still unknown.
 */
export interface RateEntry {
  value: number | null;
  official: number | null;
  /** How people quote this rate, e.g. "10 DZD = …": display only. */
  quote?: RateQuote;
}

export interface RateQuote {
  /** Currency on the left of the "=". */
  from: string;
  amount: number;
}
export type RatesMap = Record<string, RateEntry>;

// The codes the app offers (same list as the frontend picker). Fixed, so that
// checking a code never depends on the rate source being reachable.
const CURRENCIES = new Set(
  'AED AFN ALL AMD ANG AOA ARS AUD AWG AZN BAM BBD BDT BGN BHD BIF BMD BND BOB BRL BSD BTN BWP BYN BZD CAD CDF CHF CLP CNY COP CRC CUP CVE CZK DJF DKK DOP DZD EGP ERN ETB EUR FJD FKP GBP GEL GHS GIP GMD GNF GTQ GYD HKD HNL HTG HUF IDR ILS INR IQD IRR ISK JMD JOD JPY KES KGS KHR KMF KRW KWD KYD KZT LAK LBP LKR LRD LSL LYD MAD MDL MGA MKD MMK MNT MOP MRU MUR MVR MWK MXN MYR MZN NAD NGN NIO NOK NPR NZD OMR PAB PEN PGK PHP PKR PLN PYG QAR RON RSD RUB RWF SAR SBD SCR SDG SEK SGD SHP SLE SOS SRD SSP STN SYP SZL THB TJS TMT TND TOP TRY TTD TWD TZS UAH UGX USD UYU UZS VES VND VUV WST XAF XCD XOF XPF YER ZAR ZMW ZWG'.split(
    ' ',
  ),
);

export function isCurrencyCode(code: unknown): code is string {
  return typeof code === 'string' && CURRENCIES.has(code);
}

/** Events created before multi-currency have no rates: their currency is the pivot. */
export function normalizeRates(raw: unknown, eventCurrency: string): RatesMap {
  const rates: RatesMap =
    raw && typeof raw === 'object' && !Array.isArray(raw) ? { ...(raw as RatesMap) } : {};
  if (!rates[eventCurrency]) rates[eventCurrency] = { value: 1, official: 1 };
  return rates;
}

/** Units of `to` per 1 `from`, or null when a rate is missing. */
export function rateBetween(rates: RatesMap, from: string, to: string): number | null {
  if (from === to) return 1;
  const a = rates[from]?.value;
  const b = rates[to]?.value;
  return a != null && b != null ? a / b : null;
}

export function officialBetween(rates: RatesMap, from: string, to: string): number | null {
  if (from === to) return 1;
  const a = rates[from]?.official;
  const b = rates[to]?.official;
  return a != null && b != null ? a / b : null;
}

/** Units of `to` per 1 `from` at today's official rate, null when unknown. */
export type OfficialRatio = (from: string, to: string) => number | null;

/**
 * Adds `code` at the official rate, or fills what is still unknown about it.
 * A rate the user typed is never overwritten.
 */
export function fillCurrency(
  rates: RatesMap,
  code: string,
  eventCurrency: string,
  ratio: OfficialRatio,
): RatesMap {
  const current: RateEntry = rates[code] ?? { value: null, official: null };
  let { value, official } = current;

  if (official == null) {
    // Any currency with a known official value can anchor this one.
    const known = (c: string) => c !== code && rates[c]?.official != null;
    const anchor = known(eventCurrency) ? eventCurrency : Object.keys(rates).find(known);
    const r = anchor ? ratio(code, anchor) : null;
    if (r != null) official = rates[anchor!].official! * r;
  }
  if (value == null && code !== eventCurrency) {
    const base = rates[eventCurrency]?.value;
    const r = ratio(code, eventCurrency);
    if (base != null && r != null) value = base * r;
  }
  return { ...rates, [code]: { ...current, value, official } };
}

/** `fillCurrency` with one known ratio: units of `anchor` per 1 `code`. */
export function addCurrency(
  rates: RatesMap,
  code: string,
  anchor: string,
  ratio: number | null,
): RatesMap {
  return fillCurrency(rates, code, anchor, (_from, to) => (to === anchor ? ratio : null));
}

/**
 * Sets "1 from = rate to". The event currency stays fixed and the other one
 * moves, unless one side has no value yet (then that side is filled in).
 */
export function setPairRate(
  rates: RatesMap,
  from: string,
  to: string,
  rate: number,
  eventCurrency: string,
): RatesMap {
  const a = rates[from]?.value ?? null;
  const b = rates[to]?.value ?? null;
  if (a == null && b == null) throw new Error('Both currencies have no rate yet.');

  const moveTo = a != null && (b == null || from === eventCurrency);
  return moveTo
    ? { ...rates, [to]: { ...(rates[to] ?? { official: null }), value: a! / rate } }
    : { ...rates, [from]: { ...(rates[from] ?? { official: null }), value: rate * b! } };
}

/** Remembers how the `code`/event pair was typed, so it is shown the same way. */
export function setQuote(rates: RatesMap, code: string, quote: RateQuote): RatesMap {
  return { ...rates, [code]: { ...rates[code], quote } };
}

/** The quote for the `code`/event pair, if it still names one of the two. */
export function quoteFor(rates: RatesMap, code: string, eventCurrency: string): RateQuote | null {
  const quote = rates[code]?.quote;
  return quote && (quote.from === code || quote.from === eventCurrency) ? quote : null;
}

/**
 * The quote lives on the non-event currency. When the event switches between
 * the two, hand it to the other one so the pair keeps reading the same.
 */
export function moveQuote(rates: RatesMap, oldCurrency: string, newCurrency: string): RatesMap {
  const quote = quoteFor(rates, newCurrency, oldCurrency);
  if (!quote) return rates;
  const { quote: _moved, ...entry } = rates[newCurrency];
  return { ...rates, [newCurrency]: entry, [oldCurrency]: { ...rates[oldCurrency], quote } };
}

/** Puts the `code`/event pair back on the official rate; null if it is unknown. */
export function resetPair(rates: RatesMap, code: string, eventCurrency: string): RatesMap | null {
  const official = officialBetween(rates, code, eventCurrency);
  const base = rates[eventCurrency]?.value;
  if (official == null || base == null) return null;
  return { ...rates, [code]: { ...rates[code], value: base * official } };
}

/** Money changed during the trip: `fromAmount` given, `toAmount` received. */
export interface Exchange {
  from: string;
  fromAmount: number;
  to: string;
  toAmount: number;
}

/**
 * All exchanges between two currencies added up, in the direction of the
 * oldest one: `given` of `from` became `got` of `to`. Null when there is none.
 */
export function exchangeTotals(exchanges: Exchange[], a: string, b: string) {
  const pair = exchanges.filter(
    (x) => (x.from === a && x.to === b) || (x.from === b && x.to === a),
  );
  if (pair.length === 0) return null;
  const { from, to } = pair[0];
  let given = 0;
  let got = 0;
  for (const x of pair) {
    given += x.from === from ? x.fromAmount : x.toAmount;
    got += x.from === from ? x.toAmount : x.fromAmount;
  }
  return { from, to, given, got, count: pair.length };
}

/**
 * Sets the pair's rate to the average of its exchanges. The event currency
 * stays fixed; between two other currencies, the one first given does.
 * With no exchange left, the pair goes back to the official rate.
 */
export function applyExchanges(
  rates: RatesMap,
  exchanges: Exchange[],
  a: string,
  b: string,
  eventCurrency: string,
): RatesMap {
  const totals = exchangeTotals(exchanges, a, b);
  const keep = a === eventCurrency || b === eventCurrency ? eventCurrency : (totals?.from ?? a);
  const move = keep === a ? b : a;
  const kept = rates[keep]?.value ?? null;
  const moved = rates[move]?.value ?? null;

  if (!totals) {
    const official = officialBetween(rates, move, keep);
    return official == null || kept == null
      ? rates
      : { ...rates, [move]: { ...rates[move], value: kept * official } };
  }

  // Units of `move` per 1 `keep`.
  const rate = totals.from === keep ? totals.got / totals.given : totals.given / totals.got;
  let next: RatesMap;
  if (kept != null) {
    next = { ...rates, [move]: { ...(rates[move] ?? { official: null }), value: kept / rate } };
  } else if (moved != null) {
    next = { ...rates, [keep]: { ...(rates[keep] ?? { official: null }), value: moved * rate } };
  } else {
    return rates; // neither side has a rate yet to hang this one on
  }
  // Shown as the totals: "100 EUR = 27300 DZD".
  return keep === eventCurrency
    ? setQuote(next, move, { from: totals.from, amount: parseFloat(totals.given.toFixed(6)) })
    : next;
}

/**
 * Rounds to cents without changing the total: a stray cent goes to whoever
 * was rounded the furthest, so nobody is more than a cent off.
 */
export function roundZeroSum(amounts: number[]): number[] {
  const cents = amounts.map((a) => Math.round(a * 100));
  const total = Math.round(amounts.reduce((sum, a) => sum + a, 0) * 100);
  let stray = cents.reduce((sum, c) => sum + c, 0) - total;
  const step = Math.sign(stray);
  while (stray !== 0) {
    let pick = -1;
    let best = -Infinity;
    cents.forEach((c, i) => {
      if (c === 0) return; // nobody starts owing a cent out of rounding
      // Prefer not to round an amount away entirely.
      const score = (c - amounts[i] * 100) * step - (c === step ? 10 : 0);
      if (score > best) [best, pick] = [score, i];
    });
    if (pick < 0) break;
    cents[pick] -= step;
    stray -= step;
  }
  return cents.map((c) => c / 100);
}

/**
 * Exact balances in the pivot, with what counts as settled already at zero.
 * Decided here, before converting, so every currency shows the same answer.
 *
 * A payment is recorded to the cent in its own currency, so half a cent of it
 * is rounding; `cent` is half a cent of the strongest currency in play, below
 * which a debt cannot be shown at all. A debt within those is settled.
 */
function settledBalances(
  participants: ParticipantInput[],
  expenses: (ExpenseInput & { currency: string })[],
  payments: (PaymentInput & { currency: string })[],
  worth: (currency: string) => number,
  cent: number,
): number[] {
  const index = new Map(participants.map((p, i) => [p.id, i]));
  const exact = participants.map(() => 0);
  const slack = participants.map(() => cent);
  const add = (id: string, amount: number) => {
    const i = index.get(id);
    if (i !== undefined) exact[i] += amount;
  };

  for (const e of expenses) {
    add(e.paidById, e.amount * worth(e.currency));
    for (const s of e.splits) add(s.participantId, -s.amount * worth(e.currency));
  }
  for (const p of payments) {
    add(p.fromId, p.amount * worth(p.currency));
    add(p.toId, -p.amount * worth(p.currency));
    for (const id of [p.fromId, p.toId]) {
      const i = index.get(id);
      if (i !== undefined) slack[i] += 0.005 * worth(p.currency);
    }
  }

  const total = exact.reduce((sum, b) => sum + b, 0);
  const open = exact.map((b, i) => (Math.abs(b) <= slack[i] * (1 + 1e-9) ? 0 : b));
  // What was dropped has to go somewhere: the biggest balance absorbs it.
  const dropped = open.reduce((sum, b) => sum + b, 0) - total;
  const biggest = open.reduce((m, b, i) => (Math.abs(b) > Math.abs(open[m]) ? i : m), 0);
  if (open[biggest] !== 0) open[biggest] -= dropped;
  return open;
}

export interface SettlementResult {
  currency: string;
  /** Currencies in use that cannot be converted yet. */
  missingRates: string[];
  balances: Balance[];
  transactions: Transaction[];
}

/**
 * Balances and settlements in the event currency. Expenses and payments keep
 * their own currency and are converted here, on every read.
 */
export function settleInCurrency(
  currency: string,
  rates: RatesMap,
  participants: ParticipantInput[],
  expenses: (ExpenseInput & { currency: string })[],
  payments: (PaymentInput & { currency: string })[],
): SettlementResult {
  const used = new Set([...expenses, ...payments].map((x) => x.currency));
  const missingRates = [...used].filter((c) => rateBetween(rates, c, currency) == null);
  if (missingRates.length > 0) {
    return { currency, missingRates, balances: [], transactions: [] };
  }

  // One currency throughout: nothing to convert, plain cents as before.
  if (![...used].some((c) => c !== currency)) {
    const balances = computeBalances(participants, expenses, payments);
    return { currency, missingRates, balances, transactions: calculateSettlements(balances) };
  }

  const worth = (c: string) => rates[c]!.value!;
  const cent = 0.005 * Math.max(...[...used, currency].map(worth));
  const open = settledBalances(participants, expenses, payments, worth, cent);
  const amounts = roundZeroSum(open.map((b) => b / worth(currency)));
  const balances = participants.map((p, i) => ({
    participantId: p.id,
    name: p.name,
    amount: amounts[i],
  }));

  return { currency, missingRates, balances, transactions: calculateSettlements(balances) };
}
