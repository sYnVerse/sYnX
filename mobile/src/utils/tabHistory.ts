import type { TabType } from "../components/FloatingTabBar";

export const DEFAULT_MAX_TAB_HISTORY = 20;

export function pushTabHistory(
  history: readonly TabType[],
  fromTab: TabType,
  toTab: TabType,
  maxEntries = DEFAULT_MAX_TAB_HISTORY
): TabType[] {
  if (fromTab === toTab || maxEntries <= 0) {
    return [...history];
  }
  const next = history[history.length - 1] === fromTab ? [...history] : [...history, fromTab];
  if (next.length > maxEntries) {
    return next.slice(next.length - maxEntries);
  }
  return next;
}

export function popTabHistory(history: readonly TabType[]): {
  previousTab: TabType | null;
  nextHistory: TabType[];
} {
  if (history.length === 0) {
    return { previousTab: null, nextHistory: [] };
  }
  const nextHistory = history.slice(0, -1);
  const previousTab = history[history.length - 1] ?? null;
  return { previousTab, nextHistory };
}

export function resolveTabSwitch(
  state: { activeTab: TabType; tabHistory: readonly TabType[] },
  targetTab: TabType,
  options?: { recordHistory?: boolean; maxEntries?: number }
): { nextTab: TabType; nextHistory: TabType[] } {
  const shouldRecordHistory = options?.recordHistory !== false;
  const nextHistory =
    shouldRecordHistory && state.activeTab !== targetTab
      ? pushTabHistory(state.tabHistory, state.activeTab, targetTab, options?.maxEntries)
      : [...state.tabHistory];
  return { nextTab: targetTab, nextHistory };
}

export function resolveHardwareBack(state: {
  isAuthenticated: boolean;
  tabHistory: readonly TabType[];
}): { handled: boolean; targetTab: TabType | null; nextHistory: TabType[] } {
  if (!state.isAuthenticated || state.tabHistory.length === 0) {
    return { handled: false, targetTab: null, nextHistory: [...state.tabHistory] };
  }
  const { previousTab, nextHistory } = popTabHistory(state.tabHistory);
  return { handled: true, targetTab: previousTab, nextHistory };
}
