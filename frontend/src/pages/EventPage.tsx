import { useState, useEffect, useRef } from 'react';
import { useParams, Link } from 'react-router-dom';
import {
  SplitSquareVertical,
  Plus,
  Copy,
  Check,
  ArrowRight,
  Users,
  Receipt,
  TrendingUp,
  Loader2,
  Pencil,
  Trash2,
  Undo2,
  Redo2,
  Clock,
  X,
  ChevronDown,
  Coins,
  ArrowLeftRight,
  RotateCcw,
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { useEvent, type ExchangeInput, type ExpenseInput } from '@/hooks/useEvent';
import type { RatePreview } from '@/lib/api';
import { formatCurrency } from '@/lib/utils';
import {
  COMMON_CURRENCIES,
  DEFAULT_CURRENCY,
  exchangePairs,
  exchangeRateText,
  formatRate,
  hasTypedRate,
  isCustomRate,
  quoteFor,
  rateBetween,
  rateText,
} from '@/lib/currencies';
import type {
  CurrencySnapshot,
  Exchange,
  Expense,
  ExpenseSnapshot,
  HistoryEntry,
  ParticipantSnapshot,
  RateSnapshot,
  RatesMap,
} from '@/types';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import { Separator } from '@/components/ui/separator';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from '@/components/ui/alert-dialog';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Checkbox } from '@/components/ui/checkbox';
import { ThemeToggle } from '@/components/ThemeToggle';
import { CurrencySelect } from '@/components/CurrencySelect';

// ─── Relative time helper ─────────────────────────────────────────────────────

function relativeTime(iso: string): string {
  const diff = Date.now() - new Date(iso).getTime();
  const s = Math.floor(diff / 1000);
  if (s < 60) return 'just now';
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h ago`;
  return `${Math.floor(h / 24)}d ago`;
}

// ─── Expense Form (shared by Add + Edit dialogs) ──────────────────────────────

interface ExpenseFormData {
  title: string;
  amount: string;
  currency: string;
  paidById: string;
  selectedIds: string[];
}

/** What the expense dialogs need to know about the event's currencies. */
interface CurrencyProps {
  /** Currency a new expense starts in. */
  currency: string;
  /** Currencies the event already uses, listed first in the picker. */
  usedCurrencies: string[];
  /** The server can only save the event currency. */
  currencyLocked?: boolean;
}

interface ExpenseFormProps extends CurrencyProps {
  participants: { id: string; name: string }[];
  initial?: ExpenseFormData;
  loading: boolean;
  error: string | null;
  onSubmit: (data: ExpenseFormData) => void;
  submitLabel: string;
}

function ExpenseForm({
  participants,
  initial,
  currency: defaultCurrency,
  usedCurrencies,
  currencyLocked,
  loading,
  error,
  onSubmit,
  submitLabel,
}: ExpenseFormProps) {
  const [title, setTitle] = useState(initial?.title ?? '');
  const [amount, setAmount] = useState(initial?.amount ?? '');
  const [currency, setCurrency] = useState(initial?.currency ?? defaultCurrency);
  const [paidById, setPaidById] = useState(initial?.paidById ?? '');
  const [selectedIds, setSelectedIds] = useState<string[]>(
    initial?.selectedIds ?? participants.map((p) => p.id),
  );

  // Sync if initial changes (e.g. dialog re-opens with different expense)
  useEffect(() => {
    if (initial) {
      setTitle(initial.title);
      setAmount(initial.amount);
      setCurrency(initial.currency);
      setPaidById(initial.paidById);
      setSelectedIds(initial.selectedIds);
    }
  }, [initial?.title, initial?.amount, initial?.currency, initial?.paidById]);

  const toggle = (id: string) =>
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));

  const allSelected = participants.length > 0 && selectedIds.length === participants.length;
  const toggleAll = () =>
    setSelectedIds(allSelected ? [] : participants.map((p) => p.id));

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    onSubmit({ title, amount, currency, paidById, selectedIds });
  };

  const perPerson =
    amount && !isNaN(parseFloat(amount)) && selectedIds.length > 0
      ? formatCurrency(parseFloat(amount) / selectedIds.length, currency)
      : null;

  // Scroll affordance for the participant list (fades + chevron when there's more)
  const listRef = useRef<HTMLDivElement>(null);
  const [listScroll, setListScroll] = useState({ up: false, down: false });
  const updateListScroll = () => {
    const el = listRef.current;
    if (!el) return;
    setListScroll({
      up: el.scrollTop > 0,
      down: el.scrollTop + el.clientHeight < el.scrollHeight - 1,
    });
  };
  useEffect(updateListScroll, [participants.length]);

  return (
    <form onSubmit={handleSubmit} className="flex flex-col min-h-0">
      <div className="space-y-4 overflow-y-auto -mx-1 px-1 py-2">
      <div className="space-y-2">
        <Label htmlFor="exp-title">Description</Label>
        <Input
          id="exp-title"
          placeholder="e.g. Dinner, Taxi, Hotel…"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          disabled={loading}
          autoFocus
        />
      </div>

      <div className="space-y-2">
        <Label htmlFor="exp-amount">Amount</Label>
        <div className="flex gap-2">
          <CurrencySelect
            value={currency}
            onChange={setCurrency}
            disabled={loading || currencyLocked}
            pinned={usedCurrencies}
            compact
            className="w-24 shrink-0"
            aria-label="Expense currency"
          />
          <Input
            id="exp-amount"
            type="number"
            step="0.01"
            min="0.01"
            placeholder="0.00"
            className="min-w-0 flex-1"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            disabled={loading}
          />
        </div>
      </div>

      <div className="space-y-2">
        <Label>Paid by</Label>
        <Select value={paidById} onValueChange={setPaidById} disabled={loading}>
          <SelectTrigger>
            <SelectValue placeholder="Select payer" />
          </SelectTrigger>
          <SelectContent>
            {participants.map((p) => (
              <SelectItem key={p.id} value={p.id}>
                {p.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      <div className="space-y-2">
        <div className="flex items-center justify-between">
          <Label>Split between</Label>
          <button
            type="button"
            onClick={toggleAll}
            disabled={loading || participants.length === 0}
            className="text-xs font-medium text-primary hover:underline disabled:opacity-50 disabled:no-underline"
          >
            {allSelected ? 'Deselect all' : 'Select all'}
          </button>
        </div>
        <div className="relative">
          {listScroll.up && (
            <div className="pointer-events-none absolute inset-x-px top-px z-10 h-6 rounded-t-md bg-gradient-to-b from-background to-transparent" />
          )}
          <div
            ref={listRef}
            onScroll={updateListScroll}
            className="rounded-md border p-3 space-y-2.5 max-h-56 sm:max-h-96 overflow-y-auto"
          >
            {participants.map((p) => (
              <div key={p.id} className="flex items-center gap-3">
                <Checkbox
                  id={`split-${p.id}`}
                  checked={selectedIds.includes(p.id)}
                  onCheckedChange={() => toggle(p.id)}
                  disabled={loading}
                />
                <label
                  htmlFor={`split-${p.id}`}
                  className="text-sm cursor-pointer select-none flex-1"
                >
                  {p.name}
                </label>
                {selectedIds.includes(p.id) && perPerson && (
                  <span className="text-xs text-muted-foreground tabular-nums">{perPerson}</span>
                )}
              </div>
            ))}
          </div>
          {listScroll.down && (
            <div className="pointer-events-none absolute inset-x-px bottom-px z-10 flex h-8 items-end justify-center rounded-b-md bg-gradient-to-t from-background to-transparent">
              <ChevronDown className="mb-1 h-4 w-4 animate-bounce text-muted-foreground" />
            </div>
          )}
        </div>
      </div>

      {error && <p className="text-sm text-destructive">{error}</p>}
      </div>

      <DialogFooter className="pt-4 shrink-0">
        <Button type="submit" disabled={loading} className="w-full">
          {loading ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : null}
          {loading ? 'Saving…' : submitLabel}
        </Button>
      </DialogFooter>
    </form>
  );
}

// ─── Add Expense Dialog ───────────────────────────────────────────────────────

interface AddExpenseDialogProps extends CurrencyProps {
  participants: { id: string; name: string }[];
  onAdd: (data: ExpenseInput) => Promise<unknown>;
}

function AddExpenseDialog({
  participants,
  currency,
  usedCurrencies,
  currencyLocked,
  onAdd,
}: AddExpenseDialogProps) {
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [formKey, setFormKey] = useState(0);

  const handleSubmit = async (raw: ExpenseFormData) => {
    const parsed = parseFloat(raw.amount);
    if (!raw.title.trim()) return setError('Title is required.');
    if (isNaN(parsed) || parsed <= 0) return setError('Enter a valid amount.');
    if (!raw.paidById) return setError('Select who paid.');
    if (raw.selectedIds.length === 0) return setError('Select at least one participant.');

    setLoading(true);
    setError(null);
    try {
      await onAdd({
        title: raw.title.trim(),
        amount: parsed,
        currency: raw.currency,
        paidById: raw.paidById,
        participantIds: raw.selectedIds,
      });
      setOpen(false);
      setFormKey((k) => k + 1); // reset form
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to add expense.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button disabled={participants.length < 2} size="sm" className="px-2.5 sm:px-3">
          <Plus className="h-4 w-4 sm:mr-1.5" />
          <span className="hidden sm:inline">Add expense</span>
        </Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Add expense</DialogTitle>
          <DialogDescription>Record a shared expense and split it equally.</DialogDescription>
        </DialogHeader>
        <ExpenseForm
          key={formKey}
          participants={participants}
          currency={currency}
          usedCurrencies={usedCurrencies}
          currencyLocked={currencyLocked}
          loading={loading}
          error={error}
          onSubmit={handleSubmit}
          submitLabel="Add expense"
        />
      </DialogContent>
    </Dialog>
  );
}

// ─── Edit Expense Dialog ──────────────────────────────────────────────────────

interface EditExpenseDialogProps extends CurrencyProps {
  expense: Expense;
  participants: { id: string; name: string }[];
  onEdit: (expenseId: string, data: ExpenseInput) => Promise<unknown>;
}

function EditExpenseDialog({
  expense,
  participants,
  currency,
  usedCurrencies,
  currencyLocked,
  onEdit,
}: EditExpenseDialogProps) {
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const initial = {
    title: expense.title,
    amount: expense.amount.toString(),
    currency: expense.currency,
    paidById: expense.paidById,
    selectedIds: expense.splits.map((s) => s.participantId),
  };

  const handleSubmit = async (raw: ExpenseFormData) => {
    const parsed = parseFloat(raw.amount);
    if (!raw.title.trim()) return setError('Title is required.');
    if (isNaN(parsed) || parsed <= 0) return setError('Enter a valid amount.');
    if (!raw.paidById) return setError('Select who paid.');
    if (raw.selectedIds.length === 0) return setError('Select at least one participant.');

    setLoading(true);
    setError(null);
    try {
      await onEdit(expense.id, {
        title: raw.title.trim(),
        amount: parsed,
        currency: raw.currency,
        paidById: raw.paidById,
        participantIds: raw.selectedIds,
      });
      setOpen(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update expense.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button variant="ghost" size="icon" className="h-7 w-7">
          <Pencil className="h-3.5 w-3.5" />
        </Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Edit expense</DialogTitle>
          <DialogDescription>Update the expense details.</DialogDescription>
        </DialogHeader>
        <ExpenseForm
          key={open ? 'open' : 'closed'}
          participants={participants}
          currency={currency}
          usedCurrencies={usedCurrencies}
          currencyLocked={currencyLocked}
          initial={initial}
          loading={loading}
          error={error}
          onSubmit={handleSubmit}
          submitLabel="Save changes"
        />
      </DialogContent>
    </Dialog>
  );
}

// ─── Participant Badge (removable) ────────────────────────────────────────────

interface ParticipantBadgeProps {
  participant: { id: string; name: string };
  onRemove: (id: string) => Promise<void>;
}

function ParticipantBadge({ participant, onRemove }: ParticipantBadgeProps) {
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleRemove = async () => {
    setLoading(true);
    setError(null);
    try {
      await onRemove(participant.id);
      setOpen(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to remove participant.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <AlertDialog open={open} onOpenChange={(o) => { setOpen(o); if (!o) setError(null); }}>
      <Badge variant="secondary" className="text-sm py-1 pl-3 pr-1 gap-1.5 flex items-center">
        {participant.name}
        <AlertDialogTrigger asChild>
          <button
            type="button"
            className="rounded-full p-0.5 text-muted-foreground hover:text-destructive hover:bg-destructive/10 transition-colors"
            title={`Remove ${participant.name}`}
          >
            <X className="h-3 w-3" />
          </button>
        </AlertDialogTrigger>
      </Badge>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Remove {participant.name}?</AlertDialogTitle>
          <AlertDialogDescription>
            They'll be removed from this event. A participant who is part of any expense or
            payment can't be removed — delete those first.
          </AlertDialogDescription>
        </AlertDialogHeader>
        {error && <p className="text-sm text-destructive">{error}</p>}
        <AlertDialogFooter>
          <AlertDialogCancel disabled={loading}>Cancel</AlertDialogCancel>
          <Button
            variant="destructive"
            disabled={loading}
            onClick={(e) => {
              e.preventDefault();
              handleRemove();
            }}
          >
            {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : 'Remove'}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

// ─── History Log ──────────────────────────────────────────────────────────────

function HistoryLog({ history }: { history: HistoryEntry[] }) {
  if (history.length === 0) {
    return (
      <div className="text-center py-8 text-muted-foreground">
        <Clock className="h-8 w-8 mx-auto mb-2 opacity-30" />
        <p className="text-sm">No actions recorded yet.</p>
      </div>
    );
  }

  return (
    <ul className="space-y-2">
      {history.map((entry) => {
        const isUndone = !!entry.undoneAt;
        const isParticipant = entry.action === 'REMOVE_PARTICIPANT';
        const isCurrency = entry.action === 'CHANGE_CURRENCY';
        const isRate = entry.action === 'CHANGE_RATE';
        const isSetting = isCurrency || isRate;

        const actionLabel =
          entry.action === 'ADD'
            ? 'Added'
            : entry.action === 'EDIT'
            ? 'Edited'
            : entry.action === 'DELETE'
            ? 'Deleted'
            : isCurrency
            ? 'Currency'
            : isRate
            ? 'Rate'
            : 'Removed';
        const actionColor =
          entry.action === 'ADD'
            ? 'text-green-600'
            : entry.action === 'DELETE'
            ? 'text-destructive'
            : entry.action === 'REMOVE_PARTICIPANT'
            ? 'text-amber-600'
            : isSetting
            ? 'text-violet-600'
            : 'text-blue-600';

        // Participant removals store a { id, name } snapshot; expense actions an ExpenseSnapshot.
        const expenseSnap =
          isParticipant || isSetting
            ? null
            : ((entry.data ?? entry.prevData) as ExpenseSnapshot | null);
        const rate = isRate ? (entry.data as RateSnapshot | null) : null;
        const rateAmount = rate?.amount ?? 1;
        const prevRate = isRate ? (entry.prevData as RateSnapshot | null)?.rate ?? null : null;
        const label = isParticipant
          ? (entry.data as ParticipantSnapshot | null)?.name ?? '—'
          : isCurrency
          ? `${(entry.prevData as CurrencySnapshot | null)?.currency ?? '?'} → ${
              (entry.data as CurrencySnapshot | null)?.currency ?? '?'
            }`
          : rate
          ? `${rateAmount} ${rate.from} = ${
              rate.rate != null ? formatRate(rate.rate * rateAmount) : '?'
            } ${rate.to}`
          : expenseSnap?.title ?? '—';

        return (
          <li
            key={entry.id}
            className={`flex items-center gap-3 rounded-md px-3 py-2 text-sm border ${
              isUndone ? 'opacity-40 bg-muted/30' : 'bg-background'
            }`}
          >
            <span className={`font-medium shrink-0 w-16 ${actionColor}`}>{actionLabel}</span>
            <span className={`flex-1 truncate ${isUndone ? 'line-through' : ''}`}>
              {label}
              {isParticipant && (
                <span className="text-xs text-muted-foreground"> · participant</span>
              )}
              {rate && (
                <span className="text-xs text-muted-foreground">
                  {rate.official ? ' · official' : ''}
                  {rate.exchanges
                    ? ` · ${rate.exchanges} ${rate.exchanges === 1 ? 'exchange' : 'exchanges'}`
                    : ''}
                  {prevRate != null ? ` · was ${formatRate(prevRate * rateAmount)}` : ''}
                </span>
              )}
            </span>
            {expenseSnap && (
              <span className="tabular-nums text-muted-foreground shrink-0">
                {formatCurrency(expenseSnap.amount, expenseSnap.currency ?? DEFAULT_CURRENCY)}
              </span>
            )}
            <span className="text-xs text-muted-foreground shrink-0">
              {relativeTime(entry.createdAt)}
            </span>
          </li>
        );
      })}
    </ul>
  );
}

// ─── Collapsible Section Card ─────────────────────────────────────────────────

interface SectionCardProps {
  icon: LucideIcon;
  title: string;
  description?: React.ReactNode;
  /** Persisted per-section in localStorage so the user's choice sticks. */
  storageKey: string;
  defaultOpen?: boolean;
  headerActions?: React.ReactNode;
  contentClassName?: string;
  children: React.ReactNode;
}

function SectionCard({
  icon: Icon,
  title,
  description,
  storageKey,
  defaultOpen = true,
  headerActions,
  contentClassName,
  children,
}: SectionCardProps) {
  const key = `split-app:section:${storageKey}`;
  const [open, setOpen] = useState<boolean>(() => {
    const saved = localStorage.getItem(key);
    return saved === null ? defaultOpen : saved === '1';
  });

  const toggle = () =>
    setOpen((prev) => {
      localStorage.setItem(key, prev ? '0' : '1');
      return !prev;
    });

  return (
    <Card className="min-w-0">
      <CardHeader className="pb-3">
        <div className="flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={toggle}
            aria-expanded={open}
            className="flex items-center gap-2 min-w-0 flex-1 text-left rounded-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <ChevronDown
              className={`h-4 w-4 text-muted-foreground transition-transform shrink-0 ${
                open ? '' : '-rotate-90'
              }`}
            />
            <CardTitle className="text-base flex items-center gap-2 truncate">
              <Icon className="h-4 w-4 shrink-0" />
              <span className="truncate">{title}</span>
            </CardTitle>
          </button>
          {headerActions}
        </div>
        {open && description && <CardDescription className="mt-1.5">{description}</CardDescription>}
      </CardHeader>
      {open && <CardContent className={contentClassName}>{children}</CardContent>}
    </Card>
  );
}

// ─── Exchange rate row ────────────────────────────────────────────────────────

interface RateRowProps {
  code: string;
  eventCurrency: string;
  rates: RatesMap;
  onSet: (from: string, to: string, rate: number, amount: number) => Promise<void>;
  onReset: (code: string) => Promise<void>;
  /** Recorded payments: a new rate changes what each of them is worth. */
  paymentCount: number;
}

function RateRow({
  code,
  eventCurrency,
  rates,
  onSet,
  onReset,
  paymentCount,
}: RateRowProps) {
  const known = rateBetween(rates, code, eventCurrency);
  const quote = quoteFor(rates, code, eventCurrency);
  // Shown the way it was last typed, else the stronger currency on the left.
  const [flipped, setFlipped] = useState(false);
  const codeOnLeft = (quote ? quote.from === code : known == null || known >= 1) !== flipped;
  const [from, to] = codeOnLeft ? [code, eventCurrency] : [eventCurrency, code];
  const current = rateBetween(rates, from, to);

  // "amount from = value to": both sides can be typed, e.g. 10 DZD = 0.14 TND.
  const savedAmount = String(quote && quote.from === from ? quote.amount : 1);
  const [amountDraft, setAmountDraft] = useState<string | null>(null);
  const [draft, setDraft] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState<(() => Promise<void>) | null>(null);

  const amount = parseFloat(amountDraft ?? savedAmount);
  const shown = current != null && amount > 0 ? formatRate(current * amount) : '';

  const missing = known == null;
  const custom = isCustomRate(rates, code, eventCurrency);
  const fromExchanges = rates[code]?.source === 'exchanges';
  const typed = hasTypedRate(rates, code, eventCurrency);
  const dirty =
    (amountDraft != null && amountDraft !== savedAmount) || (draft != null && draft !== shown);

  const clearDrafts = () => {
    setAmountDraft(null);
    setDraft(null);
    setError(null);
  };

  const run = async (action: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await action();
      clearDrafts();
      setFlipped(false); // the saved quote now carries the direction
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save the rate.');
    } finally {
      setBusy(false);
    }
  };

  /** A rate change that touches recorded payments is confirmed first. */
  const changeRate = (action: () => Promise<void>) =>
    paymentCount > 0 && !missing ? setPending(() => action) : run(action);

  const save = (e: React.FormEvent) => {
    e.preventDefault();
    if (!dirty) return;
    if (!(amount > 0)) return setError('Enter an amount above 0.');
    // Untouched right side: keep the exact rate, not its rounded display.
    const rate = draft != null ? parseFloat(draft) / amount : current;
    if (rate == null || !(rate > 0)) return setError('Enter a rate above 0.');
    // Only the amount on the left changed: same rate, nothing to confirm.
    (draft != null ? changeRate : run)(() => onSet(from, to, rate, amount));
  };

  return (
    <li className="rounded-lg border px-3 py-2.5">
      <form onSubmit={save} className="flex flex-wrap items-center gap-2">
        <Input
          type="number"
          inputMode="decimal"
          step="any"
          min="0"
          aria-label={`Amount in ${from}`}
          className={`h-8 px-2 tabular-nums ${savedAmount.length > 4 ? 'w-24' : 'w-16'}`}
          value={amountDraft ?? savedAmount}
          onChange={(e) => setAmountDraft(e.target.value)}
          disabled={busy}
        />
        <span className="text-sm font-medium shrink-0">{from} =</span>
        <Input
          type="number"
          inputMode="decimal"
          step="any"
          min="0"
          placeholder="Rate"
          aria-label={`Amount in ${to}`}
          className="h-8 w-24 px-2 tabular-nums"
          value={draft ?? shown}
          onChange={(e) => setDraft(e.target.value)}
          disabled={busy}
        />
        <span className="text-sm font-medium shrink-0">{to}</span>

        <div className="ml-auto flex items-center gap-1.5">
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="h-7 w-7 text-muted-foreground"
            title="Swap direction"
            disabled={busy}
            onClick={() => {
              setFlipped((f) => !f);
              clearDrafts();
            }}
          >
            <ArrowLeftRight className="h-3.5 w-3.5" />
          </Button>
          {dirty ? (
            <Button type="submit" size="sm" className="h-8" disabled={busy}>
              {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : 'Save'}
            </Button>
          ) : (
            <>
              <Badge variant={missing ? 'destructive' : custom ? 'default' : 'secondary'}>
                {missing
                  ? 'Rate needed'
                  : fromExchanges
                    ? 'Exchanges'
                    : custom
                      ? 'Custom'
                      : 'Official'}
              </Badge>
              {(missing || typed) && (
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className="h-7 w-7 text-muted-foreground"
                  title={missing ? 'Use the official rate' : 'Undo the rate typed by hand'}
                  disabled={busy}
                  onClick={() => changeRate(() => onReset(code))}
                >
                  {busy ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <RotateCcw className="h-3.5 w-3.5" />
                  )}
                </Button>
              )}
            </>
          )}
        </div>
      </form>
      {error && <p className="text-xs text-destructive mt-1.5">{error}</p>}

      <AlertDialog open={pending != null} onOpenChange={(open) => !open && setPending(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Change the {code} rate?</AlertDialogTitle>
            <AlertDialogDescription>
              {paymentCount === 1
                ? '1 recorded payment will be counted'
                : `${paymentCount} recorded payments will be counted`}{' '}
              at the new rate. Debts that were settled can come back.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                if (pending) run(pending);
                setPending(null);
              }}
            >
              Change rate
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </li>
  );
}

// ─── Exchange log ─────────────────────────────────────────────────────────────

interface AddExchangeDialogProps {
  /** Currencies the dialog opens with. */
  defaults: { from: string; to: string };
  pinned: string[];
  paymentCount: number;
  onAdd: (data: ExchangeInput) => Promise<void>;
  onPreview: (data: ExchangeInput) => Promise<RatePreview[]>;
}

function AddExchangeDialog({
  defaults,
  pinned,
  paymentCount,
  onAdd,
  onPreview,
}: AddExchangeDialogProps) {
  const [open, setOpen] = useState(false);
  const [from, setFrom] = useState(defaults.from);
  const [to, setTo] = useState(defaults.to);
  const [gave, setGave] = useState('');
  const [got, setGot] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const fromAmount = parseFloat(gave);
  const toAmount = parseFloat(got);
  const valid = fromAmount > 0 && toAmount > 0 && from !== to;

  // What saving would do to the rates in use; null while it is not known.
  const [preview, setPreview] = useState<RatePreview[] | null>(null);
  useEffect(() => {
    setPreview(null);
    if (!open || !valid) return;
    let stale = false;
    const timer = setTimeout(() => {
      onPreview({ from, fromAmount, to, toAmount })
        .then((changes) => !stale && setPreview(changes))
        .catch(() => {}); // saving will say what is wrong
    }, 300);
    return () => {
      stale = true;
      clearTimeout(timer);
    };
  }, [open, valid, from, to, fromAmount, toAmount]);

  // Picking the currency of the other side swaps the two.
  const pickFrom = (code: string) => {
    if (code === to) setTo(from);
    setFrom(code);
  };
  const pickTo = (code: string) => {
    if (code === from) setFrom(to);
    setTo(code);
  };

  const handleOpen = (next: boolean) => {
    setOpen(next);
    if (!next) return;
    setFrom(defaults.from);
    setTo(defaults.to);
    setGave('');
    setGot('');
    setError(null);
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!valid) return;
    setLoading(true);
    setError(null);
    try {
      await onAdd({ from, fromAmount, to, toAmount });
      setOpen(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save the exchange.');
    } finally {
      setLoading(false);
    }
  };

  const side = (
    id: string,
    label: string,
    currency: string,
    setCurrency: (code: string) => void,
    amount: string,
    setAmount: (value: string) => void,
  ) => (
    <div className="space-y-2">
      <Label htmlFor={id}>{label}</Label>
      <div className="flex gap-2">
        <CurrencySelect
          value={currency}
          onChange={setCurrency}
          disabled={loading}
          pinned={pinned}
          compact
          className="w-24 shrink-0"
          aria-label={`Currency ${label.toLowerCase()}`}
        />
        <Input
          id={id}
          type="number"
          inputMode="decimal"
          step="any"
          min="0"
          placeholder="0.00"
          value={amount}
          onChange={(e) => setAmount(e.target.value)}
          disabled={loading}
        />
      </div>
    </div>
  );

  return (
    <Dialog open={open} onOpenChange={handleOpen}>
      <DialogTrigger asChild>
        <Button size="sm" variant="outline" className="shrink-0">
          <Plus className="h-4 w-4 mr-1.5" />
          Add exchange
        </Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Add exchange</DialogTitle>
          <DialogDescription>
            What you gave and what you got. The rate is worked out for you.
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="space-y-4">
          {side('exchange-gave', 'You gave', from, pickFrom, gave, setGave)}
          {side('exchange-got', 'You got', to, pickTo, got, setGot)}

          {valid && (
            <div className="text-sm text-muted-foreground space-y-1">
              <p>
                Rate of this exchange:{' '}
                <span className="font-medium text-foreground tabular-nums">
                  {exchangeRateText(from, fromAmount, to, toAmount)}
                </span>
              </p>
              {preview &&
                (preview.length === 0 ? (
                  <p>The rates in use stay as they are.</p>
                ) : (
                  <p>
                    After saving:{' '}
                    {preview.map((change, i) => (
                      <span key={`${change.from}-${change.to}`}>
                        {i > 0 && ', '}
                        <span className="font-medium text-foreground tabular-nums">
                          {rateText(change.from, change.to, change.rate)}
                        </span>
                      </span>
                    ))}
                  </p>
                ))}
            </div>
          )}
          {paymentCount > 0 && (
            <p className="text-xs text-muted-foreground">
              This changes the rate, so the{' '}
              {paymentCount === 1 ? 'recorded payment' : `${paymentCount} recorded payments`} will
              be counted at the new one.
            </p>
          )}
          {error && <p className="text-sm text-destructive">{error}</p>}

          <Button type="submit" className="w-full" disabled={loading || !valid}>
            {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : 'Add exchange'}
          </Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}

interface ExchangeLogProps {
  exchanges: Exchange[];
  rates: RatesMap;
  eventCurrency: string;
  usedCurrencies: string[];
  paymentCount: number;
  onAdd: (data: ExchangeInput) => Promise<void>;
  onPreview: (data: ExchangeInput) => Promise<RatePreview[]>;
  onRemove: (exchangeId: string) => Promise<void>;
}

function ExchangeLog({
  exchanges,
  rates,
  eventCurrency,
  usedCurrencies,
  paymentCount,
  onAdd,
  onPreview,
  onRemove,
}: ExchangeLogProps) {
  const [removing, setRemoving] = useState<string | null>(null);
  const [confirming, setConfirming] = useState<Exchange | null>(null);
  const [error, setError] = useState<string | null>(null);

  // A new exchange is most often like the last one.
  const last = exchanges[exchanges.length - 1];
  const other =
    usedCurrencies.find((c) => c !== eventCurrency) ??
    COMMON_CURRENCIES.find((c) => c !== eventCurrency)!;
  const defaults = last ? { from: last.from, to: last.to } : { from: eventCurrency, to: other };
  // A pair is not in use when a typed rate, or the other rates, already fix it.
  const pairs = exchangePairs(exchanges).map((pair) => {
    const stored = rateBetween(rates, pair.from, pair.to);
    const inUse = stored == null || Math.abs(stored / (pair.got / pair.given) - 1) < 1e-9;
    const typed = rates[pair.from]?.typed?.to === pair.to || rates[pair.to]?.typed?.to === pair.from;
    return { ...pair, inUse, typed };
  });
  const noted = pairs.filter((pair) => pair.count > 1 || !pair.inUse);

  const remove = async (id: string) => {
    setRemoving(id);
    setError(null);
    try {
      await onRemove(id);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not remove the exchange.');
    } finally {
      setRemoving(null);
    }
  };

  return (
    <div className="space-y-2 border-t pt-3">
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <p className="text-sm font-medium">Exchanges</p>
          <p className="text-xs text-muted-foreground">
            Log the money you changed. The rate becomes the average of your exchanges.
          </p>
        </div>
        <AddExchangeDialog
          defaults={defaults}
          pinned={usedCurrencies}
          paymentCount={paymentCount}
          onAdd={onAdd}
          onPreview={onPreview}
        />
      </div>

      {exchanges.length > 0 && (
        <ul className="space-y-1.5">
          {exchanges.map((x) => (
            <li key={x.id} className="flex items-center gap-2 rounded-lg border px-3 py-2">
              <div className="min-w-0 flex-1">
                <p className="text-sm font-medium tabular-nums truncate">
                  {formatCurrency(x.fromAmount, x.from)}
                  <ArrowRight className="inline h-3.5 w-3.5 mx-1.5 text-muted-foreground" />
                  {formatCurrency(x.toAmount, x.to)}
                </p>
                <p className="text-xs text-muted-foreground tabular-nums">
                  {exchangeRateText(x.from, x.fromAmount, x.to, x.toAmount)}
                </p>
              </div>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="h-7 w-7 shrink-0 text-muted-foreground hover:text-destructive"
                title="Remove this exchange"
                disabled={removing != null}
                onClick={() => (paymentCount > 0 ? setConfirming(x) : remove(x.id))}
              >
                {removing === x.id ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Trash2 className="h-3.5 w-3.5" />
                )}
              </Button>
            </li>
          ))}
        </ul>
      )}
      {noted.map((pair) => (
        <p key={`${pair.from}-${pair.to}`} className="text-xs text-muted-foreground tabular-nums">
          {pair.count > 1 ? `Average of ${pair.count}: ` : ''}
          <span className={pair.inUse ? 'font-medium text-foreground' : 'line-through'}>
            {exchangeRateText(pair.from, pair.given, pair.to, pair.got)}
          </span>
          {!pair.inUse &&
            (pair.typed
              ? ' · not in use: the rate typed by hand comes first'
              : ' · not in use: your other rates already set this pair')}
        </p>
      ))}
      {error && <p className="text-xs text-destructive">{error}</p>}

      <AlertDialog open={confirming != null} onOpenChange={(open) => !open && setConfirming(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Remove this exchange?</AlertDialogTitle>
            <AlertDialogDescription>
              The rate is worked out again without it.{' '}
              {paymentCount === 1
                ? '1 recorded payment will be counted'
                : `${paymentCount} recorded payments will be counted`}{' '}
              at the new rate. Debts that were settled can come back.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                if (confirming) remove(confirming.id);
                setConfirming(null);
              }}
            >
              Remove
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

// ─── Main Page ────────────────────────────────────────────────────────────────

export default function EventPage() {
  const { slug } = useParams<{ slug: string }>();
  const {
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
  } = useEvent(slug!);

  useEffect(() => {
    document.title = event ? `${event.name} · Split` : 'Split';
    return () => {
      document.title = 'Split';
    };
  }, [event?.name]);

  const [settlingIdx, setSettlingIdx] = useState<number | null>(null);
  const [unsettlingId, setUnsettlingId] = useState<string | null>(null);

  const [editingName, setEditingName] = useState(false);
  const [draftName, setDraftName] = useState('');
  const [renamingLoading, setRenamingLoading] = useState(false);

  const [newName, setNewName] = useState('');
  const [addingParticipant, setAddingParticipant] = useState(false);
  const [participantError, setParticipantError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [undoLoading, setUndoLoading] = useState(false);
  const [redoLoading, setRedoLoading] = useState(false);
  const [currencyLoading, setCurrencyLoading] = useState(false);
  const [currencyError, setCurrencyError] = useState<string | null>(null);

  const handleChangeCurrency = async (code: string) => {
    setCurrencyLoading(true);
    setCurrencyError(null);
    try {
      await changeCurrency(code);
    } catch (err) {
      setCurrencyError(err instanceof Error ? err.message : 'Could not change the currency.');
    } finally {
      setCurrencyLoading(false);
    }
  };

  const handleAddParticipant = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newName.trim();
    if (!trimmed) return;
    setAddingParticipant(true);
    setParticipantError(null);
    try {
      await addParticipant(trimmed);
      setNewName('');
    } catch (err) {
      setParticipantError(err instanceof Error ? err.message : 'Failed to add participant.');
    } finally {
      setAddingParticipant(false);
    }
  };

  const handleCopyLink = () => {
    navigator.clipboard.writeText(window.location.href);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const startEditingName = () => {
    if (!event) return;
    setDraftName(event.name);
    setEditingName(true);
  };

  const cancelEditingName = () => {
    setEditingName(false);
    setDraftName('');
  };

  const submitRename = async () => {
    const trimmed = draftName.trim();
    if (!trimmed || !event || trimmed === event.name) {
      cancelEditingName();
      return;
    }
    setRenamingLoading(true);
    try {
      await renameEvent(trimmed);
      setEditingName(false);
    } catch {
      // keep the editor open so the user can retry
    } finally {
      setRenamingLoading(false);
    }
  };

  const handleUndo = async () => {
    setUndoLoading(true);
    try { await undo(); } finally { setUndoLoading(false); }
  };

  const handleRedo = async () => {
    setRedoLoading(true);
    try { await redo(); } finally { setRedoLoading(false); }
  };

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
      </div>
    );
  }

  if (error || !event) {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center gap-4 text-center p-4">
        <p className="text-lg font-semibold">Event not found</p>
        <p className="text-sm text-muted-foreground">{error ?? 'This link may be invalid.'}</p>
        <Button variant="outline" onClick={() => (window.location.href = '/')}>
          Go home
        </Button>
      </div>
    );
  }

  const payments = settlement?.payments ?? [];
  const usedCurrencies = [
    ...new Set([
      event.currency,
      ...event.expenses.map((e) => e.currency),
      ...payments.map((p) => p.currency),
      ...(event.exchanges ?? []).flatMap((x) => [x.from, x.to]),
    ]),
  ];
  const otherCurrencies = usedCurrencies.filter((c) => c !== event.currency);
  const missingRates = settlement?.missingRates ?? [];
  // Settlement amounts come back in the currency they were computed in.
  const settleCurrency = settlement?.currency ?? event.currency;

  /** Amount in the event currency, or null while its rate is unknown. */
  const toEventCurrency = (amount: number, currency: string) => {
    const rate = rateBetween(event.rates, currency, event.currency);
    return rate == null ? null : amount * rate;
  };
  const converted = event.expenses.map((e) => toEventCurrency(e.amount, e.currency));
  const totalSpent = converted.includes(null)
    ? '—'
    : formatCurrency(
        converted.reduce<number>((sum, v) => sum + (v ?? 0), 0),
        event.currency,
      );
  const hasSettlements = (settlement?.transactions?.length ?? 0) > 0;

  return (
    <div className="min-h-screen bg-background">
      {/* ── Header ── */}
      <header className="border-b bg-background/95 backdrop-blur sticky top-0 z-10">
        <div className="max-w-5xl mx-auto px-3 sm:px-4 h-14 sm:h-16 flex items-center justify-between gap-2 sm:gap-4">
          <div className="flex items-center gap-2 sm:gap-3 min-w-0 flex-1">
            <Link to="/" className="h-8 w-8 rounded-md bg-primary flex items-center justify-center shrink-0 hover:opacity-80 transition-opacity" title="Back to home">
              <SplitSquareVertical className="h-4 w-4 text-primary-foreground" />
            </Link>
            <div className="min-w-0 flex-1">
              {editingName ? (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    submitRename();
                  }}
                  className="flex items-center gap-1"
                >
                  <Input
                    autoFocus
                    value={draftName}
                    onChange={(e) => setDraftName(e.target.value)}
                    onBlur={submitRename}
                    onKeyDown={(e) => {
                      if (e.key === 'Escape') cancelEditingName();
                    }}
                    disabled={renamingLoading}
                    className="h-8 text-base font-semibold"
                    maxLength={120}
                  />
                  {renamingLoading && <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />}
                </form>
              ) : (
                <button
                  type="button"
                  onClick={startEditingName}
                  className="group flex items-center gap-1.5 max-w-full text-left hover:opacity-80 transition-opacity"
                  title="Rename event"
                >
                  <h1 className="font-semibold text-base leading-tight truncate">{event.name}</h1>
                  <Pencil className="h-3.5 w-3.5 text-muted-foreground opacity-0 group-hover:opacity-100 transition-opacity shrink-0" />
                </button>
              )}
              <p className="text-xs text-muted-foreground hidden sm:block">
                {event.participants.length} participant{event.participants.length !== 1 ? 's' : ''}{' '}
                · {totalSpent} total
              </p>
            </div>
          </div>

          <div className="flex items-center gap-0.5 sm:gap-2 shrink-0">
            <ThemeToggle />

            <Button
              variant="outline"
              size="sm"
              onClick={handleCopyLink}
              className="px-2 sm:px-3"
              title="Share event link"
            >
              {copied ? (
                <>
                  <Check className="h-3.5 w-3.5 sm:mr-1.5" />
                  <span className="hidden sm:inline">Copied</span>
                </>
              ) : (
                <>
                  <Copy className="h-3.5 w-3.5 sm:mr-1.5" />
                  <span className="hidden sm:inline">Share</span>
                </>
              )}
            </Button>

            <AddExpenseDialog
              participants={event.participants}
              currency={event.currency}
              usedCurrencies={usedCurrencies}
              currencyLocked={event.singleCurrency}
              onAdd={addExpense}
            />
          </div>
        </div>
      </header>

      {/* ── Body ── */}
      <main className="max-w-5xl mx-auto px-3 sm:px-4 py-4 sm:py-8 space-y-4 sm:space-y-6">
        {/* Stats */}
        <div className="grid grid-cols-3 gap-3">
          {[
            { icon: Users, label: 'Participants', value: event.participants.length },
            { icon: Receipt, label: 'Expenses', value: event.expenses.length },
            { icon: TrendingUp, label: 'Total spent', value: totalSpent },
          ].map(({ icon: Icon, label, value }) => (
            <Card key={label} className="text-center">
              <CardContent className="pt-4 pb-3 px-2 sm:px-3">
                <Icon className="h-4 w-4 mx-auto mb-1.5 text-muted-foreground" />
                <p className="text-base sm:text-xl font-bold tabular-nums truncate">{value}</p>
                <p className="text-xs text-muted-foreground mt-0.5">{label}</p>
              </CardContent>
            </Card>
          ))}
        </div>

        {/* Main grid */}
        <div className="grid gap-6 lg:grid-cols-2">
          {/* Participants */}
          <SectionCard
            icon={Users}
            title="Participants"
            description="Add everyone who's sharing costs."
            storageKey="participants"
            contentClassName="space-y-4"
          >
              {event.participants.length === 0 ? (
                <p className="text-sm text-muted-foreground text-center py-4">
                  No participants yet.
                </p>
              ) : (
                <div className="flex flex-wrap gap-2">
                  {event.participants.map((p) => (
                    <ParticipantBadge key={p.id} participant={p} onRemove={removeParticipant} />
                  ))}
                </div>
              )}
              <Separator />
              <form onSubmit={handleAddParticipant} className="flex gap-2">
                <Input
                  placeholder="Name"
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  disabled={addingParticipant}
                  className="flex-1"
                />
                <Button type="submit" size="sm" disabled={addingParticipant || !newName.trim()}>
                  {addingParticipant ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <Plus className="h-4 w-4" />
                  )}
                </Button>
              </form>
              {participantError && (
                <p className="text-sm text-destructive">{participantError}</p>
              )}
          </SectionCard>

          {/* Expenses */}
          <SectionCard
            icon={Receipt}
            title="Expenses"
            description={
              event.expenses.length === 0
                ? 'No expenses yet — add one above.'
                : `${event.expenses.length} expense${event.expenses.length !== 1 ? 's' : ''} recorded.`
            }
            storageKey="expenses"
          >
              {event.expenses.length === 0 ? (
                <div className="text-center py-8 text-muted-foreground">
                  <Receipt className="h-8 w-8 mx-auto mb-2 opacity-30" />
                  <p className="text-sm">No expenses yet.</p>
                </div>
              ) : (
                <ul className="space-y-3">
                  {event.expenses.map((expense, idx) => (
                    <li key={expense.id}>
                      {idx > 0 && <Separator className="mb-3" />}
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0 flex-1">
                          <p className="font-medium text-sm truncate">{expense.title}</p>
                          <p className="text-xs text-muted-foreground mt-0.5">
                            Paid by{' '}
                            <span className="font-medium text-foreground">
                              {expense.paidBy.name}
                            </span>
                            {expense.splits.length > 0 && (
                              <> · split {expense.splits.length} way{expense.splits.length !== 1 ? 's' : ''}</>
                            )}
                          </p>
                        </div>
                        <div className="flex items-center gap-1 shrink-0">
                          <div className="text-right">
                            <p className="font-semibold text-sm tabular-nums">
                              {formatCurrency(expense.amount, expense.currency)}
                            </p>
                            {expense.currency !== event.currency && converted[idx] != null && (
                              <p className="text-xs text-muted-foreground tabular-nums">
                                ≈ {formatCurrency(converted[idx]!, event.currency)}
                              </p>
                            )}
                          </div>
                          {/* Edit */}
                          <EditExpenseDialog
                            expense={expense}
                            participants={event.participants}
                            currency={event.currency}
                            usedCurrencies={usedCurrencies}
                            currencyLocked={event.singleCurrency}
                            onEdit={editExpense}
                          />
                          {/* Delete */}
                          <AlertDialog>
                            <AlertDialogTrigger asChild>
                              <Button variant="ghost" size="icon" className="h-7 w-7 text-muted-foreground hover:text-destructive">
                                <Trash2 className="h-3.5 w-3.5" />
                              </Button>
                            </AlertDialogTrigger>
                            <AlertDialogContent>
                              <AlertDialogHeader>
                                <AlertDialogTitle>Delete expense?</AlertDialogTitle>
                                <AlertDialogDescription>
                                  <strong>{expense.title}</strong> ({formatCurrency(expense.amount, expense.currency)}) will be removed.
                                  You can undo this with the undo button.
                                </AlertDialogDescription>
                              </AlertDialogHeader>
                              <AlertDialogFooter>
                                <AlertDialogCancel>Cancel</AlertDialogCancel>
                                <AlertDialogAction onClick={() => deleteExpense(expense.id)}>
                                  Delete
                                </AlertDialogAction>
                              </AlertDialogFooter>
                            </AlertDialogContent>
                          </AlertDialog>
                        </div>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
          </SectionCard>
        </div>

        {/* Currency & exchange rates */}
        {!event.singleCurrency && (
        <SectionCard
          icon={Coins}
          title="Currency"
          description={`Balances and settlements are shown in ${event.currency}. Each expense keeps the currency it was paid in.`}
          storageKey="currency"
          contentClassName="space-y-3"
          headerActions={
            <div className="flex items-center gap-2 shrink-0">
              <span className="text-xs text-muted-foreground hidden sm:inline">Settle in</span>
              {currencyLoading && <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />}
              <CurrencySelect
                value={event.currency}
                onChange={handleChangeCurrency}
                disabled={currencyLoading}
                pinned={usedCurrencies}
                compact
                className="h-9 w-24"
                aria-label="Settle in"
              />
            </div>
          }
        >
          {currencyError && <p className="text-sm text-destructive">{currencyError}</p>}
          {otherCurrencies.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              Everything is in {event.currency}. Add an expense or an exchange in another
              currency and its rate shows up here.
            </p>
          ) : (
            <>
              <ul className="space-y-2">
                {otherCurrencies.map((code) => (
                  <RateRow
                    key={`${code}-${event.currency}`}
                    code={code}
                    eventCurrency={event.currency}
                    rates={event.rates}
                    onSet={setRate}
                    onReset={resetRate}
                    paymentCount={payments.length}
                  />
                ))}
              </ul>
              <p className="text-xs text-muted-foreground">
                Rates start at the official rate. Type the rate you really exchanged at to
                replace it, with any amount on the left (10, 100…).
                {payments.length > 0 &&
                  ' Changing a rate also re-values the payments already recorded.'}{' '}
                <a
                  href="https://www.exchangerate-api.com"
                  target="_blank"
                  rel="noreferrer"
                  className="underline underline-offset-2"
                >
                  Rates By Exchange Rate API
                </a>
              </p>
            </>
          )}
          {event.exchanges && (
            <ExchangeLog
              exchanges={event.exchanges}
              rates={event.rates}
              eventCurrency={event.currency}
              usedCurrencies={usedCurrencies}
              paymentCount={payments.length}
              onAdd={addExchange}
              onPreview={previewExchange}
              onRemove={removeExchange}
            />
          )}
        </SectionCard>
        )}

        {/* Settlements */}
        <SectionCard
          icon={TrendingUp}
          title="Settlements"
          description="Minimum transactions needed to settle all debts."
          storageKey="settlements"
        >
            {!settlement || event.expenses.length === 0 ? (
              <div className="text-center py-8 text-muted-foreground">
                <TrendingUp className="h-8 w-8 mx-auto mb-2 opacity-30" />
                <p className="text-sm">Add expenses to see who owes what.</p>
              </div>
            ) : missingRates.length > 0 ? (
              <div className="rounded-lg border border-destructive/40 bg-destructive/5 px-4 py-3">
                <p className="text-sm font-medium">
                  Set the exchange rate for {missingRates.join(', ')} to see who owes what.
                </p>
                <p className="text-xs text-muted-foreground mt-0.5">
                  The official rate could not be loaded. Type it in the Currency section above.
                </p>
              </div>
            ) : !hasSettlements ? (
              <div className="flex items-center gap-3 rounded-lg bg-secondary/50 px-4 py-3">
                <Check className="h-5 w-5 text-green-600 shrink-0" />
                <p className="text-sm font-medium">All settled up! Everyone is even.</p>
              </div>
            ) : (
              <div className="space-y-3">
                <ul className="space-y-2">
                  {settlement.transactions.map((tx, i) => (
                    <li
                      key={i}
                      className="flex items-center gap-2 sm:gap-3 rounded-lg border px-2.5 sm:px-4 py-2.5 sm:py-3"
                    >
                      <div className="h-6 w-6 sm:h-7 sm:w-7 rounded-full bg-secondary flex items-center justify-center shrink-0">
                        <span className="text-[10px] sm:text-xs font-semibold">
                          {tx.from[0].toUpperCase()}
                        </span>
                      </div>
                      <span className="font-medium text-xs sm:text-sm truncate">{tx.from}</span>
                      <ArrowRight className="h-3.5 w-3.5 sm:h-4 sm:w-4 text-muted-foreground shrink-0" />
                      <div className="h-6 w-6 sm:h-7 sm:w-7 rounded-full bg-primary flex items-center justify-center shrink-0">
                        <span className="text-[10px] sm:text-xs font-semibold text-primary-foreground">
                          {tx.to[0].toUpperCase()}
                        </span>
                      </div>
                      <span className="font-medium text-xs sm:text-sm truncate flex-1 min-w-0">
                        {tx.to}
                      </span>
                      <span className="font-bold text-xs sm:text-sm tabular-nums shrink-0">
                        {formatCurrency(tx.amount, settleCurrency)}
                      </span>
                      <Button
                        size="sm"
                        variant="outline"
                        className="h-8 w-8 p-0 sm:h-9 sm:w-auto sm:px-3 shrink-0"
                        disabled={settlingIdx === i}
                        onClick={async () => {
                          setSettlingIdx(i);
                          try {
                            await settlePayment({
                              fromId: tx.fromId,
                              toId: tx.toId,
                              amount: tx.amount,
                              currency: settleCurrency,
                            });
                          } catch {
                            // Refused as out of date: the list now shows the current amounts.
                          } finally {
                            setSettlingIdx(null);
                          }
                        }}
                        title={`Mark ${tx.from} → ${tx.to} as paid`}
                      >
                        {settlingIdx === i ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <>
                            <Check className="h-3.5 w-3.5 sm:mr-1" />
                            <span className="hidden sm:inline">Settle</span>
                          </>
                        )}
                      </Button>
                    </li>
                  ))}
                </ul>
                {settlement.balances && settlement.balances.length > 0 && (
                  <>
                    <Separator />
                    <div>
                      <p className="text-xs font-medium text-muted-foreground uppercase tracking-wide mb-2">
                        Net balances
                      </p>
                      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                        {settlement.balances.map((b) => (
                          <div key={b.participantId} className="flex items-center justify-between rounded-md bg-secondary/40 px-3 py-2">
                            <span className="text-sm truncate mr-2">{b.name}</span>
                            <span className={`text-xs font-semibold tabular-nums shrink-0 ${
                              b.amount > 0 ? 'text-green-600' : b.amount < 0 ? 'text-destructive' : 'text-muted-foreground'
                            }`}>
                              {b.amount > 0 ? '+' : ''}{formatCurrency(b.amount, settleCurrency)}
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  </>
                )}
              </div>
            )}

            {/* Recorded settlements */}
            {payments.length > 0 && (
              <>
                <Separator className="my-4" />
                <p className="text-xs font-medium text-muted-foreground uppercase tracking-wide mb-2">
                  Recorded payments
                </p>
                <ul className="space-y-1.5">
                  {payments.map((p) => {
                    const fromName = event.participants.find((x) => x.id === p.fromId)?.name ?? '?';
                    const toName = event.participants.find((x) => x.id === p.toId)?.name ?? '?';
                    return (
                      <li
                        key={p.id}
                        className="flex items-center gap-2 text-sm rounded-md bg-secondary/40 px-3 py-2"
                      >
                        <Check className="h-3.5 w-3.5 text-green-600 shrink-0" />
                        <span className="truncate">
                          <span className="font-medium">{fromName}</span>
                          <span className="text-muted-foreground"> paid </span>
                          <span className="font-medium">{toName}</span>
                        </span>
                        <span className="font-semibold tabular-nums ml-auto shrink-0">
                          {formatCurrency(p.amount, p.currency)}
                        </span>
                        <Button
                          variant="ghost"
                          size="icon"
                          className="h-7 w-7"
                          disabled={unsettlingId === p.id}
                          onClick={async () => {
                            setUnsettlingId(p.id);
                            try {
                              await unsettlePayment(p.id);
                            } finally {
                              setUnsettlingId(null);
                            }
                          }}
                          title="Undo this settlement"
                        >
                          {unsettlingId === p.id ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          ) : (
                            <Trash2 className="h-3.5 w-3.5" />
                          )}
                        </Button>
                      </li>
                    );
                  })}
                </ul>
              </>
            )}
        </SectionCard>

        {/* History Log */}
        <SectionCard
          icon={Clock}
          title="History"
          storageKey="history"
          headerActions={
            <div className="flex gap-1 shrink-0">
              <Button
                variant="outline"
                size="sm"
                onClick={handleUndo}
                disabled={!canUndo || undoLoading}
              >
                <Undo2 className="h-3.5 w-3.5 mr-1.5" />
                Undo
              </Button>
              <Button
                variant="outline"
                size="sm"
                onClick={handleRedo}
                disabled={!canRedo || redoLoading}
              >
                <Redo2 className="h-3.5 w-3.5 mr-1.5" />
                Redo
              </Button>
            </div>
          }
        >
          <HistoryLog history={history} />
        </SectionCard>
      </main>
    </div>
  );
}
