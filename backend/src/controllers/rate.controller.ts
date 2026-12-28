import { Request, Response, NextFunction } from 'express';
import { eventService } from '../services/event.service';
import { ratesService } from '../services/rates.service';
import { historyService } from '../services/history.service';
import {
  fillCurrency,
  isCurrencyCode,
  quoteFor,
  rateBetween,
  resetPair,
  setPairRate,
  setQuote,
  type RatesMap,
} from '../services/currency.convert';

const sameRate = (a: number | null, b: number) => a != null && Math.abs(a / b - 1) < 1e-9;
// Keeps a typo from turning every balance into 0 or Infinity.
const inRange = (n: number) => Number.isFinite(n) && n >= 1e-9 && n <= 1e9;

type Saved = { currency: string; rates: RatesMap };
type SetResult = { error: string } | (Saved & { previous: number | null; changed: boolean });
type ResetResult =
  | { error: string }
  | { unavailable: true }
  | (Saved & {
      log: { from: string; to: string; rate: number; amount: number; previous: number | null } | null;
    });

export const rateController = {
  /**
   * Sets a custom rate: "1 from = rate to". One side must be the event currency.
   * `amount` is only how it was typed ("10 from = …") and is kept for display.
   */
  async set(req: Request, res: Response, next: NextFunction) {
    try {
      const { from, to } = req.body;
      const rate = Number(req.body.rate);
      if (!isCurrencyCode(from) || !isCurrencyCode(to) || from === to) {
        return res.status(400).json({ error: 'Two different currencies are required.' });
      }
      const amount = Number(req.body.amount ?? 1);
      if (!inRange(rate) || !inRange(amount)) {
        return res.status(400).json({ error: 'The rate must be a positive number.' });
      }
      const event = await eventService.findBySlug(req.params.slug);
      if (!event) return res.status(404).json({ error: 'Event not found.' });

      const ratio = await ratesService.official();
      const saved = await ratesService.update<SetResult>(event.id, (current) => {
        if (from !== current.currency && to !== current.currency) {
          return { result: { error: `One side must be ${current.currency}.` } };
        }
        const other = from === current.currency ? to : from;
        const before = fillCurrency(current.rates, other, current.currency, ratio);
        const previous = rateBetween(before, from, to);
        const changed = !sameRate(previous, rate);
        const rates = setQuote(
          changed ? setPairRate(before, from, to, rate, current.currency) : before,
          other,
          { from, amount },
        );
        return { rates, result: { currency: current.currency, rates, previous, changed } };
      });
      if ('error' in saved) return res.status(400).json({ error: saved.error });

      if (saved.changed) {
        await historyService.recordSettingChange(
          event.id,
          'CHANGE_RATE',
          { from, to, rate, amount },
          { from, to, rate: saved.previous },
        );
      }
      res.json({ currency: saved.currency, rates: saved.rates });
    } catch (err) {
      next(err);
    }
  },

  /** Puts a currency back on the official rate against the event currency. */
  async reset(req: Request, res: Response, next: NextFunction) {
    try {
      const { code } = req.params;
      const event = await eventService.findBySlug(req.params.slug);
      if (!event) return res.status(404).json({ error: 'Event not found.' });
      if (!isCurrencyCode(code) && !(code in event.rates)) {
        return res.status(400).json({ error: 'Unknown currency.' });
      }

      const ratio = await ratesService.official();
      const saved = await ratesService.update<ResetResult>(event.id, (current) => {
        if (code === current.currency) return { result: { error: 'Unknown currency.' } };
        const before = fillCurrency(
          fillCurrency(current.rates, current.currency, current.currency, ratio),
          code,
          current.currency,
          ratio,
        );
        const rates = resetPair(before, code, current.currency);
        if (!rates) return { result: { unavailable: true } };

        // Log it the way it is quoted, else the stronger currency on the left.
        const quote = quoteFor(rates, code, current.currency);
        const codeFirst = quote
          ? quote.from === code
          : rateBetween(rates, code, current.currency)! >= 1;
        const [from, to] = codeFirst ? [code, current.currency] : [current.currency, code];
        const rate = rateBetween(rates, from, to)!;
        const previous = rateBetween(before, from, to);
        return {
          rates,
          result: {
            currency: current.currency,
            rates,
            log: sameRate(previous, rate)
              ? null
              : { from, to, rate, amount: quote?.amount ?? 1, previous },
          },
        };
      });
      if ('error' in saved) return res.status(400).json({ error: saved.error });
      if ('unavailable' in saved) {
        return res.status(503).json({
          error: `Could not get the official rate for ${code}. Type it in instead.`,
        });
      }

      if (saved.log) {
        const { previous, ...change } = saved.log;
        await historyService.recordSettingChange(
          event.id,
          'CHANGE_RATE',
          { ...change, official: true },
          { from: change.from, to: change.to, rate: previous },
        );
      }
      res.json({ currency: saved.currency, rates: saved.rates });
    } catch (err) {
      next(err);
    }
  },
};
