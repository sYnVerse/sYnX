import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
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
  hasUnsavedChanges: boolean | (() => boolean)
): UnsavedChangesBlockerState {
  let blocker: ReturnType<typeof useBlocker> | undefined;
  try {
    // eslint-disable-next-line react-hooks/rules-of-hooks
    blocker = useBlocker(({ currentLocation, nextLocation }) => {
      const dirty =
        typeof hasUnsavedChanges === "function"
          ? hasUnsavedChanges()
          : hasUnsavedChanges;
      return (
        dirty &&
        (currentLocation.pathname !== nextLocation.pathname ||
          currentLocation.search !== nextLocation.search)
      );
    });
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

interface UnsavedChangesStateContextValue {
  hasUnsavedChanges: boolean;
}

interface UnsavedChangesActionsContextValue {
  isCurrentlyDirty: () => boolean;
  setSourceDirty: (sourceId: string, dirty: boolean) => void;
}

const UnsavedChangesStateContext =
  createContext<UnsavedChangesStateContextValue | null>(null);
const UnsavedChangesActionsContext =
  createContext<UnsavedChangesActionsContextValue | null>(null);

export function UnsavedChangesProvider({ children }: { children: ReactNode }) {
  const [dirtySources, setDirtySources] = useState<Set<string>>(() => new Set());
  const dirtySourcesRef = useRef<Set<string>>(new Set());

  const setSourceDirty = useCallback((sourceId: string, dirty: boolean) => {
    if (dirty) {
      dirtySourcesRef.current.add(sourceId);
    } else {
      dirtySourcesRef.current.delete(sourceId);
    }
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

  const isCurrentlyDirty = useCallback(
    () => dirtySourcesRef.current.size > 0,
    []
  );

  const hasUnsavedChanges = dirtySources.size > 0;
  const stateValue = useMemo<UnsavedChangesStateContextValue>(
    () => ({ hasUnsavedChanges }),
    [hasUnsavedChanges]
  );
  const actionsValue = useMemo<UnsavedChangesActionsContextValue>(
    () => ({ isCurrentlyDirty, setSourceDirty }),
    [isCurrentlyDirty, setSourceDirty]
  );

  return (
    <UnsavedChangesStateContext.Provider value={stateValue}>
      <UnsavedChangesActionsContext.Provider value={actionsValue}>
        {children}
      </UnsavedChangesActionsContext.Provider>
    </UnsavedChangesStateContext.Provider>
  );
}

/**
 * Registers a component's dirty state with the nearest `UnsavedChangesProvider`
 * and clears it automatically on unmount or when `isDirty` becomes false.
 * Returns a synchronous clear helper for callers that navigate in the same tick
 * as submitting/closing. Safe no-op when rendered outside a provider.
 */
export function useRegisterUnsavedChanges(
  sourceId: string,
  isDirty: boolean
): () => void {
  const actions = useContext(UnsavedChangesActionsContext);

  useEffect(() => {
    if (!actions) return;
    actions.setSourceDirty(sourceId, isDirty);
    return () => {
      actions.setSourceDirty(sourceId, false);
    };
  }, [actions, sourceId, isDirty]);

  return useCallback(() => {
    actions?.setSourceDirty(sourceId, false);
  }, [actions, sourceId]);
}

export function useHasUnsavedChanges(): boolean {
  const state = useContext(UnsavedChangesStateContext);
  return state?.hasUnsavedChanges ?? false;
}

export function useIsCurrentlyDirty(): () => boolean {
  const actions = useContext(UnsavedChangesActionsContext);
  return useCallback(
    () => actions?.isCurrentlyDirty() ?? false,
    [actions]
  );
}
