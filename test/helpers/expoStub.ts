/**
 * Minimal Vitest (Cloudflare Workers) stub for the `expo` runtime entry point.
 * Expo SDK 59 routes `requireNativeModule`, `CodedError`, etc. through `expo`,
 * whose native entry point pulls in `winter/runtime.ts` (`require` + `__DEV__`),
 * which cannot evaluate inside the Workers test runtime.
 * Individual test suites still mock `expo-*` packages directly.
 */
export class CodedError extends Error {
  code: string;
  constructor(code: string, message: string) {
    super(message);
    this.code = code;
  }
}

export class UnavailabilityError extends CodedError {
  constructor(moduleName: string, propertyName: string) {
    super(
      'ERR_UNAVAILABLE',
      `The method or property ${moduleName}.${propertyName} is not available.`,
    );
  }
}

export class NativeModule {
  addListener() {
    return { remove: () => {} };
  }
  removeListeners() {}
}

export class SharedObject {
  release() {}
}

export class EventEmitter {
  addListener() {
    return { remove: () => {} };
  }
  removeAllListeners() {}
  emit() {}
}

export const PermissionStatus = {
  GRANTED: 'granted',
  DENIED: 'denied',
  UNDETERMINED: 'undetermined',
} as const;

export function requireNativeModule(): Record<string, unknown> {
  return {
    addListener: () => ({ remove: () => {} }),
    removeListeners: () => {},
    initialContext: {
      isStartupProcedureRunning: false,
      isUpdateAvailable: false,
      isUpdatePending: false,
      isChecking: false,
      isDownloading: false,
      isRestarting: false,
      restartCount: 0,
      sequenceNumber: 0,
      downloadProgress: 0,
    },
  };
}

export function requireOptionalNativeModule(): Record<string, unknown> | null {
  return null;
}

export function registerWebModule(module: Record<string, unknown>): Record<string, unknown> {
  return module;
}

export function createPermissionHook() {
  return () => [null, async () => null, async () => null] as const;
}
