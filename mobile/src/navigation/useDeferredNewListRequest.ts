import { useCallback, useEffect, useRef } from 'react';

export function useDeferredNewListRequest(request: () => void, userId?: string) {
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const prevUserIdRef = useRef<string | undefined>(userId);

  const clear = useCallback(() => {
    if (timerRef.current !== null) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  const requestDeferred = useCallback(() => {
    clear();
    timerRef.current = setTimeout(() => {
      timerRef.current = null;
      request();
    }, 0);
  }, [clear, request]);

  useEffect(() => {
    if (prevUserIdRef.current !== userId) {
      prevUserIdRef.current = userId;
      clear();
    }
  }, [clear, userId]);

  useEffect(() => clear, [clear]);

  return requestDeferred;
}
