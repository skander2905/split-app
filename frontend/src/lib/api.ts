import type {
  EventCurrency,
  EventData,
  Exchange,
  Expense,
  HistoryEntry,
  Participant,
  Payment,
  Settlement,
} from '@/types';

type EventSummary = EventCurrency & { id: string; name: string; slug: string };
type WithExchanges = EventCurrency & { exchanges: Exchange[] };
type ExchangeInput = { from: string; fromAmount: number; to: string; toAmount: number };
/** "1 from = rate to". */
export type RatePreview = { from: string; to: string; rate: number };
type ExpenseInput = {
  title: string;
  amount: number;
  currency: string;
  paidById: string;
  participantIds: string[];
};

import { DEFAULT_CURRENCY } from '@/lib/currencies';

const BASE_URL = import.meta.env.VITE_API_URL ?? '/api';

// A backend deployed before multi-currency sends no currency fields: read
// those as the single-currency TND app it was, instead of crashing on undefined.
const withCurrency = <T extends { currency: string }>(x: T, fallback: string): T => ({
  ...x,
  currency: x.currency ?? fallback,
});

function normalizeEvent(event: EventData): EventData {
  const currency = event.currency ?? DEFAULT_CURRENCY;
  return {
    ...event,
    singleCurrency: event.currency == null,
    currency,
    rates: event.rates ?? { [currency]: { value: 1, official: 1 } },
    expenses: event.expenses.map((e) => withCurrency(e, currency)),
  };
}

function normalizeSettlement(settlement: Settlement): Settlement {
  return {
    ...settlement,
    currency: settlement.currency ?? DEFAULT_CURRENCY,
    missingRates: settlement.missingRates ?? [],
    payments: settlement.payments.map((p) => withCurrency(p, DEFAULT_CURRENCY)),
  };
}

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

async function request<T>(path: string, options?: RequestInit): Promise<T> {
  const res = await fetch(`${BASE_URL}${path}`, {
    headers: { 'Content-Type': 'application/json' },
    ...options,
  });

  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new ApiError(body.error ?? 'Request failed', res.status);
  }

  // 204 No Content
  if (res.status === 204) return undefined as T;

  return res.json() as Promise<T>;
}

export const api = {
  events: {
    create: (name: string, currency: string) =>
      request<EventSummary>('/events', {
        method: 'POST',
        body: JSON.stringify({ name, currency }),
      }),

    get: (slug: string) => request<EventData>(`/events/${slug}`).then(normalizeEvent),

    rename: (slug: string, name: string) =>
      request<EventSummary>(`/events/${slug}`, {
        method: 'PATCH',
        body: JSON.stringify({ name }),
      }),

    setCurrency: (slug: string, currency: string) =>
      request<EventSummary>(`/events/${slug}`, {
        method: 'PATCH',
        body: JSON.stringify({ currency }),
      }),

    getSettlements: (slug: string) =>
      request<Settlement>(`/events/${slug}/settlements`).then(normalizeSettlement),
  },

  participants: {
    add: (slug: string, name: string) =>
      request<Participant>(`/events/${slug}/participants`, {
        method: 'POST',
        body: JSON.stringify({ name }),
      }),

    remove: (slug: string, participantId: string) =>
      request<void>(`/events/${slug}/participants/${participantId}`, { method: 'DELETE' }),
  },

  expenses: {
    add: (slug: string, data: ExpenseInput) =>
      request<Expense>(`/events/${slug}/expenses`, {
        method: 'POST',
        body: JSON.stringify(data),
      }).then((e) => withCurrency(e, DEFAULT_CURRENCY)),

    update: (slug: string, expenseId: string, data: ExpenseInput) =>
      request<Expense>(`/events/${slug}/expenses/${expenseId}`, {
        method: 'PATCH',
        body: JSON.stringify(data),
      }).then((e) => withCurrency(e, DEFAULT_CURRENCY)),

    remove: (slug: string, expenseId: string) =>
      request<void>(`/events/${slug}/expenses/${expenseId}`, { method: 'DELETE' }),
  },

  rates: {
    /** "1 from = rate to", typed as "amount from = …"; one side must be the event currency. */
    set: (slug: string, data: { from: string; to: string; rate: number; amount: number }) =>
      request<EventCurrency>(`/events/${slug}/rates`, {
        method: 'PUT',
        body: JSON.stringify(data),
      }),

    /** Back to the official rate. */
    reset: (slug: string, code: string) =>
      request<EventCurrency>(`/events/${slug}/rates/${code}`, { method: 'DELETE' }),
  },

  exchanges: {
    /** "Gave fromAmount of from, got toAmount of to"; the pair's rate becomes the average. */
    add: (slug: string, data: ExchangeInput) =>
      request<WithExchanges>(`/events/${slug}/exchanges`, {
        method: 'POST',
        body: JSON.stringify(data),
      }),

    /** The rates against the event currency that saving this exchange would change. */
    preview: (slug: string, data: ExchangeInput) =>
      request<{ changes: RatePreview[] }>(`/events/${slug}/exchanges/preview`, {
        method: 'POST',
        body: JSON.stringify(data),
      }),

    remove: (slug: string, exchangeId: string) =>
      request<WithExchanges>(`/events/${slug}/exchanges/${exchangeId}`, { method: 'DELETE' }),
  },

  payments: {
    /** `currency` is the one the amount was shown in; refused if the event has moved on. */
    create: (
      slug: string,
      data: { fromId: string; toId: string; amount: number; currency: string },
    ) =>
      request<Payment>(`/events/${slug}/payments`, {
        method: 'POST',
        body: JSON.stringify(data),
      }),

    remove: (slug: string, paymentId: string) =>
      request<void>(`/events/${slug}/payments/${paymentId}`, { method: 'DELETE' }),
  },

  history: {
    get: (slug: string) => request<HistoryEntry[]>(`/events/${slug}/history`),
    undo: (slug: string) =>
      request<{ ok: boolean }>(`/events/${slug}/history/undo`, { method: 'POST' }),
    redo: (slug: string) =>
      request<{ ok: boolean }>(`/events/${slug}/history/redo`, { method: 'POST' }),
  },
};
