import { Router } from 'express';
import { eventController } from '../controllers/event.controller';
import { participantController } from '../controllers/participant.controller';
import { expenseController } from '../controllers/expense.controller';
import { historyController } from '../controllers/history.controller';
import { paymentController } from '../controllers/payment.controller';
import { rateController } from '../controllers/rate.controller';
import { exchangeController } from '../controllers/exchange.controller';

const router = Router();

// ── Events ───────────────────────────────────────────────────────────────────
router.post('/events', eventController.create);
router.get('/events/:slug', eventController.getBySlug);
router.patch('/events/:slug', eventController.update);
router.get('/events/:slug/settlements', eventController.getSettlements);

// ── Exchange rates ────────────────────────────────────────────────────────────
router.put('/events/:slug/rates', rateController.set);
router.delete('/events/:slug/rates/:code', rateController.reset);
router.post('/events/:slug/exchanges', exchangeController.add);
router.post('/events/:slug/exchanges/preview', exchangeController.preview);
router.delete('/events/:slug/exchanges/:exchangeId', exchangeController.remove);

// ── Participants ──────────────────────────────────────────────────────────────
router.post('/events/:slug/participants', participantController.add);
router.delete('/events/:slug/participants/:participantId', participantController.remove);

// ── Expenses ──────────────────────────────────────────────────────────────────
router.post('/events/:slug/expenses', expenseController.add);
router.patch('/events/:slug/expenses/:expenseId', expenseController.update);
router.delete('/events/:slug/expenses/:expenseId', expenseController.remove);

// ── Payments (settlements) ────────────────────────────────────────────────────
router.post('/events/:slug/payments', paymentController.create);
router.delete('/events/:slug/payments/:paymentId', paymentController.remove);

// ── History / Undo / Redo ─────────────────────────────────────────────────────
router.get('/events/:slug/history', historyController.getHistory);
router.post('/events/:slug/history/undo', historyController.undo);
router.post('/events/:slug/history/redo', historyController.redo);

export { router };
