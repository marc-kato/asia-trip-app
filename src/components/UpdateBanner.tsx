import { RefreshCw, X } from 'lucide-react';

interface UpdateBannerProps {
  updating: boolean;
  onUpdate: () => void;
  onDismiss: () => void;
  floating?: boolean;
}

export function UpdateBanner({ updating, onUpdate, onDismiss, floating = false }: UpdateBannerProps) {
  const inner = (
    <div
      role="status"
      aria-live="polite"
      className="flex items-center justify-between gap-2 rounded-xl bg-teal-700 text-white px-3 py-2 shadow-sm"
    >
      <div className="flex items-center gap-2 min-w-0">
        <RefreshCw className={`w-3.5 h-3.5 shrink-0 ${updating ? 'animate-spin' : ''}`} />
        <p className="text-xs font-medium truncate">
          {updating ? 'Updating to the latest version…' : 'New app update available'}
        </p>
      </div>

      <div className="flex items-center gap-1 shrink-0">
        <button
          type="button"
          onClick={onUpdate}
          disabled={updating}
          className="px-2.5 py-1 rounded-lg bg-white text-teal-800 text-[11px] font-semibold hover:opacity-95 disabled:opacity-70 transition"
        >
          {updating ? 'Updating…' : 'Update now'}
        </button>
        {!updating && (
          <button
            type="button"
            onClick={onDismiss}
            aria-label="Dismiss update notification"
            className="p-1 rounded-lg text-white/80 hover:text-white hover:bg-white/10 transition"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        )}
      </div>
    </div>
  );

  if (floating) {
    return (
      <div
        className="fixed inset-x-0 z-50 mx-auto w-full max-w-lg px-4"
        style={{ top: 'max(0.75rem, calc(env(safe-area-inset-top) + 0.5rem))' }}
      >
        {inner}
      </div>
    );
  }

  return inner;
}
