import { clsx, type ClassValue } from 'clsx';
import { twMerge } from 'tailwind-merge';

/** Utility for merging Tailwind classes safely (shadcn/ui convention). */
export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

export function formatCurrency(amount: number, currency = 'TND'): string {
  try {
    return new Intl.NumberFormat('fr-TN', {
      style: 'currency',
      currency,
    }).format(amount);
  } catch {
    // Intl throws on a malformed code; show the number rather than a blank page.
    return `${amount.toFixed(2)} ${currency}`;
  }
}

export function relativeTime(time: string | number): string {
  const diff = Date.now() - new Date(time).getTime();
  const s = Math.floor(diff / 1000);
  if (s < 60) return 'just now';
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h ago`;
  return `${Math.floor(h / 24)}d ago`;
}
