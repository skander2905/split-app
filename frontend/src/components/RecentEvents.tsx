import { useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { X } from 'lucide-react';
import { forgetEvent, useRecentEvents, type RecentEvent } from '@/lib/recentEvents';
import { relativeTime } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';

const COLLAPSED_COUNT = 5;

export function RecentEvents() {
  const events = useRecentEvents();
  const [showAll, setShowAll] = useState(false);
  // Kept after closing so the name doesn't vanish during the dialog's exit animation.
  const [pending, setPending] = useState<RecentEvent | null>(null);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const removedRef = useRef(false);

  const visible = showAll ? events : events.slice(0, COLLAPSED_COUNT);

  return (
    <>
      {events.length > 0 && (
        <section className="mt-6 w-full max-w-md" aria-labelledby="recent-events-title">
          <div className="flex items-baseline justify-between gap-3 px-1 mb-2">
            <h2
              id="recent-events-title"
              ref={headingRef}
              tabIndex={-1}
              className="text-sm font-medium focus:outline-none"
            >
              Recent events
            </h2>
            <span className="text-xs text-muted-foreground">Opened on this device</span>
          </div>

          <ul className="rounded-lg border bg-card divide-y overflow-hidden">
            {visible.map((event) => (
              <li key={event.slug} className="flex items-center gap-1 pr-2">
                <Link
                  to={`/event/${encodeURIComponent(event.slug)}`}
                  className="flex-1 min-w-0 px-4 py-2.5 transition-colors hover:bg-accent/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                >
                  <p className="text-sm font-medium truncate">{event.name}</p>
                  <p className="text-xs text-muted-foreground mt-0.5">
                    Opened {relativeTime(event.openedAt)}
                  </p>
                </Link>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className="h-8 w-8 shrink-0 text-muted-foreground"
                  title="Remove from this list"
                  aria-label={`Remove ${event.name} from this list`}
                  onClick={() => {
                    setPending(event);
                    setConfirmOpen(true);
                  }}
                >
                  <X className="h-4 w-4" />
                </Button>
              </li>
            ))}
          </ul>

          {events.length > COLLAPSED_COUNT && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="mt-1 w-full text-muted-foreground"
              aria-expanded={showAll}
              onClick={() => setShowAll((v) => !v)}
            >
              {showAll ? 'Show fewer' : `Show all ${events.length}`}
            </Button>
          )}
        </section>
      )}

      <AlertDialog open={confirmOpen} onOpenChange={setConfirmOpen}>
        <AlertDialogContent
          onCloseAutoFocus={(e) => {
            if (!removedRef.current) return;
            removedRef.current = false;
            // The row's button that opened the dialog is gone; don't drop focus on <body>.
            e.preventDefault();
            (headingRef.current ?? document.getElementById('event-name'))?.focus();
          }}
        >
          <AlertDialogHeader>
            <AlertDialogTitle>Remove “{pending?.name}” from this list?</AlertDialogTitle>
            <AlertDialogDescription>
              It is only removed from this device. The event is not deleted, and anyone with
              its link can still open it — but you will need that link to find it again.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                if (!pending) return;
                removedRef.current = true;
                forgetEvent(pending.slug);
              }}
            >
              Remove from list
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
