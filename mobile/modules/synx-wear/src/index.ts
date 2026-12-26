import { NativeModule, requireOptionalNativeModule, type EventSubscription } from "expo";
import type {
  SynxWearModuleEvents,
  WatchCompleteEvent,
  WatchRefreshEvent,
} from "./SynxWear.types";

declare class SynxWearNativeModule extends NativeModule<SynxWearModuleEvents> {
  isAvailable(): boolean;
  getConnectedNodeCount(): Promise<number>;
  pushTodayTasks(payloadJson: string): Promise<boolean>;
  clearTodayTasks(loggedOutPayloadJson?: string | null): Promise<boolean>;
  drainPendingWatchCompletions(): Promise<string[]>;
  consumeRefreshRequested(): Promise<boolean>;
}

// `null` on web, iOS, unit tests, and older native APKs built before adding synx-wear.
const SynxWear = requireOptionalNativeModule<SynxWearNativeModule>("SynxWear");

export function isWearBridgeAvailable(): boolean {
  try {
    return SynxWear?.isAvailable() ?? false;
  } catch {
    return false;
  }
}

export async function getConnectedWatchCount(): Promise<number> {
  if (!SynxWear) return 0;
  try {
    return await SynxWear.getConnectedNodeCount();
  } catch {
    return 0;
  }
}

export async function pushTodayTasksToWatch(payloadJson: string): Promise<boolean> {
  if (!SynxWear) return false;
  return await SynxWear.pushTodayTasks(payloadJson);
}

export async function clearTodayTasksOnWatch(
  loggedOutPayloadJson?: string | null
): Promise<boolean> {
  if (!SynxWear) return false;
  return await SynxWear.clearTodayTasks(loggedOutPayloadJson ?? null);
}

export async function drainPendingWatchCompletionsNative(): Promise<string[]> {
  if (!SynxWear) return [];
  try {
    return await SynxWear.drainPendingWatchCompletions();
  } catch {
    return [];
  }
}

export async function consumeWatchRefreshRequestedNative(): Promise<boolean> {
  if (!SynxWear) return false;
  try {
    return await SynxWear.consumeRefreshRequested();
  } catch {
    return false;
  }
}

export function addWatchCompleteListener(
  listener: (event: WatchCompleteEvent) => void
): EventSubscription {
  if (!SynxWear) {
    return { remove() {} };
  }
  return SynxWear.addListener("onWatchComplete", listener);
}

export function addWatchRefreshListener(
  listener: (event: WatchRefreshEvent) => void
): EventSubscription {
  if (!SynxWear) {
    return { remove() {} };
  }
  return SynxWear.addListener("onWatchRefresh", listener);
}

export type { SynxWearModuleEvents, WatchCompleteEvent, WatchRefreshEvent };
