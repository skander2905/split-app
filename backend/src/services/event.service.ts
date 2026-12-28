import { randomBytes } from 'crypto';
import prisma from '../lib/prisma';
import { Prisma } from '@prisma/client';
import { DEFAULT_CURRENCY, normalizeRates, type RatesMap } from './currency.convert';

/** Generates a short, URL-safe slug (8 hex chars). */
function generateSlug(): string {
  return randomBytes(4).toString('hex');
}

const toJson = (rates: RatesMap) => rates as unknown as Prisma.InputJsonValue;

export const eventService = {
  async create(name: string, currency: string = DEFAULT_CURRENCY) {
    const slug = generateSlug();
    const rates = normalizeRates({}, currency);
    return prisma.event.create({ data: { name, slug, currency, rates: toJson(rates) } });
  },

  async rename(slug: string, name: string) {
    return prisma.event.update({ where: { slug }, data: { name } });
  },

  async setCurrency(slug: string, currency: string, rates: RatesMap) {
    return prisma.event.update({ where: { slug }, data: { currency, rates: toJson(rates) } });
  },

  /**
   * Fetches a full event with all nested relations needed by the frontend:
   * participants, expenses (with payer + per-participant splits).
   */
  async findBySlug(slug: string) {
    const event = await prisma.event.findUnique({
      where: { slug },
      include: {
        participants: { orderBy: { id: 'asc' } },
        expenses: {
          orderBy: { createdAt: 'desc' },
          include: {
            paidBy: true,
            splits: { include: { participant: true } },
          },
        },
      },
    });
    return event && { ...event, rates: normalizeRates(event.rates, event.currency) };
  },
};
