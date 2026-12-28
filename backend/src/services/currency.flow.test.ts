import { describe, it, expect } from 'vitest';
import {
  addCurrency,
  normalizeRates,
  rateBetween,
  settleInCurrency,
  typeRate,
  type RatesMap,
} from './currency.convert';
import { settlementCap, type ParticipantInput } from './settlement.algorithm';
import { splitShares } from './expense.split';

// Seedable PRNG (mulberry32) for reproducible randomized runs.
function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

type Expense = Parameters<typeof settleInCurrency>[3][number];
type Payment = Parameters<typeof settleInCurrency>[4][number];

// Official-ish rates against TND, then bent by a random "street" factor.
const OFFICIAL = { DZD: 1 / 45, EUR: 3.34, USD: 3.1, JPY: 0.02, KWD: 10.1 };

// `wide`: big groups, every currency at once, street rates far from official.
function randomTrip(seed: number, wide = false) {
  const rand = rng(seed);
  const pick = <T,>(xs: T[]) => xs[Math.floor(rand() * xs.length)];

  const others = (Object.keys(OFFICIAL) as (keyof typeof OFFICIAL)[])
    .filter(() => rand() < (wide ? 0.7 : 0.5))
    .slice(0, wide ? 5 : 3);
  const currencies = ['TND', ...others];
  let rates: RatesMap = normalizeRates({}, 'TND');
  for (const c of others) {
    rates = addCurrency(rates, c, 'TND', OFFICIAL[c]);
    if (rand() < 0.6) {
      const street = wide ? 0.2 + rand() * 4.8 : 0.5 + rand();
      rates = typeRate(rates, [], c, 'TND', OFFICIAL[c] * street, 'TND', () => null);
    }
  }

  const n = 2 + Math.floor(rand() * (wide ? 12 : 6));
  const participants: ParticipantInput[] = Array.from({ length: n }, (_, i) => ({
    id: `p${i}`,
    name: `P${i}`,
  }));
  const ids = participants.map((p) => p.id);

  const expenses: Expense[] = Array.from({ length: 1 + Math.floor(rand() * 12) }, () => {
    const currency = pick(currencies);
    const amount = Math.round((0.5 + rand() * (currency === 'DZD' ? 20000 : 400)) * 100) / 100;
    const sharers = ids.filter(() => rand() < 0.7);
    return {
      paidById: pick(ids),
      amount,
      currency,
      splits: splitShares(amount, sharers.length ? sharers : [pick(ids)]),
    };
  });

  return { rand, pick, currencies, rates, participants, expenses };
}

/** Clicks "Settle" on the first suggestion, as the payment endpoint records it. */
function settleOnce(
  currency: string,
  rates: RatesMap,
  participants: ParticipantInput[],
  expenses: Expense[],
  payments: Payment[],
): boolean {
  const { balances, transactions } = settleInCurrency(
    currency, rates, participants, expenses, payments,
  );
  const tx = transactions[0];
  if (!tx) return false;
  const cap = settlementCap(balances, tx.fromId, tx.toId);
  expect(cap).toBeGreaterThanOrEqual(0.01);
  payments.push({
    fromId: tx.fromId,
    toId: tx.toId,
    amount: Math.min(tx.amount, cap),
    currency,
  });
  return true;
}

const SEEDS = Array.from({ length: 400 }, (_, i) => i + 1);

describe('multi-currency settlement (randomized)', () => {
  it('balances sum to zero in every currency of the event', () => {
    for (const seed of SEEDS) {
      const { currencies, rates, participants, expenses } = randomTrip(seed);
      for (const c of currencies) {
        const { balances, missingRates } = settleInCurrency(c, rates, participants, expenses, []);
        expect(missingRates).toEqual([]);
        const sum = balances.reduce((s, b) => s + b.amount, 0);
        expect(Math.abs(sum), `seed ${seed} in ${c}`).toBeLessThan(0.005);
        for (const b of balances) expect(Number.isFinite(b.amount)).toBe(true);
      }
    }
  });

  it('needs at most n-1 payments, each a positive amount', () => {
    for (const seed of SEEDS) {
      const { currencies, rates, participants, expenses } = randomTrip(seed);
      for (const c of currencies) {
        const { transactions } = settleInCurrency(c, rates, participants, expenses, []);
        expect(transactions.length).toBeLessThanOrEqual(participants.length - 1);
        for (const t of transactions) {
          expect(t.amount).toBeGreaterThanOrEqual(0.01);
          expect(t.fromId).not.toBe(t.toId);
        }
      }
    }
  });

  it('shows the same debts, just converted, when the event currency is switched', () => {
    for (const seed of SEEDS) {
      const { currencies, rates, participants, expenses } = randomTrip(seed);
      const inTnd = settleInCurrency('TND', rates, participants, expenses, []).balances;
      for (const c of currencies) {
        const rate = rateBetween(rates, 'TND', c)!;
        const inC = settleInCurrency(c, rates, participants, expenses, []).balances;
        inC.forEach((b, i) => {
          // Each side rounds to the cent and may move stray cents onto one
          // balance; the TND side of that is then scaled by the rate.
          const cents = 0.005 * (1 + participants.length);
          const slack = cents + cents * rate;
          expect(
            Math.abs(b.amount - inTnd[i].amount * rate),
            `seed ${seed} ${b.name} in ${c}`,
          ).toBeLessThanOrEqual(slack);
        });
      }
    }
  });

  it('settling everything in one currency leaves nothing owed in any other', () => {
    for (const seed of SEEDS) {
      const { currencies, rates, participants, expenses } = randomTrip(seed);
      for (const c of currencies) {
        const payments: Payment[] = [];
        let clicks = 0;
        while (settleOnce(c, rates, participants, expenses, payments)) {
          expect(++clicks, `seed ${seed} in ${c} did not converge`).toBeLessThan(50);
        }
        for (const view of currencies) {
          const { transactions } = settleInCurrency(view, rates, participants, expenses, payments);
          expect(transactions, `seed ${seed}: paid in ${c}, viewed in ${view}`).toEqual([]);
        }
      }
    }
  });

  it('settles cleanly when the currency is switched between payments', () => {
    for (const seed of SEEDS) {
      const { pick, currencies, rates, participants, expenses } = randomTrip(seed);
      const payments: Payment[] = [];
      let clicks = 0;
      // Each click may happen in a different currency, as on a real trip.
      while (settleOnce(pick(currencies), rates, participants, expenses, payments)) {
        expect(++clicks, `seed ${seed} did not converge`).toBeLessThan(80);
      }
      for (const view of currencies) {
        const { transactions } = settleInCurrency(view, rates, participants, expenses, payments);
        expect(transactions, `seed ${seed} viewed in ${view}`).toEqual([]);
      }
    }
  });

  const WIDE_SEEDS = Array.from({ length: 1500 }, (_, i) => i + 1);
  const usedBy = (expenses: Expense[], payments: Payment[]) => [
    ...new Set([...expenses, ...payments].map((x) => x.currency)),
  ];

  it('is settled in every currency of the event or in none, at any point', () => {
    for (const seed of WIDE_SEEDS) {
      const { pick, currencies, rates, participants, expenses } = randomTrip(seed, true);
      const payments: Payment[] = [];
      let clicks = 0;
      do {
        const open = usedBy(expenses, payments).map((view) => {
          const { balances, transactions } = settleInCurrency(
            view, rates, participants, expenses, payments,
          );
          const sum = balances.reduce((total, b) => total + b.amount, 0);
          expect(Math.abs(sum), `seed ${seed} in ${view}`).toBeLessThan(0.005);
          return transactions.length > 0;
        });
        expect(new Set(open).size, `seed ${seed} after ${clicks} payments`).toBe(1);
        expect(++clicks, `seed ${seed} did not converge`).toBeLessThan(200);
      } while (settleOnce(pick(currencies), rates, participants, expenses, payments));
    }
  });

  it('settles big groups with far-off street rates, in any one currency', () => {
    for (const seed of WIDE_SEEDS) {
      const { currencies, rates, participants, expenses } = randomTrip(seed, true);
      for (const c of currencies) {
        const payments: Payment[] = [];
        let clicks = 0;
        while (settleOnce(c, rates, participants, expenses, payments)) {
          expect(++clicks, `seed ${seed} in ${c} did not converge`).toBeLessThan(200);
        }
        // One click per suggestion: nobody is asked to pay twice.
        expect(clicks, `seed ${seed} in ${c}`).toBeLessThanOrEqual(participants.length - 1);
        for (const view of usedBy(expenses, payments)) {
          const { transactions } = settleInCurrency(view, rates, participants, expenses, payments);
          expect(transactions, `seed ${seed}: paid in ${c}, viewed in ${view}`).toEqual([]);
        }
      }
    }
  });
});
