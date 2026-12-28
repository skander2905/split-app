import prisma from '../lib/prisma';
import { splitShares } from './expense.split';
import { DEFAULT_CURRENCY } from './currency.convert';

/** Shape stored in ExpenseHistory.data / prevData */
export interface ExpenseSnapshot {
  id: string;
  title: string;
  amount: number;
  /** Missing on snapshots saved before multi-currency. */
  currency?: string;
  paidById: string;
  participantIds: string[];
  eventId: string;
}

/** Build a plain snapshot from a full Prisma expense record */
export function toSnapshot(expense: {
  id: string;
  title: string;
  amount: number;
  currency: string;
  paidById: string;
  eventId: string;
  splits: { participantId: string }[];
}): ExpenseSnapshot {
  return {
    id: expense.id,
    title: expense.title,
    amount: expense.amount,
    currency: expense.currency,
    paidById: expense.paidById,
    eventId: expense.eventId,
    participantIds: expense.splits.map((s) => s.participantId),
  };
}

const includeRelations = {
  paidBy: true,
  splits: { include: { participant: true } },
} as const;

export const expenseService = {
  /**
   * Creates an expense and distributes it equally among the selected participants.
   * Each split stores the individual share so balances can be recalculated at any time.
   */
  async create(
    eventId: string,
    title: string,
    amount: number,
    currency: string,
    paidById: string,
    participantIds: string[],
  ) {
    return prisma.expense.create({
      data: {
        title,
        amount,
        currency,
        eventId,
        paidById,
        splits: {
          create: splitShares(amount, participantIds),
        },
      },
      include: includeRelations,
    });
  },

  /**
   * Recreates a previously deleted expense from a snapshot, preserving the original ID.
   * Used by undo (for DELETE) and redo (for ADD).
   */
  async recreate(snapshot: ExpenseSnapshot) {
    return prisma.expense.create({
      data: {
        id: snapshot.id,
        title: snapshot.title,
        amount: snapshot.amount,
        currency: snapshot.currency ?? DEFAULT_CURRENCY,
        eventId: snapshot.eventId,
        paidById: snapshot.paidById,
        splits: {
          create: splitShares(snapshot.amount, snapshot.participantIds),
        },
      },
      include: includeRelations,
    });
  },

  /**
   * Updates an expense: replaces all splits with fresh ones for the new participant set.
   */
  async update(
    expenseId: string,
    title: string,
    amount: number,
    currency: string,
    paidById: string,
    participantIds: string[],
  ) {
    // Replace splits atomically inside a transaction
    await prisma.expenseSplit.deleteMany({ where: { expenseId } });

    return prisma.expense.update({
      where: { id: expenseId },
      data: {
        title,
        amount,
        currency,
        paidById,
        splits: {
          create: splitShares(amount, participantIds),
        },
      },
      include: includeRelations,
    });
  },

  /** Hard-deletes an expense (splits cascade-delete via schema). */
  async remove(expenseId: string) {
    return prisma.expense.delete({
      where: { id: expenseId },
      include: includeRelations,
    });
  },

  async findById(expenseId: string) {
    return prisma.expense.findUnique({
      where: { id: expenseId },
      include: includeRelations,
    });
  },
};
