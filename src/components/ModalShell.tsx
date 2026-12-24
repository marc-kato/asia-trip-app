import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';

interface ModalShellProps {
  onClose: () => void;
  ariaLabel: string;
  maxWidthClass?: string;
  maxHeightClass?: string;
  /** Optional preferred height class for flex-column sheets (e.g. chat modals). */
  heightClass?: string;
  children: ReactNode;
}

interface VisualViewportState {
  top: number;
  left: number;
  width: number;
  height: number;
  scale: number;
  keyboardOpen: boolean;
}

const FOCUSABLE_SELECTOR = [
  'a[href]',
  'button:not([disabled])',
  'input:not([disabled]):not([type="hidden"])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"])'
].join(', ');

const modalStack: symbol[] = [];
let openModalCount = 0;
let previousBodyOverflow = '';
let previousHtmlOverflow = '';

function getFocusableElements(container: HTMLElement): HTMLElement[] {
  return Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter(
    (el) => !el.hasAttribute('aria-hidden') && el.offsetParent !== null
  );
}

function readVisualViewport(): VisualViewportState | null {
  if (typeof window === 'undefined') return null;
  const vv = window.visualViewport;
  if (!vv) {
    return {
      top: 0,
      left: 0,
      width: window.innerWidth,
      height: window.innerHeight,
      scale: 1,
      keyboardOpen: false
    };
  }
  const heightDelta = window.innerHeight - vv.height;
  const keyboardOpen = vv.scale <= 1.05 && heightDelta > 120;
  return {
    top: Math.max(0, Math.round(vv.offsetTop)),
    left: Math.max(0, Math.round(vv.offsetLeft)),
    width: Math.round(vv.width),
    height: Math.round(vv.height),
    scale: vv.scale,
    keyboardOpen
  };
}

/**
 * Accessible mobile-first bottom sheet / centered modal shell:
 * - LIFO modal stack so pressing Escape closes only the topmost modal
 * - Traps Tab / Shift+Tab keyboard focus inside the topmost dialog and restores focus on close
 * - Uses dark-mode-safe backdrop (bg-black/50)
 * - Tracks window.visualViewport so content and bottom submit controls stay
 *   on-screen when the window resizes or a mobile virtual keyboard opens
 * - Adds bottom safe-area inset padding on iOS standalone PWAs when keyboard is closed
 */
export function ModalShell({
  onClose,
  ariaLabel,
  maxWidthClass = 'sm:max-w-md',
  maxHeightClass = 'max-h-[90%]',
  heightClass,
  children
}: ModalShellProps) {
  const [viewport, setViewport] = useState<VisualViewportState | null>(() => readVisualViewport());
  const panelRef = useRef<HTMLDivElement | null>(null);
  const modalIdRef = useRef<symbol | null>(null);
  if (modalIdRef.current === null) {
    modalIdRef.current = Symbol('modal');
  }
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  // Register in LIFO modal stack, manage initial focus & restoration, and handle Escape + Tab focus trap
  useEffect(() => {
    const id = modalIdRef.current!;
    const previouslyFocused =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    modalStack.push(id);

    // Move initial focus inside dialog unless an autoFocus child already received focus
    const panel = panelRef.current;
    if (panel && !panel.contains(document.activeElement)) {
      panel.focus({ preventScroll: true });
    }

    const onKeyDown = (e: KeyboardEvent) => {
      // Only the topmost open modal reacts to Escape or Tab trapping
      if (modalStack[modalStack.length - 1] !== id) return;

      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onCloseRef.current();
        return;
      }

      if (e.key === 'Tab' && panelRef.current) {
        const focusables = getFocusableElements(panelRef.current);
        if (focusables.length === 0) {
          e.preventDefault();
          panelRef.current.focus({ preventScroll: true });
          return;
        }
        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        const active = document.activeElement as HTMLElement | null;

        if (e.shiftKey) {
          if (!active || active === first || !panelRef.current.contains(active)) {
            e.preventDefault();
            last.focus();
          }
        } else if (!active || active === last || !panelRef.current.contains(active)) {
          e.preventDefault();
          first.focus();
        }
      }
    };

    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      const idx = modalStack.lastIndexOf(id);
      if (idx !== -1) {
        modalStack.splice(idx, 1);
      }
      if (previouslyFocused && previouslyFocused.isConnected) {
        previouslyFocused.focus({ preventScroll: true });
      }
    };
  }, []);

  // Prevent background page scrolling while any modal is open
  useEffect(() => {
    if (openModalCount === 0) {
      previousBodyOverflow = document.body.style.overflow;
      previousHtmlOverflow = document.documentElement.style.overflow;
      document.body.style.overflow = 'hidden';
      document.documentElement.style.overflow = 'hidden';
    }
    openModalCount += 1;
    return () => {
      openModalCount = Math.max(0, openModalCount - 1);
      if (openModalCount === 0) {
        document.body.style.overflow = previousBodyOverflow;
        document.documentElement.style.overflow = previousHtmlOverflow;
      }
    };
  }, []);

  // Track visual viewport size & offset so mobile keyboards, zoom, and window
  // resizes never push the modal header or bottom input/submit controls off-screen.
  useEffect(() => {
    let rafId: number | null = null;
    const syncViewport = () => {
      if (rafId !== null) return;
      rafId = window.requestAnimationFrame(() => {
        rafId = null;
        const next = readVisualViewport();
        setViewport((prev) => {
          if (
            prev &&
            next &&
            prev.top === next.top &&
            prev.left === next.left &&
            prev.width === next.width &&
            prev.height === next.height &&
            prev.scale === next.scale &&
            prev.keyboardOpen === next.keyboardOpen
          ) {
            return prev;
          }
          return next;
        });
      });
    };

    syncViewport();
    const vv = window.visualViewport;
    vv?.addEventListener('resize', syncViewport);
    vv?.addEventListener('scroll', syncViewport);
    window.addEventListener('resize', syncViewport);
    window.addEventListener('orientationchange', syncViewport);

    return () => {
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId);
      }
      vv?.removeEventListener('resize', syncViewport);
      vv?.removeEventListener('scroll', syncViewport);
      window.removeEventListener('resize', syncViewport);
      window.removeEventListener('orientationchange', syncViewport);
    };
  }, []);

  const keyboardOpen = viewport?.keyboardOpen ?? false;
  const isCompact = keyboardOpen || (viewport !== null && viewport.height < 520);
  const isZoomed = Boolean(viewport && viewport.scale > 1.01);

  const containerStyle: CSSProperties = viewport
    ? {
        top: `${viewport.top}px`,
        height: `${viewport.height}px`,
        ...(isZoomed
          ? { left: `${viewport.left}px`, width: `${viewport.width}px` }
          : { left: 0, right: 0 })
      }
    : {
        top: 0,
        left: 0,
        right: 0,
        height: '100dvh'
      };

  const resolvedMaxHeightClass = isCompact ? 'max-h-full' : maxHeightClass;
  const resolvedHeightClass = heightClass ? (isCompact ? 'h-full' : heightClass) : '';

  return (
    <div
      className="fixed inset-0 z-50 bg-black/50"
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          onClose();
        }
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={ariaLabel}
        onClick={(e) => {
          if (e.target === e.currentTarget) {
            onClose();
          }
        }}
        className={`fixed flex items-end sm:items-center justify-center ${
          isCompact ? 'pt-1 px-0 pb-0 sm:p-2' : 'pt-2 px-0 pb-0 sm:p-4'
        }`}
        style={containerStyle}
      >
        <div
          ref={panelRef}
          tabIndex={-1}
          className={`bg-white w-full ${maxWidthClass} rounded-t-3xl sm:rounded-3xl ${resolvedHeightClass} ${resolvedMaxHeightClass} flex flex-col overflow-hidden shadow-xl border border-slate-200/70 outline-none`}
          style={{
            paddingBottom: keyboardOpen ? '0px' : 'env(safe-area-inset-bottom)'
          }}
        >
          {children}
        </div>
      </div>
    </div>
  );
}
