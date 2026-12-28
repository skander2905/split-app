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
  /** A rate typed by hand: "1 of this currency = `rate` of `to`". */
  typed?: { to: string; rate: number };
  /** Where the rate against the event currency comes from. */
  source?: RateSource;
  /** The currency the event was created in; `official` is measured in it. */
  home?: true;
}

export type RateSource = 'official' | 'typed' | 'exchanges';

export interface RateQuote {
  /** Currency on the left of the "=". */
  from: string;
  amount: number;
  /** Written from the exchange log, not typed. */
  auto?: true;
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

/** Money changed during the trip: `fromAmount` given, `toAmount` received. */
export interface Exchange {
  from: string;
  fromAmount: number;
  to: string;
  toAmount: number;
}

export interface ExchangePair {
  from: string;
  to: string;
  given: number;
  got: number;
  count: number;
}

/**
 * Exchanges added up per pair of currencies, in the direction of the oldest
 * one: `given` of `from` became `got` of `to`.
 */
export function exchangePairs(exchanges: Exchange[]): ExchangePair[] {
  const pairs = new Map<string, ExchangePair>();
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

export function exchangeTotals(exchanges: Exchange[], a: string, b: string): ExchangePair | null {
  const isPair = (p: ExchangePair) => (p.from === a && p.to === b) || (p.from === b && p.to === a);
  return exchangePairs(exchanges).find(isPair) ?? null;
}

const withoutTyped = (rates: RatesMap, code: string): RatesMap => {
  if (!rates[code]?.typed) return rates;
  const { typed: _dropped, ...entry } = rates[code];
  return { ...rates, [code]: entry };
};

/** Forgets a rate typed between the two currencies, whichever side holds it. */
export function clearTyped(rates: RatesMap, a: string, b: string): RatesMap {
  const next = rates[a]?.typed?.to === b ? withoutTyped(rates, a) : rates;
  return next[b]?.typed?.to === a ? withoutTyped(next, b) : next;
}

/** Forgets the rate typed for `code`, and one typed against it from `eventCurrency`. */
function resetTyped(rates: RatesMap, code: string, eventCurrency: string): RatesMap {
  return clearTyped(withoutTyped(rates, code), eventCurrency, code);
}

/** Records "1 code = rate to" as typed by hand; `to` is the side that stays put. */
function setTyped(rates: RatesMap, code: string, to: string, rate: number): RatesMap {
  let next = clearTyped(rates, code, to);
  // The newest typed rate wins: drop the older one that would close a loop.
  const seen = new Set([code]);
  for (let at = to; next[at]?.typed && !seen.has(at); at = next[at].typed!.to) {
    seen.add(at);
    if (next[at].typed!.to === code) next = withoutTyped(next, at);
  }
  const entry = next[code] ?? { value: null, official: null };
  return { ...next, [code]: { ...entry, typed: { to, rate } } };
}

/**
 * Rates saved before sources were tracked: the event's first currency becomes
 * `home`, and a rate that is off the official one counts as typed.
 */
function tracked(rates: RatesMap, eventCurrency: string): RatesMap {
  const codes = Object.keys(rates);
  if (codes.some((c) => rates[c].home)) return rates;
  const home =
    codes.find((c) => rates[c].official === 1 && rates[c].value === 1) ??
    codes.find((c) => rates[c].official === 1) ??
    eventCurrency;
  const next: RatesMap = { ...rates };
  for (const c of codes) {
    if (c === eventCurrency || rates[c].typed) continue;
    const rate = rateBetween(rates, c, eventCurrency);
    const official = officialBetween(rates, c, eventCurrency);
    if (rate != null && (official == null || Math.abs(rate / official - 1) > 1e-9)) {
      next[c] = { ...rates[c], typed: { to: eventCurrency, rate } };
    }
  }
  next[home] = { ...(next[home] ?? { value: 1, official: 1 }), home: true };
  return next;
}

// Freely traded: a street rate against one of these is about the other side.
const STABLE = ['EUR', 'USD', 'GBP', 'CHF', 'JPY', 'CAD', 'AUD'];

type EdgeKind = 'typed' | 'exchanges';
/** value[a] = factor × value[b]. */
interface Edge {
  a: string;
  b: string;
  factor: number;
  kind: EdgeKind;
}

/**
 * Works out every rate from scratch: the official rates, the rates typed by
 * hand and the exchange log. Nothing depends on the order things were done in.
 *
 * Typed rates and exchange averages link currencies into groups. In a group,
 * one currency stays on its official rate and the others follow the links:
 * the home currency if it is there, else a freely traded one. A currency
 * whose rate was typed is never the one that stays. When links contradict
 * each other, a typed rate beats exchanges and older exchanges beat newer.
 *
 * Values do not depend on the event currency, so switching it changes no rate.
 */
export function rebuildRates(
  rates: RatesMap,
  exchanges: Exchange[],
  eventCurrency: string,
  ratio: OfficialRatio,
  /** Currencies that must end up with an entry. */
  extra: string[] = [],
): RatesMap {
  let known = tracked(rates, eventCurrency);
  const pairs = exchangePairs(exchanges);
  const codes = [
    ...new Set([
      ...Object.keys(known),
      eventCurrency,
      ...extra,
      ...pairs.flatMap((p) => [p.from, p.to]),
      ...Object.values(known).flatMap((e) => (e.typed ? [e.typed.to] : [])),
    ]),
  ];
  for (const c of codes) known = fillCurrency(known, c, eventCurrency, ratio);

  const edges: Edge[] = [
    ...codes.flatMap((c): Edge[] => {
      const typed = known[c].typed;
      return typed && typed.to !== c ? [{ a: c, b: typed.to, factor: typed.rate, kind: 'typed' }] : [];
    }),
    ...pairs.map((p): Edge => ({ a: p.from, b: p.to, factor: p.got / p.given, kind: 'exchanges' })),
  ];

  // Keep a link only if it does not contradict the ones kept before it.
  const group = new Map(codes.map((c) => [c, c]));
  const find = (c: string): string => (group.get(c) === c ? c : find(group.get(c)!));
  const links = new Map<string, { to: string; factor: number; kind: EdgeKind }[]>(
    codes.map((c) => [c, []]),
  );
  const typedChildren = new Set<string>();
  for (const { a, b, factor, kind } of edges) {
    if (find(a) === find(b)) continue;
    group.set(find(a), find(b));
    links.get(b)!.push({ to: a, factor, kind });
    links.get(a)!.push({ to: b, factor: 1 / factor, kind });
    if (kind === 'typed') typedChildren.add(a);
  }

  /** Every currency linked to `start`, with the kind of the link it was reached by. */
  const reach = (start: string, visit?: (code: string, from: string, factor: number) => void) => {
    const reached = new Map<string, EdgeKind | null>([[start, null]]);
    const queue = [start];
    for (let i = 0; i < queue.length; i++) {
      for (const link of links.get(queue[i])!) {
        if (reached.has(link.to)) continue;
        reached.set(link.to, link.kind);
        visit?.(link.to, queue[i], link.factor);
        queue.push(link.to);
      }
    }
    return reached;
  };

  const rank = (c: string) =>
    known[c].home ? -1 : STABLE.includes(c) ? STABLE.indexOf(c) : STABLE.length;
  const first = (candidates: string[]) =>
    [...candidates].sort((x, y) => rank(x) - rank(y) || x.localeCompare(y))[0];

  const value: Record<string, number | null> = {};
  const toAnchor = new Map<string, EdgeKind | null>();
  const onOfficial = new Set<string>();
  for (const c of codes) {
    if (toAnchor.has(c)) continue;
    const members = [...reach(c).keys()];
    const official = members.filter((m) => known[m].official != null);
    const free = official.filter((m) => !typedChildren.has(m));
    // No official rate in the group (source down): hold on to a rate we had.
    const anchor =
      first(free.length ? free : official) ?? first(members.filter((m) => known[m].value != null));
    if (!anchor) {
      for (const m of members) {
        value[m] = null;
        toAnchor.set(m, null);
      }
      continue;
    }
    value[anchor] = known[anchor].official ?? known[anchor].value;
    const reached = reach(anchor, (code, from, factor) => {
      value[code] = value[from]! * factor;
    });
    for (const [m, kind] of reached) {
      toAnchor.set(m, kind);
      if (known[anchor].official != null) onOfficial.add(m);
    }
  }

  // What a currency's rate against the event currency hangs on: its own link
  // first, else the event currency's, else both are on their official rate.
  const fromEvent = reach(eventCurrency);
  const sourceOf = (c: string): RateSource | undefined => {
    if (c === eventCurrency || value[c] == null || value[eventCurrency] == null) return undefined;
    const linked = fromEvent.get(c);
    if (linked) return linked;
    if (!onOfficial.has(c) || !onOfficial.has(eventCurrency)) return undefined;
    return toAnchor.get(c) ?? toAnchor.get(eventCurrency) ?? 'official';
  };

  // The pair with the event currency reads as its exchange totals: "100 EUR = 27300 DZD".
  const direct = (c: string) =>
    links.get(c)!.some((l) => l.to === eventCurrency && l.kind === 'exchanges')
      ? exchangeTotals(exchanges, c, eventCurrency)
      : null;

  const next: RatesMap = {};
  for (const c of Object.keys(known)) {
    const { source: _old, quote, ...entry } = known[c];
    const source = sourceOf(c);
    const totals = c === eventCurrency ? null : direct(c);
    const shown: RateQuote | undefined = totals
      ? { from: totals.from, amount: parseFloat(totals.given.toFixed(6)), auto: true }
      : quote?.auto
        ? undefined
        : quote;
    next[c] = {
      ...entry,
      value: value[c] ?? null,
      ...(source && { source }),
      ...(shown && { quote: shown }),
    };
  }
  return next;
}

/** Types "1 from = rate to" by hand. One side is the event currency, which stays put. */
export function typeRate(
  rates: RatesMap,
  exchanges: Exchange[],
  from: string,
  to: string,
  rate: number,
  eventCurrency: string,
  ratio: OfficialRatio,
): RatesMap {
  const other = from === eventCurrency ? to : from;
  const typed = setTyped(rates, other, eventCurrency, from === other ? rate : 1 / rate);
  return rebuildRates(typed, exchanges, eventCurrency, ratio);
}

/** Forgets the rate typed for `code`: back to its exchanges, else to the official rate. */
export function untypeRate(
  rates: RatesMap,
  exchanges: Exchange[],
  code: string,
  eventCurrency: string,
  ratio: OfficialRatio,
): RatesMap {
  // Built once first, so a rate from before sources were tracked counts as typed.
  const before = rebuildRates(rates, exchanges, eventCurrency, ratio, [code]);
  return rebuildRates(resetTyped(before, code, eventCurrency), exchanges, eventCurrency, ratio);
}

export interface RateChange {
  from: string;
  to: string;
  rate: number;
  /** Null when there was no rate before. */
  previous: number | null;
  /** Left-hand amount the pair is quoted with. */
  amount: number;
  source?: RateSource;
}

/**
 * The rates against the event currency that differ between two states, each
 * written the way it is quoted, else with the stronger currency on the left.
 */
export function changedRates(
  before: RatesMap,
  after: RatesMap,
  eventCurrency: string,
): RateChange[] {
  const changes: RateChange[] = [];
  for (const code of Object.keys(after)) {
    if (code === eventCurrency) continue;
    const now = rateBetween(after, code, eventCurrency);
    if (now == null) continue;
    const was = rateBetween(before, code, eventCurrency);
    const source = after[code].source;
    if (was != null ? Math.abs(now / was - 1) < 1e-9 : source === 'official') continue;

    const quote = quoteFor(after, code, eventCurrency);
    const codeFirst = quote ? quote.from === code : now >= 1;
    const [from, to] = codeFirst ? [code, eventCurrency] : [eventCurrency, code];
    changes.push({
      from,
      to,
      rate: rateBetween(after, from, to)!,
      previous: rateBetween(before, from, to),
      amount: quote?.amount ?? 1,
      ...(source && { source }),
    });
  }
  return changes;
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
