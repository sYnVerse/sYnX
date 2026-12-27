import { Dimensions, Platform } from 'react-native';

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
  addDimensionsListener?: (
    type: 'change',
    handler: () => void,
  ) => { remove: () => void } | (() => void);
}

type OrientationState = 'locked' | 'unlocked';

async function applyOrientation(
  deps: ScreenOrientationDeps | undefined,
  lastState: OrientationState | null,
  isDisposed?: () => boolean,
): Promise<OrientationState | null> {
  const os = deps?.platformOS ?? Platform.OS;
  if (os === 'web') {
    return lastState;
  }

  try {
    let getDeviceTypeAsync = deps?.getDeviceTypeAsync;
    let DeviceType = deps?.DeviceType;
    if (!getDeviceTypeAsync || !DeviceType) {
      const Device = await import('expo-device');
      getDeviceTypeAsync = getDeviceTypeAsync ?? Device.getDeviceTypeAsync;
      DeviceType = DeviceType ?? Device.DeviceType;
    }

    let lockAsync = deps?.lockAsync;
    let unlockAsync = deps?.unlockAsync;
    let OrientationLock = deps?.OrientationLock;
    if (!lockAsync || !unlockAsync || !OrientationLock) {
      const ScreenOrientation = await import('expo-screen-orientation');
      lockAsync = lockAsync ?? ScreenOrientation.lockAsync;
      unlockAsync = unlockAsync ?? ScreenOrientation.unlockAsync;
      OrientationLock = OrientationLock ?? ScreenOrientation.OrientationLock;
    }

    const deviceType = await getDeviceTypeAsync();
    if (isDisposed?.()) {
      return lastState;
    }

    if (deviceType === DeviceType.PHONE) {
      if (lastState !== 'locked') {
        await lockAsync(OrientationLock.PORTRAIT_UP);
      }
      return 'locked';
    }

    if (
      deviceType === DeviceType.TABLET ||
      deviceType === DeviceType.DESKTOP ||
      deviceType === DeviceType.TV
    ) {
      if (lastState !== 'unlocked') {
        await unlockAsync();
      }
      return 'unlocked';
    }
  } catch {
    // Gracefully no-op if native modules are missing or reject on an older binary.
  }

  return lastState;
}

/**
 * Configures screen orientation at runtime: phones are locked to portrait-up,
 * while tablets, desktops, and TVs are unlocked so they can rotate freely.
 * No-ops on web or when native modules are unavailable on an older binary.
 */
export async function configureAppOrientation(deps?: ScreenOrientationDeps): Promise<void> {
  await applyOrientation(deps, null);
}

/**
 * Runs orientation configuration on startup and re-evaluates whenever window dimensions
 * change (e.g., unfolding or folding a book-style Android foldable). Deduplicates
 * consecutive identical states so minor resize events do not spam native calls.
 */
export function subscribeAppOrientation(deps?: ScreenOrientationDeps): () => void {
  const os = deps?.platformOS ?? Platform.OS;
  if (os === 'web') {
    return () => {};
  }

  let disposed = false;
  let lastState: OrientationState | null = null;
  let pending: Promise<void> = Promise.resolve();

  const evaluate = () => {
    pending = pending.then(async () => {
      if (disposed) return;
      lastState = await applyOrientation(deps, lastState, () => disposed);
    });
  };

  evaluate();

  let subscription: { remove: () => void } | (() => void) | undefined;
  try {
    const addListener =
      deps?.addDimensionsListener ??
      ((type: 'change', handler: () => void) => Dimensions.addEventListener(type, handler));
    subscription = addListener('change', evaluate);
  } catch {
    // Gracefully no-op if Dimensions listener is unavailable.
  }

  return () => {
    disposed = true;
    if (typeof subscription === 'function') {
      subscription();
    } else {
      subscription?.remove?.();
    }
  };
}
