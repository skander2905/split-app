import prisma from '../lib/prisma';
import { Prisma } from '@prisma/client';
import { addCurrency, type RatesMap } from './currency.convert';

// Read lazily: .env is loaded after this module is imported.
const source = () => process.env.RATES_URL ?? 'https://open.er-api.com/v6/latest/USD';
const TTL_MS = 12 * 60 * 60 * 1000;
const RETRY_MS = 60 * 1000;

/** Units of each currency per 1 USD. */
let table: Record<string, number> | null = null;
let fetchedAt = 0;
let failedAt = 0;

async function officialTable(): Promise<Record<string, number> | null> {
  const now = Date.now();
  if (table && now - fetchedAt < TTL_MS) return table;
  // Don't make every request wait on a source that just failed.
  if (now - failedAt < RETRY_MS) return table;
  try {
    const res = await fetch(source(), { signal: AbortSignal.timeout(8000) });
    const body = (await res.json()) as { result?: string; rates?: Record<string, number> };
    if (!res.ok || body.result !== 'success' || !body.rates) throw new Error('Bad rates response');
    table = body.rates;
    fetchedAt = now;
  } catch {
    failedAt = now; // a stale table is still better than none
  }
  return table;
}

interface EventRates {
  id: string;
  currency: string;
  rates: RatesMap;
}

export const ratesService = {
  /** False only when the rate source is reachable and does not know the code. */
  async isSupported(code: string): Promise<boolean> {
    const usd = await officialTable();
    return !usd || code in usd;
  },

  /** Units of `to` per 1 `from` at the official rate, or null when unknown. */
  async officialRatio(from: string, to: string): Promise<number | null> {
    const usd = await officialTable();
    if (!usd || !usd[from] || !usd[to]) return null;
    return usd[to] / usd[from];
  },

  async save(eventId: string, rates: RatesMap) {
    await prisma.event.update({
      where: { id: eventId },
      data: { rates: rates as unknown as Prisma.InputJsonValue },
    });
  },

  /**
   * Makes sure the event has a rate entry for each code, at the official rate
   * when it can be fetched. Saves only when something changed.
   */
  async ensure(event: EventRates, codes: string[]): Promise<RatesMap> {
    let rates = event.rates;
    for (const code of codes) {
      const entry = rates[code];
      if (entry && entry.value != null && entry.official != null) continue;
      const ratio = await this.officialRatio(code, event.currency);
      rates = addCurrency(rates, code, event.currency, ratio);
    }
    if (JSON.stringify(rates) !== JSON.stringify(event.rates)) await this.save(event.id, rates);
    return rates;
  },
};
