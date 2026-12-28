import prisma from '../lib/prisma';

export const paymentService = {
  async create(eventId: string, fromId: string, toId: string, amount: number, currency: string) {
    return prisma.payment.create({
      data: { eventId, fromId, toId, amount, currency },
    });
  },

  async remove(id: string) {
    return prisma.payment.delete({ where: { id } });
  },
};
