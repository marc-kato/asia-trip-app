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

  const applyUpdate = useCallback(async () => {
    if (updating) return;
    setUpdating(true);

    // Safety fallback for iOS standalone PWAs if controllerchange does not fire promptly
    const fallbackTimer = window.setTimeout(() => {
      window.location.reload();
    }, 4000);

    try {
      await updateServiceWorker(true);
      window.clearTimeout(fallbackTimer);
    } catch {
      window.clearTimeout(fallbackTimer);
      window.location.reload();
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
