import { describe, it, expect } from 'vitest';
import {
  addCurrency,
  exchangeTotals,
  fillCurrency,
  isCurrencyCode,
  moveQuote,
  normalizeRates,
  officialBetween,
  quoteFor,
  rateBetween,
  rebuildRates,
  setQuote,
  settleInCurrency,
  roundZeroSum,
  typeRate,
  untypeRate,
  type RatesMap,
} from './currency.convert';
import { splitShares } from './expense.split';

const people = [
  { id: 'ali', name: 'Ali' },
  { id: 'sami', name: 'Sami' },
  { id: 'nour', name: 'Nour' },
];
const ids = people.map((p) => p.id);

const expense = (paidById: string, amount: number, currency: string) => ({
  paidById,
  amount,
  currency,
  splits: splitShares(amount, ids),
});

// No rate source in these tests: official rates are the ones already in the map.
const noFeed = () => null;
const setPairRate = (rates: RatesMap, from: string, to: string, rate: number, currency: string) =>
  typeRate(rates, [], from, to, rate, currency, noFeed);
const resetPair = (rates: RatesMap, code: string, currency: string) =>
  untypeRate(rates, [], code, currency, noFeed);

/** TND event, DZD added at the official 45 DZD per TND. */
const official = (): RatesMap =>
  addCurrency(normalizeRates({}, 'TND'), 'DZD', 'TND', 1 / 45);

describe('rates', () => {
  it('treats an old event without rates as single-currency', () => {
    const rates = normalizeRates({}, 'TND');
    expect(rates).toEqual({ TND: { value: 1, official: 1 } });
    expect(rateBetween(rates, 'TND', 'TND')).toBe(1);
    expect(rateBetween(rates, 'DZD', 'TND')).toBeNull();
  });

  it('adds a currency at the official rate', () => {
    const rates = official();
    expect(rateBetween(rates, 'TND', 'DZD')).toBeCloseTo(45);
    expect(officialBetween(rates, 'TND', 'DZD')).toBeCloseTo(45);
  });

  it('leaves the rate unknown when the official one cannot be fetched', () => {
    const rates = addCurrency(normalizeRates({}, 'TND'), 'DZD', 'TND', null);
    expect(rateBetween(rates, 'DZD', 'TND')).toBeNull();
    // A typed rate fills it in, and a later fetch only adds the official side.
    const typed = setPairRate(rates, 'TND', 'DZD', 70, 'TND');
    expect(rateBetween(typed, 'TND', 'DZD')).toBeCloseTo(70);
    const fetched = addCurrency(typed, 'DZD', 'TND', 1 / 45);
    expect(rateBetween(fetched, 'TND', 'DZD')).toBeCloseTo(70);
    expect(officialBetween(fetched, 'TND', 'DZD')).toBeCloseTo(45);
  });

  it('keeps a custom rate in both directions and keeps the official one for reset', () => {
    const custom = setPairRate(official(), 'TND', 'DZD', 70, 'TND');
    expect(rateBetween(custom, 'TND', 'DZD')).toBeCloseTo(70);
    expect(rateBetween(custom, 'DZD', 'TND')).toBeCloseTo(1 / 70);
    expect(officialBetween(custom, 'TND', 'DZD')).toBeCloseTo(45);
    expect(rateBetween(resetPair(custom, 'DZD', 'TND'), 'TND', 'DZD')).toBeCloseTo(45);
  });

  it('moves only the edited pair when the event has three currencies', () => {
    let rates = addCurrency(official(), 'EUR', 'TND', 3.34);
    rates = setPairRate(rates, 'TND', 'DZD', 70, 'TND');
    expect(rateBetween(rates, 'EUR', 'TND')).toBeCloseTo(3.34);
    // Any pair is reachable and consistent through the pivot.
    expect(rateBetween(rates, 'EUR', 'DZD')).toBeCloseTo(3.34 * 70);
    // Editing from the DZD side moves EUR and leaves TND/DZD alone.
    rates = setPairRate(rates, 'EUR', 'DZD', 250, 'DZD');
    expect(rateBetween(rates, 'EUR', 'DZD')).toBeCloseTo(250);
    expect(rateBetween(rates, 'TND', 'DZD')).toBeCloseTo(70);
  });
});

describe('fillCurrency', () => {
  const table: Record<string, number> = { TND: 1, DZD: 45, EUR: 0.3 }; // per TND
  const ratio = (from: string, to: string) =>
    table[from] && table[to] ? table[to] / table[from] : null;

  it('adds a new currency at the official rate against the event currency', () => {
    const street = setPairRate(official(), 'TND', 'DZD', 70, 'TND');
    const rates = fillCurrency(street, 'EUR', 'DZD', ratio);
    expect(rateBetween(rates, 'EUR', 'DZD')).toBeCloseTo(150);
    expect(officialBetween(rates, 'EUR', 'TND')).toBeCloseTo(1 / 0.3);
  });

  it('fills the official rate later and keeps the rate that was typed', () => {
    const down = fillCurrency(normalizeRates({}, 'TND'), 'DZD', 'TND', () => null);
    const typed = setPairRate(down, 'TND', 'DZD', 70, 'TND');
    // The event has moved to DZD since: TND anchors it instead.
    const healed = fillCurrency(typed, 'DZD', 'DZD', ratio);
    expect(rateBetween(healed, 'TND', 'DZD')).toBeCloseTo(70);
    expect(officialBetween(healed, 'TND', 'DZD')).toBeCloseTo(45);
  });

  it('leaves an unknown code without a rate', () => {
    const rates = fillCurrency(official(), 'XXX', 'TND', ratio);
    expect(rates.XXX).toEqual({ value: null, official: null });
  });
});

describe('exchanges', () => {
  const table: Record<string, number> = { TND: 1, DZD: 45, EUR: 0.3 }; // per TND
  const ratio = (from: string, to: string) =>
    table[from] && table[to] ? table[to] / table[from] : null;
  const x = (from: string, fromAmount: number, to: string, toAmount: number) => ({
    from, fromAmount, to, toAmount,
  });

  it('adds up a pair in the direction of its oldest exchange', () => {
    const log = [x('EUR', 50, 'DZD', 13550), x('TND', 10, 'EUR', 3), x('DZD', 13750, 'EUR', 50)];
    expect(exchangeTotals(log, 'DZD', 'EUR')).toEqual({
      from: 'EUR', to: 'DZD', given: 100, got: 27300, count: 2,
    });
    expect(exchangeTotals(log, 'TND', 'DZD')).toBeNull();
  });

  it('settles a trip at the averaged rate', () => {
    const rates = rebuildRates(
      normalizeRates({}, 'TND'),
      [x('TND', 50, 'DZD', 3400), x('TND', 50, 'DZD', 3600)],
      'TND',
      ratio,
    );
    const { transactions } = settleInCurrency(
      'DZD', rates, people, [expense('ali', 90, 'TND'), expense('sami', 6000, 'DZD')], [],
    );
    expect(transactions.map((t) => [t.from, t.to, t.amount])).toEqual([
      ['Nour', 'Ali', 2200],
      ['Nour', 'Sami', 1900],
    ]);
  });
});

describe('isCurrencyCode', () => {
  it('accepts only the codes the app offers', () => {
    expect(isCurrencyCode('DZD')).toBe(true);
    for (const bad of ['ZZZ', 'dzd', 'DZ', '', null, 12]) expect(isCurrencyCode(bad)).toBe(false);
  });
});

describe('settleInCurrency', () => {
  const rates = setPairRate(official(), 'TND', 'DZD', 70, 'TND');
  const expenses = [expense('ali', 90, 'TND'), expense('sami', 6000, 'DZD')];

  it('settles a Tunisia + Algeria trip in DZD at the custom rate', () => {
    const { balances, transactions, missingRates } = settleInCurrency(
      'DZD', rates, people, expenses, [],
    );
    expect(missingRates).toEqual([]);
    const byId = Object.fromEntries(balances.map((b) => [b.participantId, b.amount]));
    expect(byId).toEqual({ ali: 2200, sami: 1900, nour: -4100 });
    expect(transactions).toEqual([
      { from: 'Nour', fromId: 'nour', to: 'Ali', toId: 'ali', amount: 2200 },
      { from: 'Nour', fromId: 'nour', to: 'Sami', toId: 'sami', amount: 1900 },
    ]);
  });

  it('shows the same debts in TND after switching the event currency', () => {
    const { transactions } = settleInCurrency('TND', rates, people, expenses, []);
    expect(transactions.map((t) => [t.from, t.to, t.amount])).toEqual([
      ['Nour', 'Ali', 31.43],
      ['Nour', 'Sami', 27.14],
    ]);
  });

  it('counts a payment made in one currency after switching to the other', () => {
    const paid = [{ fromId: 'nour', toId: 'ali', amount: 2200, currency: 'DZD' }];
    const { transactions } = settleInCurrency('TND', rates, people, expenses, paid);
    expect(transactions.map((t) => [t.from, t.to, t.amount])).toEqual([['Nour', 'Sami', 27.14]]);
  });

  it('reports currencies that have no rate instead of guessing', () => {
    const noRate = addCurrency(normalizeRates({}, 'TND'), 'DZD', 'TND', null);
    const result = settleInCurrency('TND', noRate, people, expenses, []);
    expect(result.missingRates).toEqual(['DZD']);
    expect(result.transactions).toEqual([]);
  });

  it('treats the half cents left by payments as settled, in every currency', () => {
    // 31.43 + 27.14 TND pays for 4100 DZD of debt at 70: 0.10 DZD short.
    const paid = [
      { fromId: 'nour', toId: 'ali', amount: 31.43, currency: 'TND' },
      { fromId: 'nour', toId: 'sami', amount: 27.14, currency: 'TND' },
    ];
    for (const view of ['TND', 'DZD']) {
      const { balances, transactions } = settleInCurrency(view, rates, people, expenses, paid);
      expect(transactions).toEqual([]);
      expect(balances.map((b) => b.amount)).toEqual([0, 0, 0]);
    }
  });

  it('still shows a real small debt of someone who has not paid', () => {
    const small = [expense('ali', 3, 'DZD'), expense('ali', 0.03, 'TND')];
    for (const view of ['TND', 'DZD']) {
      const { transactions } = settleInCurrency(view, rates, people, small, []);
      expect(transactions.map((t) => t.to)).toEqual(['Ali', 'Ali']);
    }
  });

  it('re-values a recorded payment when the rate is changed afterwards', () => {
    const paid = [
      { fromId: 'nour', toId: 'ali', amount: 2200, currency: 'DZD' },
      { fromId: 'nour', toId: 'sami', amount: 1900, currency: 'DZD' },
    ];
    expect(settleInCurrency('DZD', rates, people, expenses, paid).transactions).toEqual([]);
    const official45 = resetPair(rates, 'DZD', 'TND');
    const { transactions } = settleInCurrency('DZD', official45, people, expenses, paid);
    // At 45 Ali's 90 TND is worth 4050 DZD, not 6300: he was overpaid by 1500.
    expect(transactions.map((t) => [t.from, t.amount])).toEqual([['Ali', 750], ['Ali', 750]]);
  });

  it('always produces balances that sum to zero', () => {
    const odd = setPairRate(official(), 'TND', 'DZD', 44.37, 'TND');
    const many = [
      expense('ali', 33.33, 'TND'),
      expense('sami', 1234.56, 'DZD'),
      expense('nour', 17.01, 'TND'),
      expense('ali', 999.99, 'DZD'),
    ];
    for (const currency of ['TND', 'DZD']) {
      const { balances } = settleInCurrency(currency, odd, people, many, []);
      const sum = balances.reduce((s, b) => s + b.amount, 0);
      expect(Math.abs(sum)).toBeLessThan(0.005);
    }
  });
});

describe('roundZeroSum', () => {
  it('takes the stray cent from whoever was rounded the furthest', () => {
    expect(roundZeroSum([10.006, -4.002, -6.004])).toEqual([10, -4, -6]);
  });

  it('rounds nobody away and leaves a zero at zero', () => {
    expect(roundZeroSum([0.006, 0.006, -0.012, 0])).toEqual([0.01, 0.01, -0.02, 0]);
  });
});

describe('rate quote', () => {
  const quoted = setQuote(
    setPairRate(official(), 'DZD', 'TND', 0.14 / 10, 'TND'),
    'DZD',
    { from: 'DZD', amount: 10 },
  );

  it('keeps "10 DZD = 0.14 TND" as typed, through a reset', () => {
    expect(rateBetween(quoted, 'DZD', 'TND')! * 10).toBeCloseTo(0.14);
    expect(quoteFor(quoted, 'DZD', 'TND')).toEqual({ from: 'DZD', amount: 10 });
    expect(quoteFor(resetPair(quoted, 'DZD', 'TND'), 'DZD', 'TND')).toEqual({
      from: 'DZD',
      amount: 10,
    });
  });

  it('follows the pair when the event switches to the other currency', () => {
    const switched = moveQuote(quoted, 'TND', 'DZD');
    expect(quoteFor(switched, 'TND', 'DZD')).toEqual({ from: 'DZD', amount: 10 });
    expect(switched.DZD.quote).toBeUndefined();
  });

  it('ignores a quote about a currency that is no longer in the pair', () => {
    const third = addCurrency(quoted, 'EUR', 'TND', 3.34);
    // Event moves to EUR: the DZD quote was about TND, so the row falls back.
    expect(quoteFor(moveQuote(third, 'TND', 'EUR'), 'DZD', 'EUR')).toEqual({
      from: 'DZD',
      amount: 10,
    });
    const tndFirst = setQuote(third, 'DZD', { from: 'TND', amount: 1 });
    expect(quoteFor(tndFirst, 'DZD', 'EUR')).toBeNull();
  });
});
