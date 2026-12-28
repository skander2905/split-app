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
