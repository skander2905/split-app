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

export function isCurrencyCode(code: unknown): code is string {
  return typeof code === 'string' && /^[A-Z]{3}$/.test(code);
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

/**
 * Adds `code` at the official rate, or fills what is still unknown about it.
 * `ratio` = units of `anchor` per 1 `code` today, null when it could not be
 * fetched. A rate the user typed is never overwritten.
 */
export function addCurrency(
  rates: RatesMap,
  code: string,
  anchor: string,
  ratio: number | null,
): RatesMap {
  const current: RateEntry = rates[code] ?? { value: null, official: null };
  if (code === anchor || ratio == null) return { ...rates, [code]: current };

  const anchorEntry = rates[anchor];
  const official =
    current.official ?? (anchorEntry?.official != null ? anchorEntry.official * ratio : null);
  const value =
    current.value ?? (anchorEntry?.value != null ? anchorEntry.value * ratio : null);
  return { ...rates, [code]: { ...current, value, official } };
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

/** Converted balances can be a cent off zero; the biggest balance absorbs it. */
export function zeroSum(balances: Balance[]): Balance[] {
  const residue = parseFloat(balances.reduce((sum, b) => sum + b.amount, 0).toFixed(2));
  if (residue === 0 || balances.length === 0) return balances;
  const biggest = balances.reduce((m, b) => (Math.abs(b.amount) > Math.abs(m.amount) ? b : m));
  return balances.map((b) =>
    b === biggest ? { ...b, amount: parseFloat((b.amount - residue).toFixed(2)) } : b,
  );
}

/**
 * A payment is recorded to the cent in its own currency, so up to half a cent
 * of it is rounding. Seen in a weaker currency that half cent becomes a visible
 * amount (0.005 TND ≈ 0.35 DZD): a debt no bigger than that is already settled.
 */
function dropDust(
  balances: Balance[],
  payments: (PaymentInput & { currency: string })[],
  factor: (currency: string) => number,
): Balance[] {
  const slack: Record<string, number> = {};
  for (const p of payments) {
    const half = 0.005 * factor(p.currency);
    slack[p.fromId] = (slack[p.fromId] ?? 0) + half;
    slack[p.toId] = (slack[p.toId] ?? 0) + half;
  }
  return balances.map((b) => {
    const allowed = slack[b.participantId];
    return allowed && Math.abs(b.amount) <= allowed + 0.005 ? { ...b, amount: 0 } : b;
  });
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

  const factor = (c: string) => rateBetween(rates, c, currency)!;
  const raw = computeBalances(
    participants,
    expenses.map((e) => ({
      paidById: e.paidById,
      amount: e.amount * factor(e.currency),
      splits: e.splits.map((s) => ({ ...s, amount: s.amount * factor(e.currency) })),
    })),
    payments.map((p) => ({ ...p, amount: p.amount * factor(p.currency) })),
  );
  const mixed = [...used].some((c) => c !== currency);
  const balances = mixed ? zeroSum(dropDust(raw, payments, factor)) : raw;

  return { currency, missingRates, balances, transactions: calculateSettlements(balances) };
}
