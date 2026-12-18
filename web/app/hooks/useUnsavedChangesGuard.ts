import {
  createContext,
  createElement,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { useBlocker } from "react-router";

/**
 * Attaches a `beforeunload` listener ONLY while `hasUnsavedChanges` is true,
 * removing it immediately when clean or unmounted so bfcache is not degraded.
 */
export function useUnsavedChangesWarning(hasUnsavedChanges: boolean): void {
  useEffect(() => {
    if (!hasUnsavedChanges || typeof window === "undefined") return;

    const handleBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };

    window.addEventListener("beforeunload", handleBeforeUnload);
    return () => {
      window.removeEventListener("beforeunload", handleBeforeUnload);
    };
  }, [hasUnsavedChanges]);
}

export interface UnsavedChangesBlockerState {
  isBlocked: boolean;
  proceed: () => void;
  reset: () => void;
}

/**
 * Wraps React Router's `useBlocker` for in-app SPA navigation while
 * `hasUnsavedChanges` is true. Safely no-ops if rendered outside a data router
 * (e.g. in standalone unit tests).
 */
export function useUnsavedChangesBlocker(
  hasUnsavedChanges: boolean
): UnsavedChangesBlockerState {
  let blocker: ReturnType<typeof useBlocker> | undefined;
  try {
    // eslint-disable-next-line react-hooks/rules-of-hooks
    blocker = useBlocker(
      ({ currentLocation, nextLocation }) =>
        hasUnsavedChanges &&
        (currentLocation.pathname !== nextLocation.pathname ||
          currentLocation.search !== nextLocation.search)
    );
  } catch {
    blocker = undefined;
  }

  const proceed = useCallback(() => {
    blocker?.proceed?.();
  }, [blocker]);

  const reset = useCallback(() => {
    blocker?.reset?.();
  }, [blocker]);

  return {
    isBlocked: blocker?.state === "blocked",
    proceed,
    reset,
  };
}

/**
 * Combined `beforeunload` + React Router `useBlocker` guard.
 */
export function useUnsavedChangesGuard(
  hasUnsavedChanges: boolean
): UnsavedChangesBlockerState {
  useUnsavedChangesWarning(hasUnsavedChanges);
  return useUnsavedChangesBlocker(hasUnsavedChanges);
}

interface UnsavedChangesRegistryContextValue {
  hasUnsavedChanges: boolean;
  setSourceDirty: (sourceId: string, dirty: boolean) => void;
}

const UnsavedChangesRegistryContext =
  createContext<UnsavedChangesRegistryContextValue | null>(null);

export function UnsavedChangesProvider({ children }: { children: ReactNode }) {
  const [dirtySources, setDirtySources] = useState<Set<string>>(() => new Set());

  const setSourceDirty = useCallback((sourceId: string, dirty: boolean) => {
    setDirtySources((prev) => {
      const has = prev.has(sourceId);
      if (dirty === has) return prev;
      const next = new Set(prev);
      if (dirty) {
        next.add(sourceId);
      } else {
        next.delete(sourceId);
      }
      return next;
    });
  }, []);

  const value = useMemo<UnsavedChangesRegistryContextValue>(
    () => ({
      hasUnsavedChanges: dirtySources.size > 0,
      setSourceDirty,
    }),
    [dirtySources, setSourceDirty]
  );

  return createElement(
    UnsavedChangesRegistryContext.Provider,
    { value },
    children
  );
}

/**
 * Registers a component's dirty state with the nearest `UnsavedChangesProvider`
 * and clears it automatically on unmount or when `isDirty` becomes false.
 * Safe no-op when rendered outside a provider.
 */
export function useRegisterUnsavedChanges(
  sourceId: string,
  isDirty: boolean
): void {
  const registry = useContext(UnsavedChangesRegistryContext);

  useEffect(() => {
    if (!registry) return;
    registry.setSourceDirty(sourceId, isDirty);
    return () => {
      registry.setSourceDirty(sourceId, false);
    };
  }, [registry, sourceId, isDirty]);
}

export function useHasUnsavedChanges(): boolean {
  const registry = useContext(UnsavedChangesRegistryContext);
  return registry?.hasUnsavedChanges ?? false;
}
