import { describe, it, expect } from 'vitest';
import {
  addCurrency,
  moveQuote,
  normalizeRates,
  officialBetween,
  quoteFor,
  rateBetween,
  resetPair,
  setPairRate,
  setQuote,
  settleInCurrency,
  zeroSum,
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
    expect(rateBetween(resetPair(custom, 'DZD', 'TND')!, 'TND', 'DZD')).toBeCloseTo(45);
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

describe('zeroSum', () => {
  it('moves a stray cent onto the biggest balance', () => {
    const fixed = zeroSum([
      { participantId: 'a', name: 'A', amount: 10.01 },
      { participantId: 'b', name: 'B', amount: -4 },
      { participantId: 'c', name: 'C', amount: -6 },
    ]);
    expect(fixed.map((b) => b.amount)).toEqual([10, -4, -6]);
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
    expect(quoteFor(resetPair(quoted, 'DZD', 'TND')!, 'DZD', 'TND')).toEqual({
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
