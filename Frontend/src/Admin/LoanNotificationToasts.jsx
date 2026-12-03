import { useEffect, useState } from "react";
import { Bell, X } from "lucide-react";

const TOAST_DURATION = 8000;

function LoanNotificationToast({ toast, onDismiss, onNavigate }) {
  const [remaining, setRemaining] = useState(TOAST_DURATION);
  const [isHovered, setIsHovered] = useState(false);

  useEffect(() => {
    if (isHovered) return undefined;

    const timer = window.setTimeout(() => {
      setRemaining((value) => Math.max(value - 50, 0));
    }, 50);

    return () => window.clearTimeout(timer);
  }, [isHovered, remaining]);

  useEffect(() => {
    if (remaining === 0) onDismiss(toast.id);
  }, [remaining, onDismiss, toast.id]);

  return (
    <article
      onMouseEnter={() => setIsHovered(true)}
      onMouseLeave={() => setIsHovered(false)}
      className="pointer-events-auto relative w-full overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-[0_12px_40px_rgba(0,0,0,0.18)] transition hover:-translate-y-0.5 hover:shadow-xl"
    >
      <button
        type="button"
        onClick={() => {
          onNavigate(toast.id);
          onDismiss(toast.id);
        }}
        className="w-full cursor-pointer text-left"
      >
        <div className="flex items-center gap-2 border-b border-slate-100 bg-emerald-50/70 px-4 py-3">
          <span className="flex h-8 w-8 items-center justify-center rounded-full bg-[#008577] text-white">
            <Bell className="h-4 w-4" />
          </span>
          <span className="text-[10px] font-black uppercase tracking-wider text-[#00695C]">
            New loan
          </span>
        </div>
        <div className="px-4 py-3">
          <p className="text-sm font-bold text-slate-800">{toast.loanNumber}</p>
          <p className="mt-1 text-xs text-slate-600">{toast.customerName}</p>
          <p className="mt-1 text-xs font-semibold text-[#008577]">{toast.principal}</p>
          <p className="mt-3 border-t border-slate-100 pt-2 text-[11px] font-semibold text-slate-500">
            Click to view loan details
          </p>
        </div>
      </button>
      <button
        type="button"
        aria-label="Dismiss loan notification"
        onClick={() => onDismiss(toast.id)}
        className="absolute right-4 top-3 flex h-7 w-7 items-center justify-center rounded-full text-slate-400 hover:bg-white hover:text-slate-700"
      >
        <X className="h-4 w-4" />
      </button>
      <div className="h-1 bg-slate-100">
        <div
          className="h-full bg-[#008577] transition-[width] duration-75"
          style={{ width: `${(remaining / TOAST_DURATION) * 100}%` }}
        />
      </div>
    </article>
  );
}

export default function LoanNotificationToasts({ toasts, onDismiss, onNavigate }) {
  if (!toasts.length) return null;

  return (
    <aside
      aria-label="New loan notifications"
      className="pointer-events-none fixed bottom-4 right-4 z-[99999] flex w-[calc(100vw-2rem)] max-w-sm flex-col gap-3 sm:bottom-6 sm:right-6"
    >
      {toasts.map((toast) => (
        <LoanNotificationToast
          key={toast.id}
          toast={toast}
          onDismiss={onDismiss}
          onNavigate={onNavigate}
        />
      ))}
    </aside>
  );
}
