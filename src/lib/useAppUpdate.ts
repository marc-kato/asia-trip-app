import { useCallback, useEffect, useRef, useState } from 'react';
import { useRegisterSW } from 'virtual:pwa-register/react';

const AUTO_CHECK_INTERVAL_MS = 30 * 60 * 1000; // 30 minutes
const AUTO_CHECK_THROTTLE_MS = 30 * 1000; // 30 seconds between automatic foreground checks

export interface AppUpdateState {
  updateAvailable: boolean;
  updating: boolean;
  applyUpdate: () => Promise<void>;
  dismissUpdate: () => void;
  checkForUpdate: (options?: { force?: boolean }) => Promise<void>;
}

/**
 * Registers the PWA service worker in prompt mode and checks for newly deployed
 * versions whenever the user returns to the app, reconnects, or taps manual sync.
 */
export function useAppUpdate(): AppUpdateState {
  const registrationRef = useRef<ServiceWorkerRegistration | null>(null);
  const lastCheckRef = useRef<number>(0);
  const reloadingRef = useRef<boolean>(false);
  const fallbackTimerRef = useRef<number | null>(null);
  const controllerChangeHandlerRef = useRef<(() => void) | null>(null);
  const [dismissed, setDismissed] = useState(false);
  const [updating, setUpdating] = useState(false);

  const {
    needRefresh: [needRefresh, setNeedRefresh],
    updateServiceWorker
  } = useRegisterSW({
    onRegisteredSW(_swUrl, registration) {
      if (registration) {
        registrationRef.current = registration;
      }
    },
    onNeedRefresh() {
      // Always reveal banner when a new waiting worker arrives
      setDismissed(false);
    },
    onRegisterError(error) {
      console.warn('Service worker registration failed:', error);
    }
  });

  const checkForUpdate = useCallback(
    async ({ force = false }: { force?: boolean } = {}) => {
      if (force) {
        setDismissed(false);
      }

      if (!navigator.onLine || !('serviceWorker' in navigator)) return;

      const now = Date.now();
      if (!force && now - lastCheckRef.current < AUTO_CHECK_THROTTLE_MS) {
        return;
      }

      try {
        const reg =
          registrationRef.current ?? (await navigator.serviceWorker.getRegistration()) ?? null;
        if (!reg) return;
        registrationRef.current = reg;

        if (reg.waiting) {
          setNeedRefresh(true);
          return;
        }
        if (reg.installing) return;

        lastCheckRef.current = now;
        await reg.update();

        if (reg.waiting) {
          setNeedRefresh(true);
        }
      } catch {
        // Ignore transient offline / network errors during background update checks
      }
    },
    [setNeedRefresh]
  );

  // Check for app updates when returning to the PWA, regaining connectivity, or periodically
  useEffect(() => {
    const onForeground = () => {
      if (document.visibilityState === 'hidden') return;
      void checkForUpdate();
    };
    const onOnline = () => {
      void checkForUpdate();
    };

    document.addEventListener('visibilitychange', onForeground);
    window.addEventListener('focus', onForeground);
    window.addEventListener('online', onOnline);
    const intervalId = window.setInterval(() => {
      if (document.visibilityState !== 'hidden') {
        void checkForUpdate();
      }
    }, AUTO_CHECK_INTERVAL_MS);

    return () => {
      document.removeEventListener('visibilitychange', onForeground);
      window.removeEventListener('focus', onForeground);
      window.removeEventListener('online', onOnline);
      window.clearInterval(intervalId);
    };
  }, [checkForUpdate]);

  // Clean up any pending reload listener/timer on unmount
  useEffect(() => {
    return () => {
      if (fallbackTimerRef.current !== null) {
        window.clearTimeout(fallbackTimerRef.current);
        fallbackTimerRef.current = null;
      }
      if (controllerChangeHandlerRef.current && 'serviceWorker' in navigator) {
        navigator.serviceWorker.removeEventListener(
          'controllerchange',
          controllerChangeHandlerRef.current
        );
        controllerChangeHandlerRef.current = null;
      }
    };
  }, []);

  const applyUpdate = useCallback(async () => {
    if (updating || reloadingRef.current) return;
    setUpdating(true);

    const clearPendingReloadHooks = () => {
      if (fallbackTimerRef.current !== null) {
        window.clearTimeout(fallbackTimerRef.current);
        fallbackTimerRef.current = null;
      }
      if (controllerChangeHandlerRef.current && 'serviceWorker' in navigator) {
        navigator.serviceWorker.removeEventListener(
          'controllerchange',
          controllerChangeHandlerRef.current
        );
        controllerChangeHandlerRef.current = null;
      }
    };

    const reloadOnce = () => {
      if (reloadingRef.current) return;
      reloadingRef.current = true;
      clearPendingReloadHooks();
      window.location.reload();
    };

    clearPendingReloadHooks();

    // Reload as soon as the newly activated service worker takes control
    if ('serviceWorker' in navigator) {
      controllerChangeHandlerRef.current = reloadOnce;
      navigator.serviceWorker.addEventListener('controllerchange', reloadOnce);
    }

    // Keep fallback timer running until reloadOnce fires (updateServiceWorker resolves
    // immediately after posting SKIP_WAITING and does NOT wait for controllerchange).
    fallbackTimerRef.current = window.setTimeout(reloadOnce, 3000);

    try {
      if ('serviceWorker' in navigator) {
        const reg =
          registrationRef.current ?? (await navigator.serviceWorker.getRegistration()) ?? null;
        if (reg) {
          registrationRef.current = reg;
          if (reg.waiting) {
            reg.waiting.postMessage({ type: 'SKIP_WAITING' });
          }
        }
      }
      await updateServiceWorker(true);
    } catch {
      reloadOnce();
    }
  }, [updating, updateServiceWorker]);

  const dismissUpdate = useCallback(() => {
    setDismissed(true);
  }, []);

  return {
    updateAvailable: needRefresh && !dismissed,
    updating,
    applyUpdate,
    dismissUpdate,
    checkForUpdate
  };
}
