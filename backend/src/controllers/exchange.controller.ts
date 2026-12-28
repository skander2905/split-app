import { Request, Response, NextFunction } from 'express';
import { eventService } from '../services/event.service';
import { ratesService } from '../services/rates.service';
import { historyService } from '../services/history.service';
import {
  applyExchanges,
  exchangeTotals,
  fillCurrency,
  isCurrencyCode,
  rateBetween,
  type OfficialRatio,
  type RatesMap,
} from '../services/currency.convert';

const sameRate = (a: number | null, b: number | null) =>
  a != null && b != null && Math.abs(a / b - 1) < 1e-9;
const isAmount = (n: number) => Number.isFinite(n) && n > 0 && n <= 1e12;
// Same bounds as a typed rate: a typo must not turn balances into 0 or Infinity.
const isRate = (n: number) => n >= 1e-9 && n <= 1e9;

type Tx = Parameters<Parameters<typeof ratesService.update>[1]>[1];

/**
 * Re-reads the event's exchanges and puts the `from`/`to` pair on their
 * average. Runs under the rates lock, right after an exchange was added or
 * removed.
 */
async function reprice(
  tx: Tx,
  eventId: string,
  current: { currency: string; rates: RatesMap },
  from: string,
  to: string,
  ratio: OfficialRatio,
) {
  const exchanges = await tx.exchange.findMany({
    where: { eventId },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
  });
  const before = [from, to].reduce(
    (rates, code) => fillCurrency(rates, code, current.currency, ratio),
    current.rates,
  );
  const rates = applyExchanges(before, exchanges, from, to, current.currency);
  const totals = exchangeTotals(exchanges, from, to);
  // Logged the way the pair reads: the currency first given on the left.
  const [a, b] = totals ? [totals.from, totals.to] : [from, to];
  return {
    rates,
    result: {
      currency: current.currency,
      rates,
      exchanges,
      log: {
        from: a,
        to: b,
        rate: rateBetween(rates, a, b),
        previous: rateBetween(before, a, b),
        amount: totals ? parseFloat(totals.given.toFixed(6)) : 1,
        count: totals?.count ?? 0,
      },
    },
  };
}

type Repriced = Awaited<ReturnType<typeof reprice>>['result'];

async function logRate(eventId: string, { from, to, rate, previous, amount, count }: Repriced['log']) {
  if (rate == null || sameRate(previous, rate)) return;
  await historyService.recordSettingChange(
    eventId,
    'CHANGE_RATE',
    { from, to, rate, amount, ...(count > 0 ? { exchanges: count } : { official: true }) },
    { from, to, rate: previous },
  );
}

const reply = ({ currency, rates, exchanges }: Repriced) => ({ currency, rates, exchanges });

export const exchangeController = {
  /** Logs "gave fromAmount of from, got toAmount of to" and re-averages the pair's rate. */
  async add(req: Request, res: Response, next: NextFunction) {
    try {
      const { from, to } = req.body;
      const fromAmount = Number(req.body.fromAmount);
      const toAmount = Number(req.body.toAmount);
      if (!isCurrencyCode(from) || !isCurrencyCode(to) || from === to) {
        return res.status(400).json({ error: 'Two different currencies are required.' });
      }
      if (!isAmount(fromAmount) || !isAmount(toAmount) || !isRate(toAmount / fromAmount)) {
        return res.status(400).json({ error: 'Both amounts must be positive numbers.' });
      }
      const event = await eventService.findBySlug(req.params.slug);
      if (!event) return res.status(404).json({ error: 'Event not found.' });

      const ratio = await ratesService.official();
      const saved = await ratesService.update(event.id, async (current, tx) => {
        await tx.exchange.create({ data: { eventId: event.id, from, fromAmount, to, toAmount } });
        return reprice(tx, event.id, current, from, to, ratio);
      });
      await logRate(event.id, saved.log);
      res.status(201).json(reply(saved));
    } catch (err) {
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
      const saved = await ratesService.update(event.id, async (current, tx) => {
        await tx.exchange.deleteMany({ where: { id: exchange.id, eventId: event.id } });
        return reprice(tx, event.id, current, exchange.from, exchange.to, ratio);
      });
      await logRate(event.id, saved.log);
      res.json(reply(saved));
    } catch (err) {
      next(err);
    }
  },
};
