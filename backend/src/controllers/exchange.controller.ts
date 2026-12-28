import { Request, Response, NextFunction } from 'express';
import { eventService } from '../services/event.service';
import { ratesService } from '../services/rates.service';
import { historyService } from '../services/history.service';
import {
  changedRates,
  clearTyped,
  exchangeTotals,
  isCurrencyCode,
  rateBetween,
  rebuildRates,
  type Exchange,
  type RateChange,
  type RatesMap,
} from '../services/currency.convert';

// Typed numbers only: Number() would also take true, [5] or "0x10".
const isAmount = (n: unknown): n is number =>
  typeof n === 'number' && Number.isFinite(n) && n >= 0.01 && n <= 1e12;
// Same bounds as a typed rate: a typo must not turn balances into 0 or Infinity.
const isRate = (n: number) => n >= 1e-9 && n <= 1e9;
const OUT_OF_RANGE = 'These amounts give a rate that is out of range. Check them.';

/** Thrown under the lock so the exchange is not saved either. */
class OutOfRange extends Error {}

/** Reads "gave fromAmount of from, got toAmount of to" from the body, or says what is wrong. */
function parse(body: Record<string, unknown> | undefined): Exchange | { error: string } {
  const { from, to, fromAmount, toAmount } = body ?? {};
  if (!isCurrencyCode(from) || !isCurrencyCode(to) || from === to) {
    return { error: 'Two different currencies are required.' };
  }
  if (!isAmount(fromAmount) || !isAmount(toAmount)) {
    return { error: 'Both amounts must be numbers of at least 0.01.' };
  }
  if (!isRate(toAmount / fromAmount)) return { error: OUT_OF_RANGE };
  return { from, fromAmount, to, toAmount };
}

/** A chain of exchanges can push a rate further than any single one may. */
function checkRange(rates: RatesMap, currency: string) {
  for (const code of Object.keys(rates)) {
    const rate = rateBetween(rates, code, currency);
    if (rate != null && !isRate(rate)) throw new OutOfRange();
  }
}

interface Repriced {
  currency: string;
  rates: RatesMap;
  exchanges: (Exchange & { id: string })[];
  changes: RateChange[];
  /** Exchanges now logged for the pair that was touched. */
  count: number;
}

/** History gets one line per rate that moved, not only the pair that was touched. */
async function logChanges(eventId: string, { changes, count }: Repriced) {
  for (const { previous, source, ...change } of changes) {
    await historyService.recordSettingChange(
      eventId,
      'CHANGE_RATE',
      {
        ...change,
        ...(source === 'official' && { official: true }),
        ...(source === 'exchanges' && count > 0 && { exchanges: count }),
      },
      { from: change.from, to: change.to, rate: previous },
    );
  }
}

const reply = ({ currency, rates, exchanges }: Repriced) => ({ currency, rates, exchanges });

export const exchangeController = {
  /** Logs "gave fromAmount of from, got toAmount of to" and works the rates out again. */
  async add(req: Request, res: Response, next: NextFunction) {
    try {
      const exchange = parse(req.body);
      if ('error' in exchange) return res.status(400).json({ error: exchange.error });
      const event = await eventService.findBySlug(req.params.slug);
      if (!event) return res.status(404).json({ error: 'Event not found.' });

      const { from, to } = exchange;
      const ratio = await ratesService.official();
      const saved = await ratesService.update<Repriced>(event.id, async (current, tx) => {
        await tx.exchange.create({ data: { eventId: event.id, ...exchange } });
        const exchanges = await ratesService.exchanges(tx, event.id);
        // A new exchange replaces a rate typed for the same pair.
        const typedGone = clearTyped(current.rates, from, to);
        const rates = rebuildRates(typedGone, exchanges, current.currency, ratio);
        checkRange(rates, current.currency);
        return {
          rates,
          result: {
            currency: current.currency,
            rates,
            exchanges,
            changes: changedRates(current.rates, rates, current.currency),
            count: exchangeTotals(exchanges, from, to)?.count ?? 0,
          },
        };
      });
      await logChanges(event.id, saved);
      res.status(201).json(reply(saved));
    } catch (err) {
      if (err instanceof OutOfRange) return res.status(400).json({ error: OUT_OF_RANGE });
      next(err);
    }
  },

  /** What saving this exchange would do to the rates against the event currency. */
  async preview(req: Request, res: Response, next: NextFunction) {
    try {
      const exchange = parse(req.body);
      if ('error' in exchange) return res.status(400).json({ error: exchange.error });
      const event = await eventService.findBySlug(req.params.slug);
      if (!event) return res.status(404).json({ error: 'Event not found.' });

      const ratio = await ratesService.official();
      const rates = rebuildRates(
        clearTyped(event.rates, exchange.from, exchange.to),
        [...event.exchanges, exchange],
        event.currency,
        ratio,
      );
      checkRange(rates, event.currency);
      const changes = changedRates(event.rates, rates, event.currency);
      res.json({ changes: changes.map(({ from, to, rate }) => ({ from, to, rate })) });
    } catch (err) {
      if (err instanceof OutOfRange) return res.status(400).json({ error: OUT_OF_RANGE });
      next(err);
    }
  },

  async remove(req: Request, res: Response, next: NextFunction) {
    try {
      const event = await eventService.findBySlug(req.params.slug);
      if (!event) return res.status(404).json({ error: 'Event not found.' });
      const exchange = event.exchanges.find((x) => x.id === req.params.exchangeId);
      if (!exchange) return res.status(404).json({ error: 'Exchange not found.' });

      const ratio = await ratesService.official();
      const saved = await ratesService.update<Repriced | null>(event.id, async (current, tx) => {
        const { count } = await tx.exchange.deleteMany({
          where: { id: exchange.id, eventId: event.id },
        });
        // Removed by another request in the meantime.
        if (count === 0) return { result: null };
        const exchanges = await ratesService.exchanges(tx, event.id);
        const rates = rebuildRates(current.rates, exchanges, current.currency, ratio);
        return {
          rates,
          result: {
            currency: current.currency,
            rates,
            exchanges,
            changes: changedRates(current.rates, rates, current.currency),
            count: exchangeTotals(exchanges, exchange.from, exchange.to)?.count ?? 0,
          },
        };
      });
      if (!saved) return res.status(404).json({ error: 'Exchange not found.' });
      await logChanges(event.id, saved);
      res.json(reply(saved));
    } catch (err) {
      next(err);
    }
  },
};
