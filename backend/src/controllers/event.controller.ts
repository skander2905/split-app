import { Request, Response, NextFunction } from 'express';
import { eventService } from '../services/event.service';
import { settlementService } from '../services/settlement.service';
import { ratesService } from '../services/rates.service';
import { historyService } from '../services/history.service';
import {
  DEFAULT_CURRENCY,
  fillCurrency,
  isCurrencyCode,
  moveQuote,
} from '../services/currency.convert';

type EventRates = Parameters<typeof ratesService.ensure>[0];

/** A rate that could not be fetched earlier is filled in as soon as it can be. */
const withKnownRates = (event: EventRates) =>
  ratesService.ensure(event, Object.keys(event.rates));

export const eventController = {
  async create(req: Request, res: Response, next: NextFunction) {
    try {
      const { name } = req.body;
      const currency = req.body.currency ?? DEFAULT_CURRENCY;
      if (!name?.trim()) {
        return res.status(400).json({ error: 'Event name is required.' });
      }
      if (!isCurrencyCode(currency)) {
        return res.status(400).json({ error: 'Unknown currency.' });
      }
      const event = await eventService.create(name.trim(), currency);
      res.status(201).json(event);
    } catch (err) {
      next(err);
    }
  },

  /** PATCH with `name` renames the event; with `currency` changes what it settles in. */
  async update(req: Request, res: Response, next: NextFunction) {
    try {
      const { name } = req.body;
      const currency = req.body.currency ?? undefined;
      if (name === undefined && currency === undefined) {
        return res.status(400).json({ error: 'Nothing to update.' });
      }
      if (name !== undefined && !name?.trim()) {
        return res.status(400).json({ error: 'Event name is required.' });
      }
      const existing = await eventService.findBySlug(req.params.slug);
      if (!existing) return res.status(404).json({ error: 'Event not found.' });

      if (currency !== undefined && currency !== existing.currency) {
        if (!isCurrencyCode(currency) && !(currency in existing.rates)) {
          return res.status(400).json({ error: 'Unknown currency.' });
        }
        const ratio = await ratesService.official();
        type Switched = 'same' | 'no-rate' | { from: string };
        const switched = await ratesService.update<Switched>(existing.id, (current) => {
          if (current.currency === currency) return { result: 'same' };
          const rates = fillCurrency(current.rates, currency, current.currency, ratio);
          if (rates[currency]?.value == null) return { result: 'no-rate' };
          return {
            currency,
            rates: moveQuote(rates, current.currency, currency),
            result: { from: current.currency },
          };
        });
        if (switched === 'no-rate') {
          return res.status(503).json({
            error: `Could not get the official rate for ${currency}. Try again in a minute.`,
          });
        }
        if (switched !== 'same') {
          await historyService.recordSettingChange(
            existing.id,
            'CHANGE_CURRENCY',
            { currency },
            { currency: switched.from },
          );
        }
      }
      if (name !== undefined) await eventService.rename(req.params.slug, name.trim());

      const { id, name: newName, slug, currency: newCurrency, rates } =
        (await eventService.findBySlug(req.params.slug))!;
      res.json({ id, name: newName, slug, currency: newCurrency, rates });
    } catch (err) {
      next(err);
    }
  },

  async getBySlug(req: Request, res: Response, next: NextFunction) {
    try {
      const event = await eventService.findBySlug(req.params.slug);
      if (!event) return res.status(404).json({ error: 'Event not found.' });
      res.json({ ...event, rates: await withKnownRates(event) });
    } catch (err) {
      next(err);
    }
  },

  async getSettlements(req: Request, res: Response, next: NextFunction) {
    try {
      const event = await eventService.findBySlug(req.params.slug);
      if (!event) return res.status(404).json({ error: 'Event not found.' });
      const result = await settlementService.calculate({
        ...event,
        rates: await withKnownRates(event),
      });
      res.json(result);
    } catch (err) {
      next(err);
    }
  },
};
