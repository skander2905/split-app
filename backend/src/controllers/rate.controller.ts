import { Request, Response, NextFunction } from 'express';
import { eventService } from '../services/event.service';
import { ratesService } from '../services/rates.service';
import { historyService } from '../services/history.service';
import {
  isCurrencyCode,
  rateBetween,
  resetPair,
  setPairRate,
} from '../services/currency.convert';

const sameRate = (a: number | null, b: number) => a != null && Math.abs(a / b - 1) < 1e-9;

export const rateController = {
  /** Sets a custom rate: "1 from = rate to". One side must be the event currency. */
  async set(req: Request, res: Response, next: NextFunction) {
    try {
      const { from, to } = req.body;
      const rate = Number(req.body.rate);
      if (!isCurrencyCode(from) || !isCurrencyCode(to) || from === to) {
        return res.status(400).json({ error: 'Two different currencies are required.' });
      }
      if (!Number.isFinite(rate) || rate <= 0) {
        return res.status(400).json({ error: 'The rate must be a positive number.' });
      }
      const event = await eventService.findBySlug(req.params.slug);
      if (!event) return res.status(404).json({ error: 'Event not found.' });
      if (from !== event.currency && to !== event.currency) {
        return res.status(400).json({ error: `One side must be ${event.currency}.` });
      }
      const other = from === event.currency ? to : from;
      if (!(await ratesService.isSupported(other))) {
        return res.status(400).json({ error: 'Unknown currency.' });
      }

      const before = await ratesService.ensure(event, [other]);
      const previous = rateBetween(before, from, to);
      const rates = setPairRate(before, from, to, rate, event.currency);
      if (!sameRate(previous, rate)) {
        await ratesService.save(event.id, rates);
        await historyService.recordSettingChange(
          event.id,
          'CHANGE_RATE',
          { from, to, rate },
          { from, to, rate: previous },
        );
      }
      res.json({ currency: event.currency, rates });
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
      if (!isCurrencyCode(code) || code === event.currency) {
        return res.status(400).json({ error: 'Unknown currency.' });
      }

      const before = await ratesService.ensure(event, [code]);
      const rates = resetPair(before, code, event.currency);
      if (!rates) {
        return res.status(503).json({
          error: `Could not get the official rate for ${code}. Type it in instead.`,
        });
      }

      // Log it the way people say it: the stronger currency on the left.
      const official = rateBetween(rates, code, event.currency)!;
      const [from, to] = official >= 1 ? [code, event.currency] : [event.currency, code];
      const rate = rateBetween(rates, from, to)!;
      const previous = rateBetween(before, from, to);
      if (!sameRate(previous, rate)) {
        await ratesService.save(event.id, rates);
        await historyService.recordSettingChange(
          event.id,
          'CHANGE_RATE',
          { from, to, rate, official: true },
          { from, to, rate: previous },
        );
      }
      res.json({ currency: event.currency, rates });
    } catch (err) {
      next(err);
    }
  },
};
