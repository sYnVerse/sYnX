import { vi } from "vitest";

/**
 * Shared typed mock factories for mobile unit tests.
 *
 * Imports only from `vitest` so both the root `tsconfig.json` and
 * `test/tsconfig.mobile.json` compile cleanly without extra excludes.
 */

export function createCalendarServiceMock() {
  return {
    reconcileTasksWithNativeCalendar: vi.fn(async () => 0),
    syncTaskToNativeCalendar: vi.fn(async () => {}),
    removeTaskFromNativeCalendar: vi.fn(async () => {}),
  };
}

export function createExpoClipboardMock() {
  return {
    setStringAsync: vi.fn(async () => true),
    getStringAsync: vi.fn(async () => ""),
  };
}

export function createExpoDeviceMock() {
  return {
    manufacturer: "Google",
    modelName: "Pixel 8",
    osName: "Android",
    osVersion: "14",
  };
}
