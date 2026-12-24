import { useCallback, useEffect, useRef, useState } from 'react';

export interface ToastNotifications {
  toastError: string | null;
  toastNotice: string | null;
  setToastError: (msg: string | null) => void;
  setToastNotice: (msg: string | null) => void;
  showErrorNotice: (msg: string) => void;
  showSuccessNotice: (msg: string) => void;
  clearToasts: () => void;
}

export function useToastNotifications(): ToastNotifications {
  const [toastError, setToastError] = useState<string | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const [toastNotice, setToastNotice] = useState<string | null>(null);
  const noticeTimerRef = useRef<number | null>(null);

  const showErrorNotice = useCallback((msg: string) => {
    setToastError(msg);
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
    }
    toastTimerRef.current = window.setTimeout(() => {
      setToastError(null);
      toastTimerRef.current = null;
    }, 6000);
  }, []);

  const showSuccessNotice = useCallback((msg: string) => {
    setToastNotice(msg);
    if (noticeTimerRef.current !== null) {
      window.clearTimeout(noticeTimerRef.current);
    }
    noticeTimerRef.current = window.setTimeout(() => {
      setToastNotice(null);
      noticeTimerRef.current = null;
    }, 4000);
  }, []);

  const clearToasts = useCallback(() => {
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
      toastTimerRef.current = null;
    }
    if (noticeTimerRef.current !== null) {
      window.clearTimeout(noticeTimerRef.current);
      noticeTimerRef.current = null;
    }
    setToastError(null);
    setToastNotice(null);
  }, []);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current !== null) {
        window.clearTimeout(toastTimerRef.current);
      }
      if (noticeTimerRef.current !== null) {
        window.clearTimeout(noticeTimerRef.current);
      }
    };
  }, []);

  return {
    toastError,
    toastNotice,
    setToastError,
    setToastNotice,
    showErrorNotice,
    showSuccessNotice,
    clearToasts
  };
}
