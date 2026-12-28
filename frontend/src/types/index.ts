export interface Participant {
  id: string;
  name: string;
  eventId: string;
}

export interface ExpenseSplit {
  id: string;
  amount: number;
  participantId: string;
  participant: Participant;
}

export interface Expense {
  id: string;
  title: string;
  amount: number;
  /** Currency it was paid in. */
  currency: string;
  paidById: string;
  paidBy: Participant;
  splits: ExpenseSplit[];
  createdAt: string;
}

/** `value` and `official` are worth-in-a-shared-pivot; null = unknown. */
export interface RateEntry {
  value: number | null;
  official: number | null;
  /** How the rate was last typed, e.g. "10 DZD = …". */
  quote?: RateQuote;
  /** A rate typed by hand: "1 of this currency = `rate` of `to`". */
  typed?: { to: string; rate: number };
  /** Where the rate against the event currency comes from. */
  source?: 'official' | 'typed' | 'exchanges';
  /** The currency the event was created in. Absent on a server that does not track sources. */
  home?: true;
}

export interface RateQuote {
  /** Currency on the left of the "=". */
  from: string;
  amount: number;
}

export type RatesMap = Record<string, RateEntry>;

export interface EventCurrency {
  /** Currency balances and settlements are shown in. */
  currency: string;
  rates: RatesMap;
}

/** Money changed during the trip: `fromAmount` given, `toAmount` received. */
export interface Exchange {
  id: string;
  from: string;
  fromAmount: number;
  to: string;
  toAmount: number;
  createdAt: string;
}

export interface EventData extends EventCurrency {
  /** Absent when the server has no exchange log yet. */
  exchanges?: Exchange[];
  /** The server predates multi-currency: everything is saved as TND. */
  singleCurrency?: boolean;
  id: string;
  name: string;
  slug: string;
  participants: Participant[];
  expenses: Expense[];
}

export interface Balance {
  participantId: string;
  name: string;
  amount: number; // positive = owed money, negative = owes money
}

export interface Transaction {
  from: string;
  fromId: string;
  to: string;
  toId: string;
  amount: number;
}

export interface Payment {
  id: string;
  eventId: string;
  fromId: string;
  toId: string;
  amount: number;
  currency: string;
  createdAt: string;
}

export interface Settlement {
  currency: string;
  /** Currencies in use that have no rate yet; balances are empty until set. */
  missingRates: string[];
  balances: Balance[];
  transactions: Transaction[];
  payments: Payment[];
}

export type HistoryAction =
  | 'ADD'
  | 'EDIT'
  | 'DELETE'
  | 'REMOVE_PARTICIPANT'
  | 'CHANGE_CURRENCY'
  | 'CHANGE_RATE';

export interface ExpenseSnapshot {
  id: string;
  title: string;
  amount: number;
  /** Missing on entries saved before multi-currency (they are TND). */
  currency?: string;
  paidById: string;
  participantIds: string[];
  eventId: string;
}

export interface ParticipantSnapshot {
  id: string;
  name: string;
}

export interface CurrencySnapshot {
  currency: string;
}

/** "1 from = rate to"; rate is null when there was none before. */
export interface RateSnapshot {
  from: string;
  to: string;
  rate: number | null;
  /** Left-hand amount it was typed with; 1 when absent. */
  amount?: number;
  official?: boolean;
  /** Set when the rate is the average of this many logged exchanges. */
  exchanges?: number;
}

export type HistorySnapshot =
  | ExpenseSnapshot
  | ParticipantSnapshot
  | CurrencySnapshot
  | RateSnapshot;

export interface HistoryEntry {
  id: string;
  action: HistoryAction;
  expenseId: string | null;
  data: HistorySnapshot | null;
  prevData: HistorySnapshot | null;
  undoneAt: string | null;
  createdAt: string;
}
