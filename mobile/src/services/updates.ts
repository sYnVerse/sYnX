import { useEffect } from 'react';
import { AppState, Platform } from 'react-native';
import * as Updates from 'expo-updates';
import { UpdatesLogEntryCode, UpdatesLogEntryLevel } from 'expo-updates';
import * as Application from 'expo-application';
import Constants from 'expo-constants';
import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  API_ENDPOINTS,
  DEFAULT_NATIVE_UPDATE_CONFIG,
  checkNativeUpdateRequired,
  isAllowedIosUpdateUrl,
  isNativeUpdateDismissed,
  resolveNativeUpdateOpenAction,
  NATIVE_UPDATE_DISMISSED_AT_KEY,
  type NativeUpdateOpenAction,
  type NativeUpdateReason,
} from '../shared';
import { callMobileApi } from '../api/callMobileApi';
import { onNativeUpdateRequired } from '../api/client';
import { MOBILE_APP_VERSION } from '../shared/mobile-version';

export const UPDATE_CHECK_COOLDOWN_MS = 15 * 60 * 1000; // 15 minutes
export const SKIPPED_OTA_UPDATE_ID_KEY = 'synx_skipped_ota_update_id';

export interface NativeUpdateState {
  isUpdateRequired: boolean;
  isBlocking: boolean;
  reason: NativeUpdateReason | null;
  message: string | null;
  downloadUrl: string;
  latestVersion: string | null;
  latestBuildVersion: number | null;
  latestRuntimeVersion: string | null;
  playStoreUrl: string | null;
  appStoreId: string | null;
  iosDownloadUrl: string | null;
  androidPackageId: string | null;
  isDismissed: boolean;
  /** True when the last authoritative result came from the network. */
  fromServer: boolean;
}

export interface UpdateState {
  isEnabled: boolean;
  isChecking: boolean;
  isDownloading: boolean;
  isUpdateAvailable: boolean;
  isUpdatePending: boolean; // Downloaded update or rollback directive waiting for restart
  isRollBackToEmbedded: boolean; // Server-directed rollback to embedded bundle is ready/applied
  isEmergencyLaunch: boolean;
  isEmbeddedLaunch: boolean;
  lastCheckedAt: number | null;
  updateError: string | null;
  runtimeVersion: string | null;
  updateId: string | null;
  pendingUpdateId: string | null;
  skippedOtaUpdateId: string | null;
  skippedOtaUpdateLoaded: boolean;
  channel: string | null;
  nativeAppVersion: string | null;
  nativeBuildVersion: string | null;
  nativeUpdate: NativeUpdateState;
}

export interface CheckForUpdateResult {
  hasUpdate: boolean;
  isRollBack?: boolean;
  isNativeUpdateRequired?: boolean;
  isNativeUpdateBlocking?: boolean;
  nativeLatestVersion?: string;
  nativeUpdateUrl?: string;
  nativeUpdateMessage?: string;
  error?: string;
}

type NativeUpdateContextLike = {
  isUpdatePending?: boolean;
  isUpdateAvailable?: boolean;
  isChecking?: boolean;
  isDownloading?: boolean;
  rollback?: unknown;
  downloadedManifest?: { id?: string | null } | null;
  downloadedUpdate?: { manifest?: { id?: string | null } | null; updateId?: string | null } | null;
};

type NativeUpdatesStateLike = {
  isUpdatePending?: boolean;
  isUpdateAvailable?: boolean;
  isChecking?: boolean;
  isDownloading?: boolean;
  downloadedUpdate?: {
    type?: string;
    manifest?: { id?: string | null } | null;
    updateId?: string | null;
  } | null;
  availableUpdate?: { type?: string } | null;
};

type UpdatesCompatModule = {
  latestContext?: NativeUpdateContextLike;
  addUpdatesStateChangeListener?: (
    listener: (event: { context?: NativeUpdateContextLike } | null | undefined) => void,
  ) => { remove: () => void };
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object';
}

function getUpdatesCompat(): UpdatesCompatModule {
  const mod: unknown = Updates;
  if (!isRecord(mod)) return {};
  const result: UpdatesCompatModule = {};
  if (isRecord(mod.latestContext)) {
    result.latestContext = mod.latestContext;
  }
  if (typeof mod.addUpdatesStateChangeListener === 'function') {
    const addListener = mod.addUpdatesStateChangeListener;
    result.addUpdatesStateChangeListener = (listener) => {
      const sub: unknown = addListener.call(mod, listener);
      if (isRecord(sub) && typeof sub.remove === 'function') {
        const remove = sub.remove;
        return {
          remove: () => {
            remove.call(sub);
          },
        };
      }
      return { remove: () => {} };
    };
  }
  return result;
}

function isUpdateStateKey(key: string): key is keyof UpdateState {
  return Object.hasOwn(currentState, key);
}

function getErrorMsg(err: unknown): string | undefined {
  if (!isRecord(err)) return undefined;
  return typeof err.message === 'string' ? err.message : undefined;
}

function hasUpdateStateChanges(patch: Partial<UpdateState>): boolean {
  return Object.keys(patch).some(
    (key) => isUpdateStateKey(key) && currentState[key] !== patch[key],
  );
}

function resolveNativeAppVersion(): string | null {
  const constants: unknown = Constants;
  const legacyVersion =
    isRecord(constants) && typeof constants.nativeAppVersion === 'string'
      ? constants.nativeAppVersion
      : null;
  return (
    Application.nativeApplicationVersion ?? legacyVersion ?? Constants.expoConfig?.version ?? null
  );
}

function resolveNativeBuildVersion(): string | null {
  const constants: unknown = Constants;
  const legacyBuild =
    isRecord(constants) && typeof constants.nativeBuildVersion === 'string'
      ? constants.nativeBuildVersion
      : null;
  return (
    Application.nativeBuildVersion ??
    legacyBuild ??
    (Constants.expoConfig?.android?.versionCode
      ? String(Constants.expoConfig.android.versionCode)
      : null) ??
    Constants.expoConfig?.ios?.buildNumber ??
    null
  );
}

export const defaultNativeUpdateState: NativeUpdateState = {
  isUpdateRequired: false,
  isBlocking: false,
  reason: null,
  message: null,
  downloadUrl: DEFAULT_NATIVE_UPDATE_CONFIG.android.downloadUrl,
  latestVersion: null,
  latestBuildVersion: null,
  latestRuntimeVersion: null,
  playStoreUrl: null,
  appStoreId: null,
  iosDownloadUrl: null,
  androidPackageId: DEFAULT_NATIVE_UPDATE_CONFIG.android.androidPackageId ?? null,
  isDismissed: false,
  fromServer: false,
};

function isDevelopmentChannel(channel: string | null | undefined): boolean {
  return (channel || '').toLowerCase() === 'development';
}

/**
 * Development clients never hard-block. Offline local evaluations also never hard-block
 * (only an online / authoritative server response may set isBlocking).
 */
export function applyNativeUpdateClientPolicy(
  state: NativeUpdateState,
  options?: { channel?: string | null; fromServer?: boolean },
): NativeUpdateState {
  const channel = options?.channel ?? currentState.channel;
  const fromServer = options?.fromServer ?? state.fromServer;
  let next = { ...state, fromServer };

  if (isDevelopmentChannel(channel) && next.isBlocking) {
    next = { ...next, isBlocking: false };
  }

  if (!fromServer && next.isBlocking) {
    next = { ...next, isBlocking: false };
  }

  return next;
}

/** Resolves what the Update / Install button should open for the current channel. */
export function getNativeUpdateOpenAction(
  native: NativeUpdateState,
  options?: { platform?: string; channel?: string | null },
): NativeUpdateOpenAction {
  return resolveNativeUpdateOpenAction({
    platform: options?.platform || Platform.OS,
    channel: options?.channel ?? currentState.channel,
    downloadUrl: native.downloadUrl,
    playStoreUrl: native.playStoreUrl,
    appStoreId: native.appStoreId,
    iosDownloadUrl: native.iosDownloadUrl,
    androidPackageId: native.androidPackageId,
  });
}

let currentState: UpdateState = {
  isEnabled: Updates.isEnabled ?? false,
  isChecking: false,
  isDownloading: false,
  isUpdateAvailable: false,
  isUpdatePending: false,
  isRollBackToEmbedded: false,
  isEmergencyLaunch: Updates.isEmergencyLaunch ?? false,
  isEmbeddedLaunch: Updates.isEmbeddedLaunch ?? true,
  lastCheckedAt: null,
  updateError: null,
  runtimeVersion: Updates.runtimeVersion ?? null,
  updateId: Updates.updateId ?? null,
  pendingUpdateId: null,
  skippedOtaUpdateId: null,
  skippedOtaUpdateLoaded: false,
  channel: Updates.channel ?? null,
  nativeAppVersion: resolveNativeAppVersion(),
  nativeBuildVersion: resolveNativeBuildVersion(),
  nativeUpdate: { ...defaultNativeUpdateState },
};

type StateListener = (state: UpdateState) => void;
const listeners = new Set<StateListener>();

function notifyListeners(): void {
  for (const listener of listeners) {
    try {
      listener(currentState);
    } catch (e) {
      console.warn('[updates] Error in update listener:', e);
    }
  }
}

let authoritativeUpdateRequired: boolean | null = null;
let lastAuthoritativeCheckAt: number | null = null;

function updateState(patch: Partial<UpdateState>): void {
  currentState = { ...currentState, ...patch };
  notifyListeners();
}

/**
 * Marks native update as required, triggered when API response contains
 * X-sYnX-Native-Update-Required header or when manual/periodic check finds an outdated binary.
 * If an authoritative /api/v1/mobile/version check recently confirmed the binary is up-to-date,
 * the header flag is ignored to avoid sticky false positives.
 */
export function markNativeUpdateRequired(options?: {
  downloadUrl?: string;
  isBlocking?: boolean;
  message?: string;
}): void {
  const now = Date.now();
  if (
    options?.isBlocking !== true &&
    authoritativeUpdateRequired === false &&
    lastAuthoritativeCheckAt != null &&
    now - lastAuthoritativeCheckAt < 5 * 60 * 1000
  ) {
    return;
  }

  // Header path must never escalate an optional update into a hard block.
  // Only an explicit options.isBlocking (426 / blocking version response) or the
  // current authoritative blocking state may keep isBlocking true.
  const next = applyNativeUpdateClientPolicy(
    {
      ...currentState.nativeUpdate,
      isUpdateRequired: true,
      isBlocking: options?.isBlocking ?? currentState.nativeUpdate.isBlocking,
      downloadUrl: options?.downloadUrl || currentState.nativeUpdate.downloadUrl,
      message:
        options?.message ||
        currentState.nativeUpdate.message ||
        'A native app update is required. Over-The-Air updates are no longer supported on this build.',
      fromServer: options?.isBlocking != null ? true : currentState.nativeUpdate.fromServer,
    },
    { fromServer: options?.isBlocking != null ? true : currentState.nativeUpdate.fromServer },
  );

  updateState({ nativeUpdate: next });
  if (options?.isBlocking === true) {
    authoritativeUpdateRequired = next.isUpdateRequired;
    lastAuthoritativeCheckAt = now;
  }

  if (lastAuthoritativeCheckAt == null || now - lastAuthoritativeCheckAt >= 5 * 60 * 1000) {
    checkNativeAppUpdate().catch(() => {});
  }
}

/**
 * Authoritatively clears the native update requirement flag.
 */
export function clearNativeUpdateRequired(): void {
  authoritativeUpdateRequired = false;
  lastAuthoritativeCheckAt = Date.now();
  updateState({
    nativeUpdate: {
      ...currentState.nativeUpdate,
      isUpdateRequired: false,
      reason: null,
      message: null,
    },
  });
}

// Wire up API client header trigger
onNativeUpdateRequired(markNativeUpdateRequired);

function resolvePendingUpdateId(
  isPending: boolean,
  isRollBack: boolean,
  candidateId?: string | null,
): string | null {
  if (!isPending) return null;
  if (typeof candidateId === 'string' && candidateId.trim()) {
    return candidateId.trim();
  }
  if (isRollBack) {
    return `rollback:${currentState.updateId ?? 'embedded'}`;
  }
  if (
    currentState.isUpdatePending &&
    currentState.pendingUpdateId &&
    !currentState.pendingUpdateId.startsWith('rollback:')
  ) {
    return currentState.pendingUpdateId;
  }
  return 'pending-update';
}

let skippedHydrationPromise: Promise<string | null> | null = null;

/**
 * Loads the persisted skipped OTA update ID so the toast stays dismissed
 * across app restarts for that specific pending update.
 */
export async function hydrateSkippedOtaUpdateId(): Promise<string | null> {
  if (currentState.skippedOtaUpdateLoaded) {
    return currentState.skippedOtaUpdateId;
  }
  if (!skippedHydrationPromise) {
    skippedHydrationPromise = (async () => {
      let stored: string | null = null;
      try {
        const raw = await AsyncStorage.getItem(SKIPPED_OTA_UPDATE_ID_KEY);
        stored = raw && raw.trim() ? raw.trim() : null;
      } catch {
        stored = null;
      }
      if (!currentState.skippedOtaUpdateLoaded) {
        updateState({
          skippedOtaUpdateId: stored,
          skippedOtaUpdateLoaded: true,
        });
      }
      return currentState.skippedOtaUpdateId;
    })().finally(() => {
      skippedHydrationPromise = null;
    });
  }
  return skippedHydrationPromise;
}

/**
 * Marks the currently pending OTA update ID as skipped for toast prompts.
 * The Settings tab badge and Settings Restart button stay active.
 */
export async function skipPendingOtaUpdateToast(updateId?: string | null): Promise<void> {
  const targetId =
    (typeof updateId === 'string' && updateId.trim()) || currentState.pendingUpdateId;
  if (!targetId) return;
  try {
    await AsyncStorage.setItem(SKIPPED_OTA_UPDATE_ID_KEY, targetId);
  } catch {
    // Best effort persistence.
  }
  updateState({
    skippedOtaUpdateId: targetId,
    skippedOtaUpdateLoaded: true,
  });
}

/** Clears the persisted OTA toast skip flag (e.g. when tapped from a push notification). */
export async function clearSkippedOtaUpdateToast(): Promise<void> {
  try {
    await AsyncStorage.removeItem(SKIPPED_OTA_UPDATE_ID_KEY);
  } catch {
    // Best effort persistence.
  }
  updateState({
    skippedOtaUpdateId: null,
    skippedOtaUpdateLoaded: true,
  });
}

/**
 * Synchronizes native Expo Updates state (e.g. startup downloads or rollback directives)
 * from the native state machine context into the JavaScript state singleton.
 * Reconciles state in both directions (setting and clearing flags).
 */
export function syncNativeUpdateContext(context?: NativeUpdateContextLike | null): void {
  const ctx = context ?? getUpdatesCompat().latestContext;
  if (!ctx) return;

  const isPending = Boolean(ctx.isUpdatePending);
  const isAvailable = Boolean(ctx.isUpdateAvailable);
  // Rollback readiness is only valid when an update is pending AND is a rollback (not superseded by a normal manifest)
  const isRollBack = isPending && Boolean(ctx.rollback && !ctx.downloadedManifest);
  const candidateId =
    ctx.downloadedManifest?.id ||
    ctx.downloadedUpdate?.manifest?.id ||
    ctx.downloadedUpdate?.updateId ||
    null;

  const patch: Partial<UpdateState> = {};

  if (typeof ctx.isUpdatePending === 'boolean') {
    patch.isUpdatePending = isPending;
    patch.isRollBackToEmbedded = isRollBack;
    patch.pendingUpdateId = resolvePendingUpdateId(isPending, isRollBack, candidateId);
  }
  if (typeof ctx.isUpdateAvailable === 'boolean') {
    patch.isUpdateAvailable = isAvailable;
  }
  if (typeof ctx.isChecking === 'boolean') {
    patch.isChecking = ctx.isChecking;
  }
  if (typeof ctx.isDownloading === 'boolean') {
    patch.isDownloading = ctx.isDownloading;
  }

  if (hasUpdateStateChanges(patch)) {
    updateState(patch);
  }
}

let nativeSubscription: { remove: () => void } | null = null;

/**
 * Subscribes to Expo's native state change events to immediately catch
 * startup-downloaded updates, background fetches, or rollback directives.
 */
export function registerNativeUpdatesListener(): () => void {
  const updatesCompat = getUpdatesCompat();
  if (typeof updatesCompat.addUpdatesStateChangeListener !== 'function') {
    return () => {};
  }
  if (nativeSubscription) {
    return () => {
      nativeSubscription?.remove();
      nativeSubscription = null;
    };
  }

  try {
    const sub = updatesCompat.addUpdatesStateChangeListener((event) => {
      if (event?.context) {
        syncNativeUpdateContext(event.context);
      }
    });
    nativeSubscription = sub;
    return () => {
      sub.remove();
      nativeSubscription = null;
    };
  } catch (e) {
    console.warn('[updates] Failed to register native updates state listener:', e);
    return () => {};
  }
}

// Initial sync on module load
syncNativeUpdateContext();
registerNativeUpdatesListener();

/**
 * Bridges native update state from an object (e.g. from Updates.useUpdates())
 * into the sYnX update state singleton, reconciling both true and false transitions.
 */
export function bridgeNativeUpdatesState(nativeState: NativeUpdatesStateLike | null): void {
  if (!nativeState) return;

  const isPending = Boolean(nativeState.isUpdatePending);
  const isAvailable = Boolean(nativeState.isUpdateAvailable);
  const isRollBack =
    isPending &&
    (nativeState.downloadedUpdate?.type === 'rollback' ||
      (!nativeState.downloadedUpdate?.manifest &&
        nativeState.availableUpdate?.type === 'rollback'));
  const candidateId =
    nativeState.downloadedUpdate?.manifest?.id || nativeState.downloadedUpdate?.updateId || null;

  const patch: Partial<UpdateState> = {
    isUpdatePending: isPending,
    isUpdateAvailable: isAvailable,
    isRollBackToEmbedded: isRollBack,
    pendingUpdateId: resolvePendingUpdateId(isPending, isRollBack, candidateId),
  };

  if (typeof nativeState.isChecking === 'boolean') {
    patch.isChecking = nativeState.isChecking;
  }
  if (typeof nativeState.isDownloading === 'boolean') {
    patch.isDownloading = nativeState.isDownloading;
  }

  if (hasUpdateStateChanges(patch)) {
    updateState(patch);
  }
}

/**
 * React hook to bridge Expo's native Updates.useUpdates() hook
 * into the sYnX update state singleton from a React component.
 */
export function useUpdatesBridge(): void {
  const nativeState = Updates.useUpdates();

  useEffect(() => {
    bridgeNativeUpdatesState(nativeState);
  }, [nativeState]);
}

/**
 * Resets update state to default values for test isolation.
 */
export function resetUpdateStateForTesting(): void {
  authoritativeUpdateRequired = null;
  lastAuthoritativeCheckAt = null;
  skippedHydrationPromise = null;
  currentState = {
    isEnabled: Updates.isEnabled ?? false,
    isChecking: false,
    isDownloading: false,
    isUpdateAvailable: false,
    isUpdatePending: false,
    isRollBackToEmbedded: false,
    isEmergencyLaunch: Updates.isEmergencyLaunch ?? false,
    isEmbeddedLaunch: Updates.isEmbeddedLaunch ?? true,
    lastCheckedAt: null,
    updateError: null,
    runtimeVersion: Updates.runtimeVersion ?? null,
    updateId: Updates.updateId ?? null,
    pendingUpdateId: null,
    skippedOtaUpdateId: null,
    skippedOtaUpdateLoaded: false,
    channel: Updates.channel ?? null,
    nativeAppVersion: resolveNativeAppVersion(),
    nativeBuildVersion: resolveNativeBuildVersion(),
    nativeUpdate: { ...defaultNativeUpdateState },
  };
  syncNativeUpdateContext();
}

/**
 * Returns the current OTA update state.
 */
export function getUpdateState(): UpdateState {
  return currentState;
}

/**
 * Subscribes to updates state changes. Returns an unsubscribe function.
 */
export function subscribeUpdateState(listener: StateListener): () => void {
  syncNativeUpdateContext();
  void hydrateSkippedOtaUpdateId();
  listeners.add(listener);
  listener(currentState);
  return () => {
    listeners.delete(listener);
  };
}

/**
 * Formats a short identifier (e.g. first 7 characters of a hash or UUID)
 * for compact display in diagnostics.
 */
export function formatShortId(id: string | null | undefined, fallback = 'None'): string {
  if (!id) return fallback;
  return id.length > 8 ? id.slice(0, 8) : id;
}

function sanitizeIosUpdateUrl(url: string | null | undefined): string | null {
  return isAllowedIosUpdateUrl(url) ? url.trim() : null;
}

/**
 * Evaluates whether a native application update is required.
 * First evaluates against embedded/default configuration, then queries the server
 * API (/api/v1/mobile/version) for any dynamic or remote updates to the floor.
 */
export async function checkNativeAppUpdate(): Promise<NativeUpdateState> {
  if (Platform.OS === 'web') {
    return currentState.nativeUpdate;
  }

  const currentAppVersion = currentState.nativeAppVersion || MOBILE_APP_VERSION;
  const currentBuildVersion = currentState.nativeBuildVersion;
  const currentRuntime = currentState.runtimeVersion;

  let isDismissed = false;
  try {
    const rawDismissed = await AsyncStorage.getItem(NATIVE_UPDATE_DISMISSED_AT_KEY);
    if (rawDismissed) {
      isDismissed = isNativeUpdateDismissed(parseInt(rawDismissed, 10));
    }
  } catch {
    // Ignore storage read error
  }

  const platformKey = Platform.OS === 'ios' ? 'ios' : 'android';
  const localConfig =
    DEFAULT_NATIVE_UPDATE_CONFIG[platformKey] || DEFAULT_NATIVE_UPDATE_CONFIG.android;

  const localEval = checkNativeUpdateRequired(
    {
      platform: Platform.OS,
      appVersion: currentAppVersion,
      buildVersion: currentBuildVersion,
      runtimeVersion: currentRuntime,
    },
    localConfig,
  );

  // Offline / pre-network: keep a soft prompt from the embedded floor, but never hard-block.
  let nativeResult = applyNativeUpdateClientPolicy(
    {
      isUpdateRequired: localEval.updateRequired,
      isBlocking: localEval.isBlocking,
      reason: localEval.reason,
      message: localEval.message,
      downloadUrl: localEval.downloadUrl,
      latestVersion: localEval.latestVersion,
      latestBuildVersion: localEval.latestBuildVersion ?? null,
      latestRuntimeVersion: localEval.latestRuntimeVersion ?? null,
      playStoreUrl: localConfig.playStoreUrl ?? null,
      appStoreId: localConfig.appStoreId ?? null,
      iosDownloadUrl: sanitizeIosUpdateUrl(localConfig.iosDownloadUrl),
      androidPackageId: localConfig.androidPackageId ?? null,
      isDismissed,
      fromServer: false,
    },
    { fromServer: false },
  );

  try {
    const res = await callMobileApi<{
      updateRequired?: boolean;
      isBlocking?: boolean;
      reason?: NativeUpdateReason | null;
      message?: string | null;
      downloadUrl?: string | null;
      latest?: {
        latestVersion?: string | null;
        latestBuildVersion?: number | null;
        latestRuntimeVersion?: string | null;
        playStoreUrl?: string | null;
        appStoreId?: string | null;
        iosDownloadUrl?: string | null;
        androidPackageId?: string | null;
      };
    }>(API_ENDPOINTS.mobile.version(), undefined, {
      params: {
        platform: Platform.OS,
        version: currentAppVersion,
        build: currentBuildVersion,
        runtimeVersion: currentRuntime,
      },
      skipAuthRefresh: true,
      timeout: 5000,
    });
    if (res.data && typeof res.data.updateRequired === 'boolean') {
      nativeResult = applyNativeUpdateClientPolicy(
        {
          isUpdateRequired: res.data.updateRequired,
          isBlocking: Boolean(res.data.isBlocking),
          reason: res.data.reason || null,
          message: res.data.message || null,
          downloadUrl: res.data.downloadUrl || localEval.downloadUrl,
          latestVersion: res.data.latest?.latestVersion || localEval.latestVersion,
          latestBuildVersion: res.data.latest?.latestBuildVersion ?? null,
          latestRuntimeVersion: res.data.latest?.latestRuntimeVersion ?? null,
          playStoreUrl: res.data.latest?.playStoreUrl ?? null,
          appStoreId: res.data.latest?.appStoreId ?? null,
          iosDownloadUrl: sanitizeIosUpdateUrl(res.data.latest?.iosDownloadUrl),
          androidPackageId:
            res.data.latest?.androidPackageId ?? localConfig.androidPackageId ?? null,
          isDismissed,
          fromServer: true,
        },
        { fromServer: true },
      );
      authoritativeUpdateRequired = nativeResult.isUpdateRequired;
      lastAuthoritativeCheckAt = Date.now();
    }
  } catch {
    // Retain soft local evaluation on network failure (never hard-block offline).
  }

  updateState({ nativeUpdate: nativeResult });
  return nativeResult;
}

/**
 * Dismisses the soft native update banner/prompt for 24 hours.
 */
export async function dismissNativeUpdatePrompt(): Promise<void> {
  const now = Date.now();
  try {
    await AsyncStorage.setItem(NATIVE_UPDATE_DISMISSED_AT_KEY, String(now));
  } catch {}
  updateState({
    nativeUpdate: {
      ...currentState.nativeUpdate,
      isDismissed: true,
    },
  });
}

/**
 * Checks for available updates and downloads any compatible update or rollback in the background.
 * Also verifies native update requirements to alert users if Over-The-Air updates are no longer supported.
 * Automatically throttled unless manual: true is specified.
 */
export async function checkForUpdate(options?: {
  manual?: boolean;
}): Promise<CheckForUpdateResult> {
  if (Platform.OS === 'web') {
    return { hasUpdate: false };
  }

  const nativeCheckPromise = checkNativeAppUpdate().catch(() => currentState.nativeUpdate);

  if (!Updates.isEnabled) {
    const nativeResult = await nativeCheckPromise;
    updateState({ isChecking: false, updateError: null });
    if (nativeResult.isUpdateRequired) {
      return {
        hasUpdate: false,
        isNativeUpdateRequired: true,
        isNativeUpdateBlocking: nativeResult.isBlocking,
        nativeLatestVersion: nativeResult.latestVersion || undefined,
        nativeUpdateUrl: nativeResult.downloadUrl,
        nativeUpdateMessage: nativeResult.message || undefined,
      };
    }
    return { hasUpdate: false, error: 'OTA updates are disabled in this build.' };
  }

  // Throttle automatic checks
  const now = Date.now();
  if (!options?.manual && currentState.lastCheckedAt) {
    if (now - currentState.lastCheckedAt < UPDATE_CHECK_COOLDOWN_MS) {
      const nativeResult = await nativeCheckPromise;
      return {
        hasUpdate: currentState.isUpdatePending,
        isRollBack: currentState.isRollBackToEmbedded,
        isNativeUpdateRequired: nativeResult.isUpdateRequired,
        isNativeUpdateBlocking: nativeResult.isBlocking,
        nativeLatestVersion: nativeResult.latestVersion || undefined,
        nativeUpdateUrl: nativeResult.downloadUrl,
        nativeUpdateMessage: nativeResult.message || undefined,
      };
    }
  }

  if (currentState.isChecking || currentState.isDownloading) {
    const nativeResult = await nativeCheckPromise;
    return {
      hasUpdate: currentState.isUpdatePending,
      isRollBack: currentState.isRollBackToEmbedded,
      isNativeUpdateRequired: nativeResult.isUpdateRequired,
      isNativeUpdateBlocking: nativeResult.isBlocking,
      nativeLatestVersion: nativeResult.latestVersion || undefined,
      nativeUpdateUrl: nativeResult.downloadUrl,
      nativeUpdateMessage: nativeResult.message || undefined,
    };
  }

  updateState({ isChecking: true, updateError: null });

  try {
    const checkResult = await Updates.checkForUpdateAsync();
    const isAvailable = checkResult.isAvailable;
    const isRollBack = checkResult.isRollBackToEmbedded;
    const shouldFetch = isAvailable || isRollBack;

    updateState({
      isChecking: false,
      lastCheckedAt: now,
      isUpdateAvailable: shouldFetch,
    });

    if (shouldFetch) {
      updateState({ isDownloading: true });
      const fetchResult = await Updates.fetchUpdateAsync();
      const isRollBackPending = fetchResult.isRollBackToEmbedded;
      const fetchedPending = fetchResult.isNew || isRollBackPending;
      const isPending = fetchedPending || currentState.isUpdatePending;
      const effectiveRollBack = fetchedPending
        ? isRollBackPending
        : currentState.isRollBackToEmbedded;
      const downloadedManifestId = fetchResult.manifest?.id ?? null;

      updateState({
        isDownloading: false,
        isUpdatePending: isPending,
        isRollBackToEmbedded: effectiveRollBack,
        pendingUpdateId: resolvePendingUpdateId(isPending, effectiveRollBack, downloadedManifestId),
      });
      const nativeResult = await nativeCheckPromise;
      return {
        hasUpdate: isPending,
        isRollBack: effectiveRollBack,
        isNativeUpdateRequired: nativeResult.isUpdateRequired,
        isNativeUpdateBlocking: nativeResult.isBlocking,
        nativeLatestVersion: nativeResult.latestVersion || undefined,
        nativeUpdateUrl: nativeResult.downloadUrl,
        nativeUpdateMessage: nativeResult.message || undefined,
      };
    }

    const keepPending = currentState.isUpdatePending;
    updateState({
      isDownloading: false,
      isUpdateAvailable: false,
      isRollBackToEmbedded: keepPending ? currentState.isRollBackToEmbedded : false,
      pendingUpdateId: keepPending ? currentState.pendingUpdateId : null,
    });
    const nativeResult = await nativeCheckPromise;
    return {
      hasUpdate: keepPending,
      isRollBack: keepPending ? currentState.isRollBackToEmbedded : false,
      isNativeUpdateRequired: nativeResult.isUpdateRequired,
      isNativeUpdateBlocking: nativeResult.isBlocking,
      nativeLatestVersion: nativeResult.latestVersion || undefined,
      nativeUpdateUrl: nativeResult.downloadUrl,
      nativeUpdateMessage: nativeResult.message || undefined,
    };
  } catch (err: unknown) {
    const message = getErrorMsg(err) || 'Failed to check for updates.';
    console.warn('[updates] Update check/download failed:', message);
    const nativeResult = await nativeCheckPromise;
    updateState({
      isChecking: false,
      isDownloading: false,
      updateError: message,
    });
    return {
      hasUpdate: false,
      isNativeUpdateRequired: nativeResult.isUpdateRequired,
      isNativeUpdateBlocking: nativeResult.isBlocking,
      nativeLatestVersion: nativeResult.latestVersion || undefined,
      nativeUpdateUrl: nativeResult.downloadUrl,
      nativeUpdateMessage: nativeResult.message || undefined,
      error: message,
    };
  }
}

/**
 * Reloads the app to apply a downloaded update or rollback to embedded.
 * Only call this after ensuring active user edits are saved or confirmed.
 */
export async function reloadToApplyUpdate(): Promise<boolean> {
  if (!Updates.isEnabled || !currentState.isUpdatePending) {
    return false;
  }

  try {
    await Updates.reloadAsync();
    return true;
  } catch (e: unknown) {
    console.error('[updates] Failed to reload application:', e);
    updateState({ updateError: getErrorMsg(e) || 'Failed to reload update.' });
    return false;
  }
}

export interface UpdateLogDiagnostic {
  timestamp: number;
  level: string;
  code: string;
  key?: string;
}

const DIAGNOSTIC_LOG_LEVELS = new Set<UpdatesLogEntryLevel>([
  UpdatesLogEntryLevel.WARN,
  UpdatesLogEntryLevel.ERROR,
  UpdatesLogEntryLevel.FATAL,
]);

function isDiagnosticUpdateLogEntry(entry: Updates.UpdatesLogEntry): boolean {
  return (
    DIAGNOSTIC_LOG_LEVELS.has(entry.level) ||
    Boolean(entry.key) ||
    entry.code !== UpdatesLogEntryCode.NONE
  );
}

function toUpdateLogDiagnostic(entry: Updates.UpdatesLogEntry): UpdateLogDiagnostic {
  const key = typeof entry.key === 'string' ? entry.key.trim() : '';
  return {
    timestamp: entry.timestamp,
    level: entry.level,
    code: entry.code,
    ...(key ? { key } : {}),
  };
}

/**
 * Reads recent `expo-updates` log entries (SDK 59+) and extracts structured
 * `code` / `key` diagnostics without raw stack traces or sensitive URLs.
 */
export async function readUpdateLogDiagnostics(
  maxAgeMs = 60 * 60 * 1000,
  maxEntries = 10,
): Promise<UpdateLogDiagnostic[]> {
  if (Platform.OS === 'web' || typeof Updates.readLogEntriesAsync !== 'function') {
    return [];
  }
  try {
    const entries = await Updates.readLogEntriesAsync(maxAgeMs);
    if (!Array.isArray(entries) || entries.length === 0) return [];
    return entries.filter(isDiagnosticUpdateLogEntry).slice(-maxEntries).map(toUpdateLogDiagnostic);
  } catch {
    return [];
  }
}

/**
 * Initializes the background update checking service.
 * - Bridges native Expo state change events
 * - Performs a throttled background check on startup (delayed by 3 seconds)
 * - Listens for AppState active transitions to perform throttled checks
 */
export function startPeriodicUpdateService(): () => void {
  if (Platform.OS === 'web' || !Updates.isEnabled) {
    return () => {};
  }

  // Ensure native state listener is active and context is synced
  syncNativeUpdateContext();
  void hydrateSkippedOtaUpdateId();
  const unregisterNative = registerNativeUpdatesListener();

  // Delayed initial check after cold launch
  const initialTimer = setTimeout(() => {
    void checkForUpdate({ manual: false });
  }, 3000);

  const sub = AppState.addEventListener('change', (nextState) => {
    if (nextState === 'active') {
      syncNativeUpdateContext();
      void checkForUpdate({ manual: false });
    }
  });

  return () => {
    clearTimeout(initialTimer);
    sub.remove();
    unregisterNative();
  };
}
