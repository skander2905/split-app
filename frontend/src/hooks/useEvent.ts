import { useState, useEffect, useCallback } from 'react';
import { api, ApiError, type RatePreview } from '@/lib/api';
import { forgetEvent, rememberEvent, syncRecentEventName } from '@/lib/recentEvents';
import type { EventData, Expense, HistoryEntry, Participant, Settlement } from '@/types';

export interface ExpenseInput {
  title: string;
  amount: number;
  currency: string;
  paidById: string;
  participantIds: string[];
}

export interface ExchangeInput {
  from: string;
  fromAmount: number;
  to: string;
  toAmount: number;
}

interface UseEventReturn {
  event: EventData | null;
  settlement: Settlement | null;
  history: HistoryEntry[];
  canUndo: boolean;
  canRedo: boolean;
  loading: boolean;
  error: string | null;
  renameEvent: (name: string) => Promise<void>;
  addParticipant: (name: string) => Promise<Participant>;
  removeParticipant: (participantId: string) => Promise<void>;
  changeCurrency: (currency: string) => Promise<void>;
  setRate: (from: string, to: string, rate: number, amount: number) => Promise<void>;
  resetRate: (code: string) => Promise<void>;
  addExchange: (data: ExchangeInput) => Promise<void>;
  previewExchange: (data: ExchangeInput) => Promise<RatePreview[]>;
  removeExchange: (exchangeId: string) => Promise<void>;
  addExpense: (data: ExpenseInput) => Promise<Expense>;
  editExpense: (expenseId: string, data: ExpenseInput) => Promise<Expense>;
  deleteExpense: (expenseId: string) => Promise<void>;
  settlePayment: (data: {
    fromId: string;
    toId: string;
    amount: number;
    currency: string;
  }) => Promise<void>;
  unsettlePayment: (paymentId: string) => Promise<void>;
  undo: () => Promise<void>;
  redo: () => Promise<void>;
}

export function useEvent(slug: string): UseEventReturn {
  const [event, setEvent] = useState<EventData | null>(null);
  const [settlement, setSettlement] = useState<Settlement | null>(null);
  const [history, setHistory] = useState<HistoryEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const fetchAll = useCallback(async () => {
    try {
      const [eventData, settlementData, historyData] = await Promise.all([
        api.events.get(slug).catch((err) => {
          // Only a 404 means the event is gone; a network or server error may pass.
          if (err instanceof ApiError && err.status === 404) forgetEvent(slug);
          throw err;
        }),
        api.events.getSettlements(slug),
        api.history.get(slug),
      ]);
      setEvent(eventData);
      setSettlement(settlementData);
      setHistory(historyData);
      syncRecentEventName(slug, eventData.name);
      return eventData;
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load event.');
      return null;
    } finally {
      setLoading(false);
    }
  }, [slug]);

  useEffect(() => {
    // Only opening the page counts as "opened"; later reloads must not re-add a forgotten event.
    fetchAll().then((loaded) => loaded && rememberEvent(loaded));
  }, [fetchAll]);

  // ── Helpers ────────────────────────────────────────────────────────────────

  /** After any mutation, refresh settlements and history from the server. */
  const refreshDerived = async () => {
    const [settlementData, historyData] = await Promise.all([
      api.events.getSettlements(slug),
      api.history.get(slug),
    ]);
    setSettlement(settlementData);
    setHistory(historyData);
  };

  // ── Event ──────────────────────────────────────────────────────────────────

  const renameEvent = async (name: string): Promise<void> => {
    const updated = await api.events.rename(slug, name);
    setEvent((prev) => (prev ? { ...prev, name: updated.name } : prev));
    syncRecentEventName(slug, updated.name);
  };

  // ── Currency & rates ───────────────────────────────────────────────────────

  const changeCurrency = async (currency: string): Promise<void> => {
    const updated = await api.events.setCurrency(slug, currency);
    setEvent((prev) =>
      prev ? { ...prev, currency: updated.currency, rates: updated.rates } : prev,
    );
    await refreshDerived();
  };

  const setRate = async (
    from: string,
    to: string,
    rate: number,
    amount: number,
  ): Promise<void> => {
    const updated = await api.rates.set(slug, { from, to, rate, amount });
    setEvent((prev) => (prev ? { ...prev, rates: updated.rates } : prev));
    await refreshDerived();
  };

  const resetRate = async (code: string): Promise<void> => {
    const updated = await api.rates.reset(slug, code);
    setEvent((prev) => (prev ? { ...prev, rates: updated.rates } : prev));
    await refreshDerived();
  };

  const addExchange = async (data: ExchangeInput): Promise<void> => {
    const updated = await api.exchanges.add(slug, data);
    setEvent((prev) =>
      prev ? { ...prev, rates: updated.rates, exchanges: updated.exchanges } : prev,
    );
    await refreshDerived();
  };

  const previewExchange = async (data: ExchangeInput): Promise<RatePreview[]> =>
    (await api.exchanges.preview(slug, data)).changes;

  const removeExchange = async (exchangeId: string): Promise<void> => {
    const updated = await api.exchanges.remove(slug, exchangeId);
    setEvent((prev) =>
      prev ? { ...prev, rates: updated.rates, exchanges: updated.exchanges } : prev,
    );
    await refreshDerived();
  };

  /** A currency the event has no rate for yet gets one server-side: reload it. */
  const refreshAfterExpense = (currency: string) =>
    event?.rates[currency]?.value == null ? fetchAll() : refreshDerived();

  // ── Participants ───────────────────────────────────────────────────────────

  const addParticipant = async (name: string): Promise<Participant> => {
    const participant = await api.participants.add(slug, name);
    setEvent((prev) =>
      prev ? { ...prev, participants: [...prev.participants, participant] } : prev,
    );
    await refreshDerived();
    return participant;
  };

  const removeParticipant = async (participantId: string): Promise<void> => {
    await api.participants.remove(slug, participantId);
    setEvent((prev) =>
      prev
        ? { ...prev, participants: prev.participants.filter((p) => p.id !== participantId) }
        : prev,
    );
    await refreshDerived();
  };

  // ── Expenses ───────────────────────────────────────────────────────────────

  const addExpense = async (data: ExpenseInput): Promise<Expense> => {
    const expense = await api.expenses.add(slug, data);
    setEvent((prev) =>
      prev ? { ...prev, expenses: [expense, ...prev.expenses] } : prev,
    );
    await refreshAfterExpense(data.currency);
    return expense;
  };

  const editExpense = async (expenseId: string, data: ExpenseInput): Promise<Expense> => {
    const updated = await api.expenses.update(slug, expenseId, data);
    setEvent((prev) =>
      prev
        ? { ...prev, expenses: prev.expenses.map((e) => (e.id === expenseId ? updated : e)) }
        : prev,
    );
    await refreshAfterExpense(data.currency);
    return updated;
  };

  const deleteExpense = async (expenseId: string): Promise<void> => {
    await api.expenses.remove(slug, expenseId);
    setEvent((prev) =>
      prev
        ? { ...prev, expenses: prev.expenses.filter((e) => e.id !== expenseId) }
        : prev,
    );
    await refreshDerived();
  };

  // ── Payments (settlements) ─────────────────────────────────────────────────

  const settlePayment = async (data: {
    fromId: string;
    toId: string;
    amount: number;
    currency: string;
  }): Promise<void> => {
    try {
      await api.payments.create(slug, data);
    } catch (err) {
      // Refused: the screen was out of date. Show what is true now.
      await fetchAll();
      throw err;
    }
    await refreshDerived();
  };

  const unsettlePayment = async (paymentId: string): Promise<void> => {
    await api.payments.remove(slug, paymentId);
    await refreshDerived();
  };

  // ── Undo / Redo ────────────────────────────────────────────────────────────
  // After undo/redo the full event must be re-fetched because the expense list
  // can change in complex ways (expense recreated with same ID, etc.)

  const undo = async (): Promise<void> => {
    await api.history.undo(slug);
    await fetchAll();
  };

  const redo = async (): Promise<void> => {
    await api.history.redo(slug);
    await fetchAll();
  };

  // ── Derived flags ──────────────────────────────────────────────────────────

  // Only expense actions can be undone; the rest of the log is read-only.
  const isUndoable = (h: HistoryEntry) => ['ADD', 'EDIT', 'DELETE'].includes(h.action);
  const canUndo = history.some((h) => !h.undoneAt && isUndoable(h));
  const canRedo = history.some((h) => !!h.undoneAt && isUndoable(h));

  return {
    event,
    settlement,
    history,
    canUndo,
    canRedo,
    loading,
    error,
    renameEvent,
    changeCurrency,
    setRate,
    resetRate,
    addExchange,
    previewExchange,
    removeExchange,
    addParticipant,
    removeParticipant,
    addExpense,
    editExpense,
    deleteExpense,
    settlePayment,
    unsettlePayment,
    undo,
    redo,
  };
}
