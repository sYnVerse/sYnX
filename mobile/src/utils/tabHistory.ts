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
