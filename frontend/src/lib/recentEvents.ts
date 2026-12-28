import { useSyncExternalStore } from 'react';

export interface RecentEvent {
  slug: string;
  name: string;
  openedAt: number;
}

export const RECENT_EVENTS_KEY = 'splitease-recent-events';
export const MAX_RECENT_EVENTS = 20;

const EMPTY: RecentEvent[] = [];
const listeners = new Set<() => void>();

// useSyncExternalStore needs the same array back while storage is unchanged.
let cachedRaw: string | null = null;
let cached: RecentEvent[] = EMPTY;

function isRecentEvent(item: unknown): item is RecentEvent {
  if (!item || typeof item !== 'object') return false;
  const { slug, name, openedAt } = item as Record<string, unknown>;
  return (
    typeof slug === 'string' &&
    slug !== '' &&
    typeof name === 'string' &&
    name !== '' &&
    typeof openedAt === 'number' &&
    Number.isFinite(openedAt)
  );
}

function parse(raw: string | null): RecentEvent[] {
  if (!raw) return EMPTY;
  try {
    const data: unknown = JSON.parse(raw);
    if (!Array.isArray(data)) return EMPTY;
    const now = Date.now();
    const seen = new Set<string>();
    return data
      .filter(isRecentEvent)
      // A clock set back must not pin an entry to the top.
      .map(({ slug, name, openedAt }) => ({ slug, name, openedAt: Math.min(openedAt, now) }))
      .sort((a, b) => b.openedAt - a.openedAt)
      .filter((e) => !seen.has(e.slug) && seen.add(e.slug))
      .slice(0, MAX_RECENT_EVENTS);
  } catch {
    return EMPTY;
  }
}

/** Most recently opened first. Never throws: unreadable storage reads as empty. */
export function getRecentEvents(): RecentEvent[] {
  let raw: string | null;
  try {
    raw = localStorage.getItem(RECENT_EVENTS_KEY);
  } catch {
    return EMPTY;
  }
  if (raw !== cachedRaw) {
    cachedRaw = raw;
    cached = parse(raw);
  }
  return cached;
}

function save(list: RecentEvent[]): void {
  try {
    localStorage.setItem(RECENT_EVENTS_KEY, JSON.stringify(list));
  } catch {
    // Storage is full or blocked (private mode): the list just isn't kept.
    return;
  }
  listeners.forEach((listener) => listener());
}

/** Adds the event, or moves it to the top with its current name. */
export function rememberEvent(event: { slug: string; name: string }, now = Date.now()): void {
  if (!event.slug || !event.name) return;
  const others = getRecentEvents().filter((e) => e.slug !== event.slug);
  save(
    [{ slug: event.slug, name: event.name, openedAt: now }, ...others].slice(
      0,
      MAX_RECENT_EVENTS,
    ),
  );
}

/** Updates the stored name without re-adding an event the user chose to forget. */
export function syncRecentEventName(slug: string, name: string): void {
  const list = getRecentEvents();
  const current = list.find((e) => e.slug === slug);
  if (!name || !current || current.name === name) return;
  save(list.map((e) => (e.slug === slug ? { ...e, name } : e)));
}

/** Removes the event from this device's list only; the event itself is untouched. */
export function forgetEvent(slug: string): void {
  const list = getRecentEvents();
  if (list.some((e) => e.slug === slug)) save(list.filter((e) => e.slug !== slug));
}

function subscribe(listener: () => void): () => void {
  // The storage event only fires for changes made in other tabs.
  const onStorage = (e: StorageEvent) => {
    if (e.key === null || e.key === RECENT_EVENTS_KEY) listener();
  };
  listeners.add(listener);
  window.addEventListener('storage', onStorage);
  return () => {
    listeners.delete(listener);
    window.removeEventListener('storage', onStorage);
  };
}

export function useRecentEvents(): RecentEvent[] {
  return useSyncExternalStore(subscribe, getRecentEvents);
}
