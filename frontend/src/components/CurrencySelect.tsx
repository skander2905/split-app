import { COMMON_CURRENCIES, CURRENCIES, currencyName } from '@/lib/currencies';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectSeparator,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';

interface CurrencySelectProps {
  value: string;
  onChange: (code: string) => void;
  disabled?: boolean;
  /** Listed before the common ones, e.g. the currencies this event already uses. */
  pinned?: string[];
  /** Trigger shows only the code. */
  compact?: boolean;
  className?: string;
  'aria-label'?: string;
}

export function CurrencySelect({
  value,
  onChange,
  disabled,
  pinned = [],
  compact,
  className,
  'aria-label': ariaLabel = 'Currency',
}: CurrencySelectProps) {
  const top = [...new Set([...pinned, ...COMMON_CURRENCIES])];
  const rest = CURRENCIES.filter((c) => !top.includes(c));

  const item = (code: string) => (
    <SelectItem key={code} value={code}>
      <span className="font-medium tabular-nums">{code}</span>
      <span className="text-muted-foreground"> · {currencyName(code)}</span>
    </SelectItem>
  );

  return (
    <Select value={value} onValueChange={onChange} disabled={disabled}>
      <SelectTrigger className={className} aria-label={ariaLabel}>
        {compact ? <SelectValue>{value}</SelectValue> : <SelectValue />}
      </SelectTrigger>
      <SelectContent>
        {top.map(item)}
        <SelectSeparator />
        {rest.map(item)}
      </SelectContent>
    </Select>
  );
}
