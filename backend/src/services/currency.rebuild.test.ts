import { describe, it, expect } from 'vitest';
import {
  changedRates,
  clearTyped,
  normalizeRates,
  officialBetween,
  rateBetween,
  rebuildRates,
  typeRate,
  untypeRate,
  type Exchange,
  type OfficialRatio,
  type RatesMap,
} from './currency.convert';

// Worth of one unit in USD, roughly.
const USD = { TND: 0.32, DZD: 0.0074, EUR: 1.08, USD: 1, MAD: 0.1, LYD: 0.2 };
type Code = keyof typeof USD;
const CODES = Object.keys(USD) as Code[];
const feed: OfficialRatio = (from, to) =>
  from in USD && to in USD ? USD[from as Code] / USD[to as Code] : null;
const down: OfficialRatio = () => null;
const official = (from: Code, to: Code) => USD[from] / USD[to];

const x = (from: string, fromAmount: number, to: string, toAmount: number): Exchange => ({
  from,
  fromAmount,
  to,
  toAmount,
});
const fresh = (currency: string) => normalizeRates({}, currency);
const build = (rates: RatesMap, exchanges: Exchange[], currency: string, ratio = feed) =>
  rebuildRates(rates, exchanges, currency, ratio);
const rate = (rates: RatesMap, from: string, to: string) => rateBetween(rates, from, to)!;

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

describe('rebuildRates', () => {
  it('puts a pair with the event currency on the average of its exchanges', () => {
    const log = [x('EUR', 50, 'DZD', 13550), x('EUR', 50, 'DZD', 13750)];
    const rates = build(fresh('DZD'), log, 'DZD');
    expect(rate(rates, 'EUR', 'DZD')).toBeCloseTo(273);
    expect(rates.EUR.source).toBe('exchanges');
    expect(rates.EUR.quote).toEqual({ from: 'EUR', amount: 100, auto: true });
    // The event currency did not move.
    expect(rates.DZD.value).toBe(rates.DZD.official);
  });

  it('counts an exchange back the other way in the same average', () => {
    const rates = build(fresh('DZD'), [x('EUR', 100, 'DZD', 27000), x('DZD', 13800, 'EUR', 50)], 'DZD');
    expect(rate(rates, 'EUR', 'DZD')).toBeCloseTo(40800 / 150);
  });

  it('goes back to the official rate when the last exchange is removed', () => {
    const log = [x('EUR', 100, 'DZD', 27300)];
    const withLog = build(fresh('TND'), log, 'TND');
    const without = build(withLog, [], 'TND');
    for (const c of ['EUR', 'DZD'] as const) {
      expect(rate(without, c, 'TND')).toBeCloseTo(official(c, 'TND'), 10);
      expect(without[c].source).toBe('official');
      expect(without[c].quote).toBeUndefined();
    }
  });

  it('keeps every logged pair on its average when pairs share a currency', () => {
    // TND → EUR twice, EUR → DZD once: the second TND → EUR must not bend EUR → DZD.
    const log = [x('TND', 100, 'EUR', 29), x('EUR', 100, 'DZD', 27300), x('TND', 100, 'EUR', 31)];
    const rates = build(fresh('TND'), log, 'TND');
    expect(rate(rates, 'TND', 'EUR')).toBeCloseTo(0.3);
    expect(rate(rates, 'EUR', 'DZD')).toBeCloseTo(273);
    expect(rate(rates, 'TND', 'DZD')).toBeCloseTo(81.9);
  });

  it('does not let a second pair overwrite the first, nor its removal', () => {
    const first = [x('TND', 100, 'DZD', 7000)];
    const both = [...first, x('EUR', 100, 'DZD', 27300)];
    let rates = build(fresh('TND'), first, 'TND');
    expect(rate(rates, 'TND', 'DZD')).toBeCloseTo(70);
    rates = build(rates, both, 'TND');
    expect(rate(rates, 'TND', 'DZD')).toBeCloseTo(70);
    expect(rate(rates, 'EUR', 'DZD')).toBeCloseTo(273);
    expect(rate(rates, 'EUR', 'TND')).toBeCloseTo(3.9);
    rates = build(rates, first, 'TND');
    expect(rate(rates, 'TND', 'DZD')).toBeCloseTo(70);
    expect(rate(rates, 'EUR', 'TND')).toBeCloseTo(official('EUR', 'TND'), 10);
  });

  it('gives the same rates whichever way the money went', () => {
    const there = build(fresh('TND'), [x('EUR', 100, 'DZD', 28000)], 'TND');
    const back = build(fresh('TND'), [x('DZD', 28000, 'EUR', 100)], 'TND');
    for (const c of ['EUR', 'DZD'] as const) {
      expect(rate(back, c, 'TND')).toBeCloseTo(rate(there, c, 'TND'), 10);
    }
    // The freely traded currency stays official; the other one carries the street rate.
    expect(rate(there, 'EUR', 'TND')).toBeCloseTo(official('EUR', 'TND'), 10);
    expect(rate(there, 'TND', 'DZD')).toBeCloseTo(28000 / 100 / official('EUR', 'TND'));
    expect(there.DZD.source).toBe('exchanges');
    expect(there.EUR.source).toBe('official');
  });

  it('is back on official rates after exchanges both ways are removed in any order', () => {
    const a = x('EUR', 100, 'DZD', 27300);
    const b = x('DZD', 28000, 'EUR', 100);
    let rates = build(fresh('TND'), [a], 'TND');
    rates = build(rates, [a, b], 'TND');
    rates = build(rates, [b], 'TND');
    rates = build(rates, [], 'TND');
    for (const c of ['EUR', 'DZD'] as const) {
      expect(rate(rates, c, 'TND')).toBeCloseTo(official(c, 'TND'), 10);
    }
  });

  it('keeps a typed rate when an exchange of another pair comes and goes', () => {
    let rates = typeRate(fresh('TND'), [], 'TND', 'DZD', 70, 'TND', feed);
    expect(rate(rates, 'TND', 'DZD')).toBeCloseTo(70);
    expect(rates.DZD.source).toBe('typed');
    rates = build(rates, [x('EUR', 100, 'DZD', 27300)], 'TND');
    expect(rate(rates, 'TND', 'DZD')).toBeCloseTo(70);
    expect(rate(rates, 'EUR', 'DZD')).toBeCloseTo(273);
    // EUR now follows the log through DZD, and says so.
    expect(rates.EUR.source).toBe('exchanges');
    expect(rates.DZD.source).toBe('typed');
    rates = build(rates, [], 'TND');
    expect(rate(rates, 'TND', 'DZD')).toBeCloseTo(70);
  });

  it('lets a typed rate win over the exchanges of the same pair until it is reset', () => {
    const log = [x('EUR', 100, 'DZD', 27300)];
    let rates = build(fresh('DZD'), log, 'DZD');
    rates = typeRate(rates, log, 'EUR', 'DZD', 280, 'DZD', feed);
    expect(rate(rates, 'EUR', 'DZD')).toBeCloseTo(280);
    expect(rates.EUR.source).toBe('typed');
    expect(rates.EUR.quote).toBeUndefined();
    // Removing the exchange leaves the typed rate alone.
    expect(rate(build(rates, [], 'DZD'), 'EUR', 'DZD')).toBeCloseTo(280);
    // Resetting it brings the average back; a new exchange replaces it too.
    expect(rate(untypeRate(rates, log, 'EUR', 'DZD', feed), 'EUR', 'DZD')).toBeCloseTo(273);
    const more = [...log, x('EUR', 100, 'DZD', 27500)];
    expect(rate(build(clearTyped(rates, 'EUR', 'DZD'), more, 'DZD'), 'EUR', 'DZD')).toBeCloseTo(274);
  });

  it('changes no rate when the event currency is switched', () => {
    const log = [x('EUR', 100, 'DZD', 27300), x('TND', 100, 'EUR', 30)];
    const inTnd = typeRate(build(fresh('TND'), log, 'TND'), log, 'MAD', 'TND', 0.4, 'TND', feed);
    const inDzd = build(inTnd, log, 'DZD');
    const codes = Object.keys(inTnd);
    for (const a of codes) for (const b of codes) expect(rate(inDzd, a, b)).toBe(rate(inTnd, a, b));
    // Then removing the exchanges leaves only the typed rate off official.
    const cleared = build(inDzd, [], 'DZD');
    expect(rate(cleared, 'EUR', 'TND')).toBeCloseTo(official('EUR', 'TND'), 10);
    expect(rate(cleared, 'MAD', 'TND')).toBeCloseTo(0.4);
  });

  it('keeps the event currency fixed for a rate typed after a switch', () => {
    // Home TND, now settling in DZD: typing the EUR rate moves EUR only.
    let rates = build(fresh('TND'), [], 'TND', feed);
    rates = rebuildRates(rates, [], 'DZD', feed, ['DZD', 'EUR']);
    const tndBefore = rate(rates, 'TND', 'DZD');
    rates = typeRate(rates, [], 'EUR', 'DZD', 280, 'DZD', feed);
    expect(rate(rates, 'EUR', 'DZD')).toBeCloseTo(280);
    expect(rate(rates, 'TND', 'DZD')).toBe(tndBefore);
    expect(rates.TND.source).toBe('official');
  });

  it('prefers a typed rate, then older exchanges, when links contradict each other', () => {
    // TND–DZD says 70, TND–EUR says 3.4 TND, so EUR–DZD at 273 cannot also hold.
    const log = [x('TND', 100, 'DZD', 7000), x('EUR', 100, 'TND', 340), x('EUR', 100, 'DZD', 27300)];
    const rates = build(fresh('TND'), log, 'TND');
    expect(rate(rates, 'TND', 'DZD')).toBeCloseTo(70);
    expect(rate(rates, 'EUR', 'TND')).toBeCloseTo(3.4);
    expect(rate(rates, 'EUR', 'DZD')).toBeCloseTo(238);
  });

  it('treats rates saved before sources were tracked as typed', () => {
    // Home TND, DZD typed at 70, then switched to DZD: nothing is marked.
    const old: RatesMap = {
      TND: { value: 1, official: 1 },
      DZD: { value: 1 / 70, official: official('DZD', 'TND') },
      EUR: { value: official('EUR', 'TND'), official: official('EUR', 'TND') },
    };
    const rates = build(old, [], 'DZD');
    expect(rates.TND.home).toBe(true);
    for (const [a, b] of [['TND', 'DZD'], ['EUR', 'DZD'], ['EUR', 'TND']]) {
      expect(rate(rates, a, b)).toBeCloseTo(rate(old, a, b), 10);
    }
    expect(build(rates, [], 'DZD')).toEqual(rates);
  });

  describe('when the rate source is down', () => {
    it('applies an exchange between two new currencies once the rates are back', () => {
      const log = [x('EUR', 100, 'DZD', 27300)];
      const offline = build(fresh('TND'), log, 'TND', down);
      expect(rateBetween(offline, 'EUR', 'TND')).toBeNull();
      expect(rateBetween(offline, 'DZD', 'TND')).toBeNull();
      const online = build(offline, log, 'TND');
      expect(rate(online, 'EUR', 'DZD')).toBeCloseTo(273);
      expect(rate(online, 'EUR', 'TND')).toBeCloseTo(official('EUR', 'TND'), 10);
    });

    it('uses an exchange with the event currency right away', () => {
      const rates = build(fresh('TND'), [x('TND', 100, 'DZD', 7000)], 'TND', down);
      expect(rate(rates, 'TND', 'DZD')).toBeCloseTo(70);
      expect(rates.DZD.official).toBeNull();
    });

    it('drops a rate whose last exchange was removed as soon as the official one is known', () => {
      const offline = build(fresh('TND'), [x('TND', 100, 'DZD', 7000)], 'TND', down);
      const removed = build(offline, [], 'TND', down);
      expect(removed.DZD.source).toBeUndefined();
      const online = build(removed, [], 'TND');
      expect(rate(online, 'DZD', 'TND')).toBeCloseTo(official('DZD', 'TND'), 10);
      expect(online.DZD.source).toBe('official');
    });
  });

  it('lists the rates against the event currency that changed', () => {
    const before = build(fresh('TND'), [x('TND', 100, 'DZD', 7000)], 'TND');
    const after = build(before, [x('TND', 100, 'DZD', 7000), x('EUR', 100, 'DZD', 27300)], 'TND');
    const changes = changedRates(before, after, 'TND');
    // EUR is new and now hangs off DZD; TND → DZD itself did not change.
    expect(changes).toHaveLength(1);
    expect(changes[0]).toMatchObject({ from: 'EUR', to: 'TND', previous: null, source: 'exchanges' });
    expect(changes[0].rate).toBeCloseTo(3.9);
    expect(changedRates(after, after, 'TND')).toEqual([]);
  });

  // Random add / remove / type / reset / switch, checked after every step.
  it('never depends on the order things were done in', () => {
    for (let seed = 1; seed <= 600; seed++) {
      const rand = rng(seed);
      const pick = <T,>(xs: T[]) => xs[Math.floor(rand() * xs.length)];
      const home = pick(CODES);
      let currency: string = home;
      let rates = build(fresh(home), [], home);
      let log: Exchange[] = [];
      const label = () => `seed ${seed}`;

      for (let step = 0; step < 14; step++) {
        const roll = rand();
        if (roll < 0.4) {
          const from = pick(CODES);
          const to = pick(CODES.filter((c) => c !== from));
          const street = official(from, to) * (0.5 + rand() * 1.5);
          const amount = Math.round((10 + rand() * 500) * 100) / 100;
          log = [...log, x(from, amount, to, Math.round(amount * street * 100) / 100 || 0.01)];
          rates = build(clearTyped(rates, from, to), log, currency);
        } else if (roll < 0.6 && log.length) {
          const gone = pick(log);
          log = log.filter((e) => e !== gone);
          rates = build(rates, log, currency);
        } else if (roll < 0.75) {
          const code = pick(CODES.filter((c) => c !== currency));
          const typed = official(code, currency as Code) * (0.5 + rand() * 1.5);
          rates = typeRate(rates, log, code, currency, typed, currency, feed);
          expect(rate(rates, code, currency), label()).toBeCloseTo(typed, 9);
        } else if (roll < 0.85) {
          const code = pick(CODES.filter((c) => c !== currency));
          rates = untypeRate(rates, log, code, currency, feed);
        } else {
          const to = pick(CODES);
          const before = rates;
          rates = rebuildRates(rates, log, to, feed, [to]);
          for (const a of Object.keys(before)) {
            for (const b of Object.keys(before)) {
              expect(rate(rates, a, b), label()).toBeCloseTo(rate(before, a, b), 12);
            }
          }
          currency = to;
        }

        // Same answer as starting over from only what was typed and logged.
        const typedOnly: RatesMap = Object.fromEntries(
          Object.entries(rates).map(([c, e]) => [
            c,
            { value: null, official: null, ...(e.home && { home: e.home }), ...(e.typed && { typed: e.typed }) },
          ]),
        );
        typedOnly[home] = { ...typedOnly[home], value: 1, official: 1 };
        const scratch = build(typedOnly, log, currency);
        const codes = Object.keys(rates);
        for (const a of codes) {
          const again = rate(scratch, a, currency);
          expect(Math.abs(rate(rates, a, currency) / again - 1), label()).toBeLessThan(1e-9);
        }
        // Doing nothing changes nothing.
        expect(build(rates, log, currency), label()).toEqual(rates);

        // With nothing typed and nothing logged, every rate is official.
        if (log.length === 0 && codes.every((c) => !rates[c].typed)) {
          for (const a of codes) {
            const off = officialBetween(rates, a, currency)!;
            expect(Math.abs(rate(rates, a, currency) / off - 1), label()).toBeLessThan(1e-9);
          }
        }
      }
    }
  });

  // No contradictions possible: every currency is only ever exchanged with one hub.
  it('keeps every logged pair on its average and every typed rate as typed', () => {
    for (let seed = 1; seed <= 400; seed++) {
      const rand = rng(seed);
      const pick = <T,>(xs: T[]) => xs[Math.floor(rand() * xs.length)];
      const hub = pick(CODES);
      const home = pick(CODES);
      let rates = build(fresh(home), [], home);
      let log: Exchange[] = [];
      const sums = new Map<string, { given: number; got: number }>();

      for (let step = 0; step < 10; step++) {
        const other = pick(CODES.filter((c) => c !== hub));
        const amount = Math.round((10 + rand() * 500) * 100) / 100;
        const got = Math.round(amount * official(hub, other) * (0.5 + rand() * 1.5) * 100) / 100 || 0.01;
        const reverse = rand() < 0.3;
        log = [...log, reverse ? x(other, got, hub, amount) : x(hub, amount, other, got)];
        const sum = sums.get(other) ?? { given: 0, got: 0 };
        sums.set(other, { given: sum.given + amount, got: sum.got + got });
        rates = build(clearTyped(rates, hub, other), log, home);

        for (const [code, { given, got: total }] of sums) {
          const average = total / given;
          expect(Math.abs(rate(rates, hub, code) / average - 1), `seed ${seed}`).toBeLessThan(1e-9);
        }
      }
    }
  });
});
