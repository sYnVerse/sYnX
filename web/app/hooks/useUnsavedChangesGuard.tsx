import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import {
  UNSAFE_DataRouterContext,
  UNSAFE_DataRouterStateContext,
  type Blocker,
  type BlockerFunction,
} from 'react-router';

/**
 * Attaches a `beforeunload` listener ONLY while `hasUnsavedChanges` is true,
 * removing it immediately when clean or unmounted so bfcache is not degraded.
 */
export function useUnsavedChangesWarning(hasUnsavedChanges: boolean): void {
  useEffect(() => {
    if (!hasUnsavedChanges || typeof window === 'undefined') return undefined;

    const handleBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };

    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => {
      window.removeEventListener('beforeunload', handleBeforeUnload);
    };
  }, [hasUnsavedChanges]);
}

export interface UnsavedChangesBlockerState {
  isBlocked: boolean;
  proceed: () => void;
  reset: () => void;
}

let nextBlockerId = 0;

function stripBasename(pathname: string, basename: string): string {
  if (basename === '/') return pathname;
  if (!pathname.toLowerCase().startsWith(basename.toLowerCase())) return pathname;
  const startIndex = basename.endsWith('/') ? basename.length - 1 : basename.length;
  const nextChar = pathname.charAt(startIndex);
  if (nextChar && nextChar !== '/') return pathname;
  return pathname.slice(startIndex) || '/';
}

/**
 * Wraps React Router's data-router blocker for in-app SPA navigation while
 * `hasUnsavedChanges` is true. Safely no-ops if rendered outside a data router
 * (e.g. in standalone unit tests) without calling hooks conditionally or in try/catch.
 */
export function useUnsavedChangesBlocker(
  hasUnsavedChanges: boolean | (() => boolean),
): UnsavedChangesBlockerState {
  const dataRouterContext = useContext(UNSAFE_DataRouterContext);
  const dataRouterState = useContext(UNSAFE_DataRouterStateContext);
  const router = dataRouterContext?.router ?? null;
  const basename = dataRouterContext?.basename ?? '/';
  const [blockerKey] = useState(() => `synx-blocker-${++nextBlockerId}`);

  const shouldBlock = useCallback<BlockerFunction>(
    ({ currentLocation, nextLocation }) => {
      const dirty =
        typeof hasUnsavedChanges === 'function' ? hasUnsavedChanges() : hasUnsavedChanges;
      const currentPath =
        basename === '/'
          ? currentLocation.pathname
          : stripBasename(currentLocation.pathname, basename);
      const nextPath =
        basename === '/' ? nextLocation.pathname : stripBasename(nextLocation.pathname, basename);
      return dirty && (currentPath !== nextPath || currentLocation.search !== nextLocation.search);
    },
    [basename, hasUnsavedChanges],
  );

  useEffect(() => {
    if (!router) return undefined;
    router.getBlocker(blockerKey, shouldBlock);
    return () => {
      router.deleteBlocker(blockerKey);
    };
  }, [router, blockerKey, shouldBlock]);

  const blocker: Blocker | undefined = dataRouterState?.blockers.has(blockerKey)
    ? dataRouterState.blockers.get(blockerKey)
    : undefined;

  const proceed = useCallback(() => {
    blocker?.proceed?.();
  }, [blocker]);

  const reset = useCallback(() => {
    blocker?.reset?.();
  }, [blocker]);

  return {
    isBlocked: blocker?.state === 'blocked',
    proceed,
    reset,
  };
}

/**
 * Combined `beforeunload` + React Router `useBlocker` guard.
 */
export function useUnsavedChangesGuard(hasUnsavedChanges: boolean): UnsavedChangesBlockerState {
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

const UnsavedChangesStateContext = createContext<UnsavedChangesStateContextValue | null>(null);
const UnsavedChangesActionsContext = createContext<UnsavedChangesActionsContextValue | null>(null);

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

  const isCurrentlyDirty = useCallback(() => dirtySourcesRef.current.size > 0, []);

  const hasUnsavedChanges = dirtySources.size > 0;
  const stateValue = useMemo<UnsavedChangesStateContextValue>(
    () => ({ hasUnsavedChanges }),
    [hasUnsavedChanges],
  );
  const actionsValue = useMemo<UnsavedChangesActionsContextValue>(
    () => ({ isCurrentlyDirty, setSourceDirty }),
    [isCurrentlyDirty, setSourceDirty],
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
export function useRegisterUnsavedChanges(sourceId: string, isDirty: boolean): () => void {
  const actions = useContext(UnsavedChangesActionsContext);

  useEffect(() => {
    if (!actions) return undefined;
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
  return useCallback(() => actions?.isCurrentlyDirty() ?? false, [actions]);
}
