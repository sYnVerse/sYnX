/**
 * Single source of truth for the sYnX Wear OS companion user-facing SemVer (no leading "v").
 * Synced into the mobile workspace via mobile/scripts/sync-shared.js → mobile/src/shared/.
 *
 * Read directly by mobile/wear/build.gradle.kts (`resolveWearVersionName()`).
 */
export const WEAR_APP_VERSION = '1.0.0';

/** Display form (leading "v"). */
export const WEAR_VERSION = `v${WEAR_APP_VERSION}` as const;
