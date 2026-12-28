import prisma from '../lib/prisma';
import { settleInCurrency, type RatesMap } from './currency.convert';

// ─── Service ─────────────────────────────────────────────────────────────────

export const settlementService = {
  async calculate(event: { id: string; currency: string; rates: RatesMap }) {
    const eventId = event.id;
    const [participants, expenses, payments] = await Promise.all([
      prisma.participant.findMany({ where: { eventId } }),
      prisma.expense.findMany({
        where: { eventId },
        include: { splits: true },
      }),
      prisma.payment.findMany({ where: { eventId } }),
    ]);

    const result = settleInCurrency(
      event.currency,
      event.rates,
      participants.map((p) => ({ id: p.id, name: p.name })),
      expenses.map((e) => ({
        paidById: e.paidById,
        amount: e.amount,
        currency: e.currency,
        splits: e.splits.map((s) => ({ participantId: s.participantId, amount: s.amount })),
      })),
      payments.map((p) => ({
        fromId: p.fromId,
        toId: p.toId,
        amount: p.amount,
        currency: p.currency,
      })),
    );

    return { ...result, payments };
  },
};
