import { Request, Response, NextFunction } from 'express';
import { eventService } from '../services/event.service';
import { ratesService } from '../services/rates.service';
import { historyService } from '../services/history.service';
import {
  changedRates,
  isCurrencyCode,
  officialBetween,
  setQuote,
  typeRate,
  untypeRate,
  type RateChange,
  type RatesMap,
} from '../services/currency.convert';

// Keeps a typo from turning every balance into 0 or Infinity.
const inRange = (n: number) => Number.isFinite(n) && n >= 1e-9 && n <= 1e9;

type Saved = { currency: string; rates: RatesMap; changes: RateChange[] };
type SetResult = { error: string } | Saved;
type ResetResult = { error: string } | { unavailable: true } | Saved;

/** History gets one line per rate that moved: a typed rate can carry others with it. */
async function logChanges(eventId: string, changes: RateChange[]) {
  for (const { previous, source, ...change } of changes) {
    await historyService.recordSettingChange(
      eventId,
      'CHANGE_RATE',
      { ...change, ...(source === 'official' && { official: true }) },
      { from: change.from, to: change.to, rate: previous },
    );
  }
}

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
      const saved = await ratesService.update<SetResult>(event.id, async (current, tx) => {
        const { currency } = current;
        if (from !== currency && to !== currency) {
          return { result: { error: `One side must be ${currency}.` } };
        }
        const exchanges = await ratesService.exchanges(tx, event.id);
        const rates = setQuote(
          typeRate(current.rates, exchanges, from, to, rate, currency, ratio),
          from === currency ? to : from,
          { from, amount },
        );
        const changes = changedRates(current.rates, rates, currency);
        return { rates, result: { currency, rates, changes } };
      });
      if ('error' in saved) return res.status(400).json({ error: saved.error });

      await logChanges(event.id, saved.changes);
      res.json({ currency: saved.currency, rates: saved.rates });
    } catch (err) {
      next(err);
    }
  },

  /**
   * Forgets the rate typed for a currency: it goes back to the average of its
   * exchanges, or to the official rate when there are none.
   */
  async reset(req: Request, res: Response, next: NextFunction) {
    try {
      const { code } = req.params;
      const event = await eventService.findBySlug(req.params.slug);
      if (!event) return res.status(404).json({ error: 'Event not found.' });
      if (!isCurrencyCode(code) && !(code in event.rates)) {
        return res.status(400).json({ error: 'Unknown currency.' });
      }

      const ratio = await ratesService.official();
      const saved = await ratesService.update<ResetResult>(event.id, async (current, tx) => {
        const { currency } = current;
        if (code === currency) return { result: { error: 'Unknown currency.' } };
        const exchanges = await ratesService.exchanges(tx, event.id);
        const rates = untypeRate(current.rates, exchanges, code, currency, ratio);
        // Nothing to fall back on: the typed rate was all there was.
        if (rates[code].source !== 'exchanges' && officialBetween(rates, code, currency) == null) {
          return { result: { unavailable: true } };
        }
        const changes = changedRates(current.rates, rates, currency);
        return { rates, result: { currency, rates, changes } };
      });
      if ('error' in saved) return res.status(400).json({ error: saved.error });
      if ('unavailable' in saved) {
        return res.status(503).json({
          error: `Could not get the official rate for ${code}. Type it in instead.`,
        });
      }

      await logChanges(event.id, saved.changes);
      res.json({ currency: saved.currency, rates: saved.rates });
    } catch (err) {
      next(err);
    }
  },
};
