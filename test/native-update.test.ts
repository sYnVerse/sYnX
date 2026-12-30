import { describe, it, expect } from 'vitest';
import {
  parseSemVer,
  compareSemVer,
  parseBuildNumber,
  isNativeUpdateDismissed,
  checkNativeUpdateRequired,
  resolveNativeUpdateConfig,
  resolveNativeUpdateOpenAction,
  DEFAULT_NATIVE_UPDATE_CONFIG,
  NATIVE_UPDATE_DISMISS_BACKOFF_MS,
  NATIVE_UPDATE_FLOOR_VERSION,
  NATIVE_UPDATE_FLOOR_BUILD_VERSION,
  UPDATE_DOWNLOAD_ALLOWED_HOSTS,
  IOS_UPDATE_ALLOWED_HOSTS,
  isAllowedIosUpdateUrl,
  isAllowedUpdateDownloadHost,
  isAllowedUpdateDownloadUrl,
  type NativePlatformConfig,
} from '../shared/native-update';

describe('shared/native-update', () => {
  describe('parseSemVer', () => {
    it('parses valid semver strings with or without leading v', () => {
      expect(parseSemVer('3.8.0')).toEqual([3, 8, 0]);
      expect(parseSemVer('v3.8.0')).toEqual([3, 8, 0]);
      expect(parseSemVer('1.2.3-alpha.1')).toEqual([1, 2, 3]);
    });

    it('returns null for invalid or missing inputs', () => {
      expect(parseSemVer(null)).toBeNull();
      expect(parseSemVer(undefined)).toBeNull();
      expect(parseSemVer('')).toBeNull();
      expect(parseSemVer('invalid')).toBeNull();
    });
  });

  describe('compareSemVer', () => {
    it('correctly identifies equal versions', () => {
      expect(compareSemVer('3.8.0', '3.8.0')).toBe(0);
      expect(compareSemVer('v3.8.0', '3.8.0')).toBe(0);
      expect(compareSemVer('1.0.0', 'v1.0.0')).toBe(0);
    });

    it('orders by major, minor, then patch', () => {
      expect(compareSemVer('4.0.0', '3.9.9')).toBe(1);
      expect(compareSemVer('3.9.9', '4.0.0')).toBe(-1);
      expect(compareSemVer('3.8.0', '3.7.2')).toBe(1);
      expect(compareSemVer('3.7.1', '3.7.2')).toBe(-1);
      expect(compareSemVer('3.7.2', '3.7.1')).toBe(1);
    });

    it('handles null/unparseable values safely', () => {
      expect(compareSemVer(null, '1.0.0')).toBe(-1);
      expect(compareSemVer('1.0.0', null)).toBe(1);
      expect(compareSemVer(null, null)).toBe(0);
    });
  });

  describe('parseBuildNumber', () => {
    it('parses pure integers', () => {
      expect(parseBuildNumber(29)).toBe(29);
      expect(parseBuildNumber('29')).toBe(29);
      expect(parseBuildNumber('105')).toBe(105);
    });

    it("extracts build number from formatted string 'version (build)'", () => {
      expect(parseBuildNumber('3.7.2 (29)')).toBe(29);
      expect(parseBuildNumber('v3.8.0 (42)')).toBe(42);
      expect(parseBuildNumber('(99)')).toBe(99);
    });

    it('returns null for invalid or missing inputs', () => {
      expect(parseBuildNumber(null)).toBeNull();
      expect(parseBuildNumber(undefined)).toBeNull();
      expect(parseBuildNumber('')).toBeNull();
      expect(parseBuildNumber('3.7.2')).toBeNull(); // Does not corrupt semver to 372
      expect(parseBuildNumber('invalid')).toBeNull();
    });
  });

  describe('isNativeUpdateDismissed', () => {
    it('returns true when dismissed within the backoff period', () => {
      const now = 1000000;
      const dismissedAt = now - 1000; // 1 second ago
      expect(isNativeUpdateDismissed(dismissedAt, now)).toBe(true);
    });

    it('returns false when the backoff period has elapsed', () => {
      const now = 100000000;
      const dismissedAt = now - NATIVE_UPDATE_DISMISS_BACKOFF_MS - 1;
      expect(isNativeUpdateDismissed(dismissedAt, now)).toBe(false);
    });

    it('returns false when never dismissed or invalid', () => {
      expect(isNativeUpdateDismissed(null)).toBe(false);
      expect(isNativeUpdateDismissed(undefined)).toBe(false);
      expect(isNativeUpdateDismissed(NaN)).toBe(false);
    });
  });

  describe('checkNativeUpdateRequired', () => {
    const config: NativePlatformConfig = {
      latestVersion: '4.0.0',
      minVersion: '4.0.0',
      latestBuildVersion: 31,
      minBuildVersion: 31,
      latestRuntimeVersion: 'fingerprint-active-hash',
      supportedRuntimeVersions: ['fingerprint-active-hash'],
      downloadUrl: 'https://synx.christran.io/download/android',
      isBlocking: true,
    };

    it('returns updateRequired: false for web platform', () => {
      const result = checkNativeUpdateRequired(
        { platform: 'web', appVersion: '1.0.0', runtimeVersion: 'old' },
        config,
      );
      expect(result.updateRequired).toBe(false);
    });

    it('hard-blocks below the minimum SemVer floor', () => {
      const result = checkNativeUpdateRequired(
        {
          platform: 'android',
          appVersion: '3.9.0',
          buildVersion: '30',
          runtimeVersion: 'fingerprint-active-hash',
        },
        config,
      );
      expect(result.updateRequired).toBe(true);
      expect(result.isBlocking).toBe(true);
      expect(result.reason).toBe('version_below_minimum');
    });

    it('hard-blocks when buildVersion is below minBuildVersion', () => {
      const result = checkNativeUpdateRequired(
        {
          platform: 'android',
          appVersion: '4.0.0',
          buildVersion: '30',
          runtimeVersion: 'fingerprint-active-hash',
        },
        config,
      );
      expect(result.updateRequired).toBe(true);
      expect(result.isBlocking).toBe(true);
      expect(result.reason).toBe('build_below_minimum');
    });

    it('does not block at the minimum build', () => {
      const result = checkNativeUpdateRequired(
        {
          platform: 'android',
          appVersion: '4.0.0',
          buildVersion: '31',
          runtimeVersion: 'fingerprint-active-hash',
        },
        config,
      );
      expect(result.updateRequired).toBe(false);
      expect(result.isBlocking).toBe(false);
      expect(result.reason).toBeNull();
    });

    it('returns an optional dismissible update when above the minimum but behind latest', () => {
      const behindLatest: NativePlatformConfig = {
        ...config,
        latestBuildVersion: 40,
      };
      const result = checkNativeUpdateRequired(
        {
          platform: 'android',
          appVersion: '4.0.0',
          buildVersion: '31',
          runtimeVersion: 'fingerprint-active-hash',
        },
        behindLatest,
      );
      expect(result.updateRequired).toBe(true);
      expect(result.isBlocking).toBe(false);
      expect(result.reason).toBe('build_behind_latest');
    });

    it('returns an optional dismissible update via SemVer fallback when buildVersion is omitted', () => {
      const newerSemVerConfig: NativePlatformConfig = {
        ...config,
        latestVersion: '5.2.0',
        latestBuildVersion: 52,
      };
      const result = checkNativeUpdateRequired(
        { platform: 'android', appVersion: '5.1.0', runtimeVersion: 'fingerprint-active-hash' },
        newerSemVerConfig,
      );
      expect(result.updateRequired).toBe(true);
      expect(result.isBlocking).toBe(false);
      expect(result.reason).toBe('build_behind_latest');
      expect(result.latestVersion).toBe('5.2.0');
    });

    it('returns an optional dismissible update via SemVer fallback when latestBuildVersion is omitted', () => {
      const newerSemVerNoBuildConfig: NativePlatformConfig = {
        ...config,
        latestVersion: '5.2.0',
        latestBuildVersion: undefined,
      };
      const result = checkNativeUpdateRequired(
        {
          platform: 'android',
          appVersion: '5.1.0',
          buildVersion: '45',
          runtimeVersion: 'fingerprint-active-hash',
        },
        newerSemVerNoBuildConfig,
      );
      expect(result.updateRequired).toBe(true);
      expect(result.isBlocking).toBe(false);
      expect(result.reason).toBe('build_behind_latest');
    });

    it('does not treat a missing build number as below the build floor', () => {
      const result = checkNativeUpdateRequired(
        { platform: 'android', appVersion: '4.0.0', runtimeVersion: 'fingerprint-active-hash' },
        config,
      );
      expect(result.updateRequired).toBe(false);
      expect(result.reason).toBeNull();
    });

    it("correctly parses parenthesized build version '4.0.0 (30)' and flags build_below_minimum", () => {
      const result = checkNativeUpdateRequired(
        {
          platform: 'android',
          appVersion: '4.0.0',
          buildVersion: '4.0.0 (30)',
          runtimeVersion: 'fingerprint-active-hash',
        },
        config,
      );
      expect(result.updateRequired).toBe(true);
      expect(result.reason).toBe('build_below_minimum');
    });

    it('flags runtime_mismatch when runtime is in deprecatedRuntimeVersions', () => {
      const deprecatingConfig: NativePlatformConfig = {
        ...config,
        deprecatedRuntimeVersions: ['fingerprint-old-pre199'],
      };
      const result = checkNativeUpdateRequired(
        {
          platform: 'android',
          appVersion: '4.0.0',
          buildVersion: '31',
          runtimeVersion: 'fingerprint-old-pre199',
        },
        deprecatingConfig,
      );
      expect(result.updateRequired).toBe(true);
      expect(result.reason).toBe('runtime_mismatch');
      expect(result.message).toMatch(/Over-The-Air updates are no longer supported/i);
    });

    it('flags runtime_mismatch when client without build number has unsupported runtime fingerprint', () => {
      const result = checkNativeUpdateRequired(
        { platform: 'android', appVersion: '4.0.0', runtimeVersion: 'fingerprint-old-pre199' },
        config,
      );
      expect(result.updateRequired).toBe(true);
      expect(result.reason).toBe('runtime_mismatch');
    });

    it('treats unknown or newer runtime fingerprint on build at or above floor as OK', () => {
      const result = checkNativeUpdateRequired(
        {
          platform: 'android',
          appVersion: '4.0.0',
          buildVersion: '31',
          runtimeVersion: 'future-native-hash',
        },
        config,
      );
      expect(result.updateRequired).toBe(false);
      expect(result.reason).toBeNull();
    });

    it('respects isBlocking flag from config', () => {
      const softConfig: NativePlatformConfig = {
        ...config,
        isBlocking: false,
      };
      const result = checkNativeUpdateRequired(
        { platform: 'android', appVersion: '3.5.0', buildVersion: '10' },
        softConfig,
      );
      expect(result.updateRequired).toBe(true);
      expect(result.isBlocking).toBe(false);
    });
  });

  describe('resolveNativeUpdateOpenAction', () => {
    it('opens the Worker APK redirect for preview Android builds', () => {
      const action = resolveNativeUpdateOpenAction({
        platform: 'android',
        channel: 'preview',
        downloadUrl: 'https://synx.christran.io/download/android',
      });
      expect(action).toEqual({
        type: 'open_urls',
        urls: ['https://synx.christran.io/download/android'],
      });
    });

    it('opens market:// with https Play Store fallback for production Android when configured', () => {
      const action = resolveNativeUpdateOpenAction({
        platform: 'android',
        channel: 'production',
        playStoreUrl: 'https://play.google.com/store/apps/details?id=io.christran.synx',
        androidPackageId: 'io.christran.synx',
      });
      expect(action.type).toBe('open_urls');
      const urls = action.type === 'open_urls' ? action.urls : [];
      expect(urls[0]).toBe('market://details?id=io.christran.synx');
      expect(urls[1]).toContain('play.google.com');
    });

    it('opens itms-apps:// with https App Store fallback for production iOS when App Store ID is configured', () => {
      const action = resolveNativeUpdateOpenAction({
        platform: 'ios',
        channel: 'production',
        appStoreId: '1234567890',
      });
      expect(action).toEqual({
        type: 'open_urls',
        urls: [
          'itms-apps://apps.apple.com/app/id1234567890',
          'https://apps.apple.com/app/id1234567890',
        ],
      });
    });

    it('shows a message for production when no store URL is configured', () => {
      const android = resolveNativeUpdateOpenAction({
        platform: 'android',
        channel: 'production',
      });
      expect(android.type).toBe('message');

      const ios = resolveNativeUpdateOpenAction({
        platform: 'ios',
        channel: 'production',
      });
      expect(ios.type).toBe('message');
    });

    it('uses IOS_DOWNLOAD_URL for iOS preview and never the Android APK link', () => {
      const withUrl = resolveNativeUpdateOpenAction({
        platform: 'ios',
        channel: 'preview',
        downloadUrl: 'https://synx.christran.io/download/android',
        iosDownloadUrl: 'https://testflight.apple.com/join/example',
      });
      expect(withUrl).toEqual({
        type: 'open_urls',
        urls: ['https://testflight.apple.com/join/example'],
      });

      const withoutUrl = resolveNativeUpdateOpenAction({
        platform: 'ios',
        channel: 'preview',
        downloadUrl: 'https://synx.christran.io/download/android',
      });
      expect(withoutUrl.type).toBe('message');
      const message = withoutUrl.type === 'message' ? withoutUrl.message : '';
      expect(message).not.toMatch(/download\/android/i);
    });
  });

  describe('resolveNativeUpdateConfig', () => {
    it('falls back to default android config with no env overrides', () => {
      const resolved = resolveNativeUpdateConfig('android', null);
      expect(resolved.latestVersion).toBe(NATIVE_UPDATE_FLOOR_VERSION);
      expect(resolved.minVersion).toBe(NATIVE_UPDATE_FLOOR_VERSION);
      expect(resolved.minBuildVersion).toBe(NATIVE_UPDATE_FLOOR_BUILD_VERSION);
      expect(resolved.isBlocking).toBe(true);
      expect(resolved.downloadUrl).toContain('/download/android');
    });

    it('applies environment overrides for versions, store links, and runtimes', () => {
      const resolved = resolveNativeUpdateConfig('android', {
        MOBILE_MIN_APP_VERSION: '4.1.0',
        MOBILE_MIN_BUILD_VERSION: '35',
        MOBILE_DEPRECATED_RUNTIME_VERSIONS: 'bad-hash-1, bad-hash-2',
        MOBILE_DOWNLOAD_URL: 'https://custom.apk/download',
        MOBILE_BLOCK_OUTDATED_BUILDS: 'true',
        PLAY_STORE_URL: 'https://play.google.com/store/apps/details?id=io.christran.synx',
        IOS_DOWNLOAD_URL: 'https://testflight.apple.com/join/example',
        APP_STORE_ID: '999',
      });
      expect(resolved.minVersion).toBe('4.1.0');
      expect(resolved.minBuildVersion).toBe(35);
      expect(resolved.deprecatedRuntimeVersions).toEqual(['bad-hash-1', 'bad-hash-2']);
      expect(resolved.downloadUrl).toBe('https://custom.apk/download');
      expect(resolved.isBlocking).toBe(true);
      expect(resolved.playStoreUrl).toContain('play.google.com');
      expect(resolved.appStoreId).toBe('999');
      expect(resolved.iosDownloadUrl).toContain('testflight');
    });
  });

  describe('DEFAULT_NATIVE_UPDATE_CONFIG', () => {
    it('defines android configuration targeting build 31 and version 4.0.0 with blocking enabled', () => {
      const android = DEFAULT_NATIVE_UPDATE_CONFIG.android;
      expect(android).toBeDefined();
      expect(android.latestVersion).toBe('4.0.0');
      expect(android.minVersion).toBe('4.0.0');
      expect(android.minBuildVersion).toBe(31);
      expect(android.latestBuildVersion).toBe(31);
      expect(android.isBlocking).toBe(true);
      expect(android.downloadUrl).toContain('/download/android');
    });

    it('defines ios configuration targeting version 4.0.0 without hard-blocking until a store link exists', () => {
      const ios = DEFAULT_NATIVE_UPDATE_CONFIG.ios;
      expect(ios.latestVersion).toBe('4.0.0');
      expect(ios.minVersion).toBe('4.0.0');
      expect(ios.isBlocking).toBe(false);
    });
  });

  describe('UPDATE_DOWNLOAD_ALLOWED_HOSTS', () => {
    it('allows apk.christran.io and synx.christran.io while rejecting expo.dev', () => {
      expect(UPDATE_DOWNLOAD_ALLOWED_HOSTS).toEqual(['synx.christran.io', 'apk.christran.io']);
      expect(isAllowedUpdateDownloadHost('apk.christran.io')).toBe(true);
      expect(isAllowedUpdateDownloadHost('synx.christran.io')).toBe(true);
      expect(isAllowedUpdateDownloadHost('expo.dev')).toBe(false);
      expect(isAllowedUpdateDownloadHost('artifacts.expo.dev')).toBe(false);

      expect(
        isAllowedUpdateDownloadUrl('https://apk.christran.io/synx/synx-5.1.0-12345678.apk'),
      ).toBe(true);
      expect(isAllowedUpdateDownloadUrl('https://synx.christran.io/download/android')).toBe(true);
      expect(isAllowedUpdateDownloadUrl('https://expo.dev/artifacts/eas/preview.apk')).toBe(false);
    });
  });

  describe('iOS update URL safety (Guideline 2.5.2)', () => {
    it('allows only App Store and TestFlight URLs without binary extensions or credentials', () => {
      expect(IOS_UPDATE_ALLOWED_HOSTS).toEqual([
        'apps.apple.com',
        'itunes.apple.com',
        'testflight.apple.com',
      ]);
      expect(isAllowedIosUpdateUrl('https://apps.apple.com/app/id1234567890')).toBe(true);
      expect(isAllowedIosUpdateUrl('https://itunes.apple.com/us/app/synx/id1234567890')).toBe(true);
      expect(isAllowedIosUpdateUrl('https://testflight.apple.com/join/example')).toBe(true);
      expect(isAllowedIosUpdateUrl('itms-apps://apps.apple.com/app/id1234567890')).toBe(true);

      // Rejected URLs
      expect(isAllowedIosUpdateUrl('https://synx.christran.io/download/android')).toBe(false);
      expect(isAllowedIosUpdateUrl('https://apk.christran.io/synx/app.ipa')).toBe(false);
      expect(
        isAllowedIosUpdateUrl(
          'itms-services://?action=download-manifest&url=https://evil.example/app.plist',
        ),
      ).toBe(false);
      expect(isAllowedIosUpdateUrl('itms-apps://testflight.apple.com/join/example')).toBe(false);
      expect(isAllowedIosUpdateUrl('http://apps.apple.com/app/id1234567890')).toBe(false);
      expect(isAllowedIosUpdateUrl('https://apps.apple.com/app/build.ipa')).toBe(false);
      expect(isAllowedIosUpdateUrl('https://user:pass@apps.apple.com/app/id1234567890')).toBe(
        false,
      );
      expect(isAllowedIosUpdateUrl('https://apps.apple.com:8443/app/id1234567890')).toBe(false);
    });

    it('prevents MOBILE_DOWNLOAD_URL and invalid IOS_DOWNLOAD_URL from leaking onto iOS config', () => {
      const resolved = resolveNativeUpdateConfig('ios', {
        MOBILE_DOWNLOAD_URL: 'https://synx.christran.io/download/android',
        IOS_DOWNLOAD_URL: 'https://apk.christran.io/synx/synx.ipa',
      });
      expect(resolved.iosDownloadUrl).toBeUndefined();
      expect(resolved.downloadUrl).toBe('https://synx.christran.io');
    });

    it('refuses to open non-Apple preview URLs or non-numeric appStoreId on iOS', () => {
      const badPreview = resolveNativeUpdateOpenAction({
        platform: 'ios',
        channel: 'preview',
        iosDownloadUrl: 'https://evil.example/synx.ipa',
        downloadUrl: 'https://synx.christran.io/download/android',
      });
      expect(badPreview.type).toBe('message');

      const badProdId = resolveNativeUpdateOpenAction({
        platform: 'ios',
        channel: 'production',
        appStoreId: '12345?evil=1',
      });
      expect(badProdId.type).toBe('message');
    });
  });
});
