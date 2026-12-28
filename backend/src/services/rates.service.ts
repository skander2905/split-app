import prisma from '../lib/prisma';
import { Prisma } from '@prisma/client';
import {
  normalizeRates,
  rebuildRates,
  type Exchange,
  type OfficialRatio,
  type RatesMap,
} from './currency.convert';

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
  exchanges: Exchange[];
}

type Current = Pick<EventRates, 'currency' | 'rates'>;
type Tx = Prisma.TransactionClient;
/** What to save (nothing when both are left out) and what to hand back. */
interface Change<T> {
  rates?: RatesMap;
  currency?: string;
  result: T;
}

const same = (a: RatesMap, b: RatesMap) => JSON.stringify(a) === JSON.stringify(b);

export const ratesService = {
  /** Today's official rates as a lookup; every pair is null when the source is down. */
  async official(): Promise<OfficialRatio> {
    const usd = await officialTable();
    return (from, to) => (usd && usd[from] && usd[to] ? usd[to] / usd[from] : null);
  },

  /**
   * Reads, changes and saves the event's rates under a row lock: two requests
   * at the same moment would otherwise overwrite each other's rates.
   * `change` may use `tx` but must not wait on the network: the lock is held
   * while it runs.
   */
  async update<T>(
    eventId: string,
    change: (current: Current, tx: Tx) => Change<T> | Promise<Change<T>>,
  ): Promise<T> {
    return prisma.$transaction(async (tx) => {
      const [row] = await tx.$queryRaw<{ currency: string; rates: unknown }[]>`
        SELECT "currency", "rates" FROM "Event" WHERE "id" = ${eventId} FOR UPDATE`;
      if (!row) throw new Error('Event not found.');
      const { rates, currency, result } = await change(
        { currency: row.currency, rates: normalizeRates(row.rates, row.currency) },
        tx,
      );
      if (rates || currency) {
        await tx.event.update({
          where: { id: eventId },
          data: {
            ...(currency && { currency }),
            ...(rates && { rates: rates as unknown as Prisma.InputJsonValue }),
          },
        });
      }
      return result;
    });
  },

  /** The event's exchange log, oldest first; read under the lock when rates depend on it. */
  exchanges(tx: Tx, eventId: string) {
    return tx.exchange.findMany({
      where: { eventId },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });
  },

  /**
   * Makes sure the event has a rate for each code, worked out again from the
   * official rates, typed rates and exchanges once something was missing.
   * Touches the database only when that changes anything.
   */
  async ensure(event: EventRates, codes: string[]): Promise<RatesMap> {
    const complete = (code: string) =>
      event.rates[code]?.value != null && event.rates[code]?.official != null;
    if (codes.every(complete)) return event.rates;

    const ratio = await this.official();
    const build = (current: Current, exchanges: Exchange[]) =>
      rebuildRates(current.rates, exchanges, current.currency, ratio, codes);
    if (same(build(event, event.exchanges), event.rates)) return event.rates;

    return this.update(event.id, async (current, tx) => {
      const rates = build(current, await this.exchanges(tx, event.id));
      return same(rates, current.rates) ? { result: rates } : { rates, result: rates };
    });
  },
};
