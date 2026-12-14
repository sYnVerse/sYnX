import { describe, it, expect, vi, beforeEach } from "vitest";
import toastContextSource from "../mobile/src/context/ToastContext.tsx?raw";
import floatingTabBarSource from "../mobile/src/components/FloatingTabBar.tsx?raw";
import appConfigRaw from "../mobile/app.json?raw";
import appSource from "../mobile/App.tsx?raw";

const mockPlatform = vi.hoisted(() => ({ OS: "ios" }));

vi.mock("react-native", () => ({
  Platform: mockPlatform,
}));

import { configureAppOrientation } from "../mobile/src/services/screenOrientation";

const DeviceType = {
  UNKNOWN: 0,
  PHONE: 1,
  TABLET: 2,
  DESKTOP: 3,
  TV: 4,
};

const OrientationLock = {
  PORTRAIT_UP: 3,
};

describe("configureAppOrientation", () => {
  beforeEach(() => {
    mockPlatform.OS = "ios";
    vi.clearAllMocks();
  });

  it("locks phones to PORTRAIT_UP", async () => {
    const lockAsync = vi.fn().mockResolvedValue(undefined);
    const unlockAsync = vi.fn().mockResolvedValue(undefined);

    await configureAppOrientation({
      platformOS: "ios",
      DeviceType,
      OrientationLock,
      getDeviceTypeAsync: vi.fn().mockResolvedValue(DeviceType.PHONE),
      lockAsync,
      unlockAsync,
    });

    expect(lockAsync).toHaveBeenCalledTimes(1);
    expect(lockAsync).toHaveBeenCalledWith(OrientationLock.PORTRAIT_UP);
    expect(unlockAsync).not.toHaveBeenCalled();
  });

  it("unlocks orientation on tablets", async () => {
    const lockAsync = vi.fn().mockResolvedValue(undefined);
    const unlockAsync = vi.fn().mockResolvedValue(undefined);

    await configureAppOrientation({
      platformOS: "android",
      DeviceType,
      OrientationLock,
      getDeviceTypeAsync: vi.fn().mockResolvedValue(DeviceType.TABLET),
      lockAsync,
      unlockAsync,
    });

    expect(unlockAsync).toHaveBeenCalledTimes(1);
    expect(lockAsync).not.toHaveBeenCalled();
  });

  it("unlocks orientation on desktop and TV devices", async () => {
    const lockAsync = vi.fn().mockResolvedValue(undefined);
    const unlockAsync = vi.fn().mockResolvedValue(undefined);

    await configureAppOrientation({
      platformOS: "android",
      DeviceType,
      OrientationLock,
      getDeviceTypeAsync: vi.fn().mockResolvedValue(DeviceType.DESKTOP),
      lockAsync,
      unlockAsync,
    });

    await configureAppOrientation({
      platformOS: "android",
      DeviceType,
      OrientationLock,
      getDeviceTypeAsync: vi.fn().mockResolvedValue(DeviceType.TV),
      lockAsync,
      unlockAsync,
    });

    expect(unlockAsync).toHaveBeenCalledTimes(2);
    expect(lockAsync).not.toHaveBeenCalled();
  });

  it("no-ops on UNKNOWN device type", async () => {
    const lockAsync = vi.fn().mockResolvedValue(undefined);
    const unlockAsync = vi.fn().mockResolvedValue(undefined);

    await configureAppOrientation({
      platformOS: "ios",
      DeviceType,
      OrientationLock,
      getDeviceTypeAsync: vi.fn().mockResolvedValue(DeviceType.UNKNOWN),
      lockAsync,
      unlockAsync,
    });

    expect(lockAsync).not.toHaveBeenCalled();
    expect(unlockAsync).not.toHaveBeenCalled();
  });

  it("no-ops on web platform", async () => {
    mockPlatform.OS = "web";
    const getDeviceTypeAsync = vi.fn().mockResolvedValue(DeviceType.PHONE);
    const lockAsync = vi.fn().mockResolvedValue(undefined);
    const unlockAsync = vi.fn().mockResolvedValue(undefined);

    await configureAppOrientation({
      DeviceType,
      OrientationLock,
      getDeviceTypeAsync,
      lockAsync,
      unlockAsync,
    });

    expect(getDeviceTypeAsync).not.toHaveBeenCalled();
    expect(lockAsync).not.toHaveBeenCalled();
    expect(unlockAsync).not.toHaveBeenCalled();
  });

  it("resolves cleanly without throwing when native modules are unavailable or reject", async () => {
    await expect(
      configureAppOrientation({
        platformOS: "ios",
        DeviceType,
        OrientationLock,
        getDeviceTypeAsync: vi.fn().mockRejectedValue(new Error("Native module missing")),
        lockAsync: vi.fn(),
        unlockAsync: vi.fn(),
      })
    ).resolves.toBeUndefined();

    await expect(
      configureAppOrientation({
        platformOS: "android",
        DeviceType,
        OrientationLock,
        getDeviceTypeAsync: vi.fn().mockResolvedValue(DeviceType.PHONE),
        lockAsync: vi.fn().mockRejectedValue(new Error("Orientation lock failed")),
        unlockAsync: vi.fn(),
      })
    ).resolves.toBeUndefined();

    // Also verify default import path without injected deps does not throw in test env
    await expect(configureAppOrientation()).resolves.toBeUndefined();
  });
});

describe("ToastContext and tablet layout regressions", () => {
  it("wraps toast in a full-width centered outer container with horizontal safe-area insets", () => {
    expect(toastContextSource).toContain("styles.toastContainer");
    expect(toastContextSource).toContain("paddingLeft: Math.max(insets.left, spacing.md)");
    expect(toastContextSource).toContain("paddingRight: Math.max(insets.right, spacing.md)");
    expect(toastContextSource).toContain("bottom: Math.max(insets.bottom, 12) + 72");

    const toastContainerMatch = toastContextSource.match(/toastContainer:\s*\{([\s\S]*?)\}/);
    expect(toastContainerMatch).not.toBeNull();
    const toastContainerBlock = toastContainerMatch![1];
    expect(toastContainerBlock).toContain('position: "absolute"');
    expect(toastContainerBlock).toContain("left: 0");
    expect(toastContainerBlock).toContain("right: 0");
    expect(toastContainerBlock).toContain('alignItems: "center"');
    expect(toastContainerBlock).toContain("zIndex: 999");
  });

  it("styles inner toast with width 100% and maxWidth 520 without absolute/left/right", () => {
    const toastStyleMatch = toastContextSource.match(/\btoast:\s*\{([\s\S]*?)\}/);
    expect(toastStyleMatch).not.toBeNull();
    const toastBlock = toastStyleMatch![1];
    expect(toastBlock).toContain('width: "100%"');
    expect(toastBlock).toContain("maxWidth: 520");
    expect(toastBlock).not.toContain("position:");
    expect(toastBlock).not.toContain("left:");
    expect(toastBlock).not.toContain("right:");
    expect(toastBlock).not.toContain("alignSelf:");
    expect(toastBlock).not.toContain("zIndex:");
  });

  it("respects landscape horizontal safe-area insets in FloatingTabBar", () => {
    expect(floatingTabBarSource).toContain("paddingLeft: Math.max(insets.left, 16)");
    expect(floatingTabBarSource).toContain("paddingRight: Math.max(insets.right, 16)");
  });

  it("sets expo orientation to default in app.json and configures orientation on App startup", () => {
    const appConfig = JSON.parse(appConfigRaw);
    expect(appConfig.expo.orientation).toBe("default");
    expect(appSource).toContain("configureAppOrientation().catch(() => {})");
  });
});
