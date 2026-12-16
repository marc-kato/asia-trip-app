import { useEffect, type ReactNode } from 'react';

interface ModalShellProps {
  onClose: () => void;
  ariaLabel: string;
  maxWidthClass?: string;
  maxHeightClass?: string;
  children: ReactNode;
}

/**
 * Accessible mobile-first bottom sheet / centered modal shell:
 * - Closes on Escape key or backdrop click
 * - Uses dark-mode-safe backdrop (bg-black/50)
 * - Adds bottom safe-area inset padding on iOS standalone PWAs
 */
export function ModalShell({
  onClose,
  ariaLabel,
  maxWidthClass = 'sm:max-w-md',
  maxHeightClass = 'max-h-[90vh]',
  children
}: ModalShellProps) {
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={ariaLabel}
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          onClose();
        }
      }}
      className="fixed inset-0 z-50 bg-black/50 flex items-end sm:items-center justify-center p-0 sm:p-4"
    >
      <div
        className={`bg-white w-full ${maxWidthClass} rounded-t-3xl sm:rounded-3xl ${maxHeightClass} flex flex-col overflow-hidden shadow-xl border border-slate-200/70`}
        style={{ paddingBottom: 'env(safe-area-inset-bottom)' }}
      >
        {children}
      </div>
    </div>
  );
}
