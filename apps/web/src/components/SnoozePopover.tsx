import { useEffect, useRef, useState } from "react";
import { AlarmClock, BellOff, BellRing } from "lucide-react";

interface SnoozePopoverProps {
  isSnoozed: boolean;
  snoozedUntil: string | null;
  snoozeUntilActivity: boolean;
  disabled?: boolean;
  onSnooze: (opts: { until?: string | null; untilActivity?: boolean }) => Promise<unknown>;
  onUnsnooze: () => Promise<unknown>;
}

function addDaysIso(days: number): string {
  return new Date(Date.now() + days * 24 * 60 * 60 * 1000).toISOString();
}

export function SnoozePopover({
  isSnoozed,
  snoozedUntil,
  snoozeUntilActivity,
  disabled = false,
  onSnooze,
  onUnsnooze,
}: SnoozePopoverProps) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  const handleAction = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    try {
      await fn();
      setOpen(false);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div ref={rootRef} className="relative inline-block">
      <button
        type="button"
        disabled={disabled || busy}
        onClick={() => setOpen((prev) => !prev)}
        className={`inline-flex items-center gap-1 rounded-md border px-2 py-1 text-xs font-medium transition disabled:opacity-50 ${
          isSnoozed
            ? "border-amber-500/40 bg-amber-500/12 text-amber-200 hover:bg-amber-500/20"
            : "border-slate-700 bg-slate-800/70 text-slate-300 hover:border-slate-600 hover:text-slate-100"
        }`}
        title={
          isSnoozed
            ? snoozeUntilActivity
              ? "Snoozed until next remote update"
              : snoozedUntil
                ? `Snoozed until ${new Date(snoozedUntil).toLocaleString()}`
                : "Snoozed"
            : "Snooze item"
        }
      >
        {isSnoozed ? <BellOff className="h-3.5 w-3.5" /> : <AlarmClock className="h-3.5 w-3.5" />}
        <span className="hidden sm:inline">{isSnoozed ? "Snoozed" : "Snooze"}</span>
      </button>

      {open && (
        <div
          role="menu"
          className="absolute right-0 z-40 mt-1.5 w-56 rounded-lg border border-slate-700 bg-[#111827] p-1.5 shadow-xl"
        >
          <div className="px-2 py-1 text-[10px] font-semibold uppercase tracking-wider text-slate-500">
            Snooze Options
          </div>
          <button
            type="button"
            disabled={busy}
            onClick={() => void handleAction(() => onSnooze({ until: addDaysIso(1) }))}
            className="flex w-full items-center justify-between rounded px-2 py-1.5 text-left text-xs text-slate-200 hover:bg-slate-800 disabled:opacity-50"
          >
            <span>1 day</span>
            <span className="gho-mono text-[10px] text-slate-500">+24h</span>
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => void handleAction(() => onSnooze({ until: addDaysIso(3) }))}
            className="flex w-full items-center justify-between rounded px-2 py-1.5 text-left text-xs text-slate-200 hover:bg-slate-800 disabled:opacity-50"
          >
            <span>3 days</span>
            <span className="gho-mono text-[10px] text-slate-500">+72h</span>
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => void handleAction(() => onSnooze({ until: addDaysIso(7) }))}
            className="flex w-full items-center justify-between rounded px-2 py-1.5 text-left text-xs text-slate-200 hover:bg-slate-800 disabled:opacity-50"
          >
            <span>1 week</span>
            <span className="gho-mono text-[10px] text-slate-500">+7d</span>
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => void handleAction(() => onSnooze({ untilActivity: true, until: null }))}
            className="flex w-full items-center justify-between rounded px-2 py-1.5 text-left text-xs text-slate-200 hover:bg-slate-800 disabled:opacity-50"
          >
            <span>Until next remote update</span>
          </button>
          {isSnoozed && (
            <>
              <div className="my-1 border-t border-slate-800" />
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleAction(onUnsnooze)}
                className="flex w-full items-center gap-1.5 rounded px-2 py-1.5 text-left text-xs font-medium text-emerald-300 hover:bg-emerald-500/10 disabled:opacity-50"
              >
                <BellRing className="h-3.5 w-3.5" />
                <span>Unsnooze</span>
              </button>
            </>
          )}
        </div>
      )}
    </div>
  );
}
