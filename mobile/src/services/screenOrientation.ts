import { Platform } from "react-native";

export interface ScreenOrientationDeps {
  platformOS?: string;
  getDeviceTypeAsync?: () => Promise<number>;
  DeviceType?: {
    UNKNOWN: number;
    PHONE: number;
    TABLET: number;
    DESKTOP: number;
    TV: number;
  };
  lockAsync?: (orientationLock: number) => Promise<void>;
  unlockAsync?: () => Promise<void>;
  OrientationLock?: {
    PORTRAIT_UP: number;
  };
}

/**
 * Configures screen orientation at runtime: phones are locked to portrait-up,
 * while tablets, desktops, and TVs are unlocked so they can rotate freely.
 * No-ops on web or when native modules are unavailable on an older binary.
 */
export async function configureAppOrientation(deps?: ScreenOrientationDeps): Promise<void> {
  const os = deps?.platformOS ?? Platform.OS;
  if (os === "web") {
    return;
  }

  try {
    let getDeviceTypeAsync = deps?.getDeviceTypeAsync;
    let DeviceType = deps?.DeviceType;
    if (!getDeviceTypeAsync || !DeviceType) {
      const Device = await import("expo-device");
      getDeviceTypeAsync = getDeviceTypeAsync ?? Device.getDeviceTypeAsync;
      DeviceType = DeviceType ?? Device.DeviceType;
    }

    let lockAsync = deps?.lockAsync;
    let unlockAsync = deps?.unlockAsync;
    let OrientationLock = deps?.OrientationLock;
    if (!lockAsync || !unlockAsync || !OrientationLock) {
      const ScreenOrientation = await import("expo-screen-orientation");
      lockAsync = lockAsync ?? ScreenOrientation.lockAsync;
      unlockAsync = unlockAsync ?? ScreenOrientation.unlockAsync;
      OrientationLock = OrientationLock ?? ScreenOrientation.OrientationLock;
    }

    const deviceType = await getDeviceTypeAsync();
    if (deviceType === DeviceType.PHONE) {
      await lockAsync(OrientationLock.PORTRAIT_UP);
    } else if (
      deviceType === DeviceType.TABLET ||
      deviceType === DeviceType.DESKTOP ||
      deviceType === DeviceType.TV
    ) {
      await unlockAsync();
    }
  } catch {
    // Gracefully no-op if native modules are missing or reject on an older binary.
  }
}
