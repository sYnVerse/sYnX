# Google Play Store Releases (`io.christran.synx`)

This guide covers manual-dispatch Google Play Store releases for both the sYnX Android phone app and the Wear OS companion app. Both artifacts are published under the same Google Play Console listing (`io.christran.synx`) and share the same Play App Signing key.

Automated preview builds (`.github/workflows/mobile-android-preview.yml` and `.github/workflows/mobile-wear-preview.yml`) are unaffected and continue to push preview APKs and OTAs on version bumps to `main`.

## Secrets & Environment Variables

### GitHub Actions Repository Secrets

| Secret                                    | Required For                                        | Notes                                                                                                                                                                                                                             |
| ----------------------------------------- | --------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `EXPO_TOKEN`                              | Phone & Wear OS release workflows                   | Authenticates `eas-cli` for build, update, and submit commands.                                                                                                                                                                   |
| `GOOGLE_PLAY_SERVICE_ACCOUNT_JSON_BASE64` | Any Play Store AAB submission (`skip_submit=false`) | Base64-encoded Google Cloud service account JSON key with Google Play Android Developer API permissions. Decoded transiently to `mobile/google-play-service-account.json` (`0600`) and deleted in an `if: always()` cleanup step. |
| `GOOGLE_SERVICES_JSON_BASE64`             | Optional (recommended)                              | Decoded into `mobile/google-services.json` so local Android runtime fingerprints match EAS production builds.                                                                                                                     |

### EAS `production` Environment Variables

Configure these on the EAS `production` environment (used by both `production` and `wear-production` builds and `production`-channel OTAs):

- `EXPO_PUBLIC_*` runtime configuration (such as `EXPO_PUBLIC_SENTRY_DSN` and production API settings). Do **not** set `EXPO_PUBLIC_ALLOW_DEV_TEST_AUTH` in production.
- `GOOGLE_SERVICES_JSON_BASE64` (consumed by `mobile/scripts/decode-google-services.js` during EAS builds).
- Signing credentials (`SYNX_UPLOAD_STORE_FILE`, `SYNX_UPLOAD_STORE_PASSWORD`, `SYNX_UPLOAD_KEY_ALIAS`, `SYNX_UPLOAD_KEY_PASSWORD`), or EAS-managed Android credentials mirrored into `:wear` by `mobile/wear/build.gradle.kts`.

## Phone Release Flow

1. **Bump version & changelog** (when shipping user-facing changes):
   - Update `MOBILE_APP_VERSION` in `shared/mobile-version.ts`.
   - Run `cd mobile && npm run sync-version` (updates `mobile/src/shared/`, `mobile/package.json`, and `mobile/app.json`).
   - Add the release notes entry in `mobile/src/constants/changelog.ts` (order: `NEW` → `IMPR` → `FIX`, plain Pacific date `YYYY-MM-DD`).
   - Keep `eas.json` and `mobile/eas.json` byte-identical if you modify build or submit profiles.
2. **Run `.github/workflows/mobile-android-play-release.yml`** manually (`workflow_dispatch`):
   - `mode`:
     - `auto` _(default)_ — computes the Android runtime fingerprint against finished `production` EAS builds; publishes a `production`-channel OTA update if a matching build exists, otherwise builds and submits a new signed AAB.
     - `ota` — forces a `production`-channel OTA update without building an AAB.
     - `aab` — forces a `production` AAB build and EAS Submit.
   - `track`: `internal` | `alpha` _(default)_ | `beta` | `production`.
   - `release_status`: `draft` _(default)_ | `completed`.
3. **Verify submit profile mapping** (defined in `eas.json` and `mobile/eas.json`):

   | Track        | `completed`     | `draft`                 |
   | ------------ | --------------- | ----------------------- |
   | `internal`   | `play-internal` | `play-internal-draft`   |
   | `alpha`      | `play-closed`   | `play-closed-draft`     |
   | `beta`       | `play-open`     | `play-open-draft`       |
   | `production` | `production`    | `play-production-draft` |

4. **Promote through Play Console tracks**:
   - **Internal testing (`internal`)** → verify install, sign-in, push notifications, widgets, and deep links.
   - **Closed testing (`alpha`)** → validate with opted-in testers (personal developer accounts require 12+ opted-in testers for 14 consecutive days before Production access).
   - **Open testing (`beta`)** → optional broader validation.
   - **Production (`production`)** → promote from a verified release or submit directly after Production access is approved.

## Wear OS Release Flow

Wear OS stays inside the same `io.christran.synx` Play Console app and shares its Play App Signing key (required by Google Play policy and the Wearable Data Layer API). In Play Console (`Test and release > Setup > Advanced settings > Form factors`), the Wear OS form factor uses a **dedicated release track** so Wear OS reviews are isolated from phone releases.

1. **Bump Wear OS version**:
   - Update `WEAR_APP_VERSION` in `shared/wear-version.ts`.
   - Run `node mobile/scripts/sync-shared.js` (syncs `shared/wear-version.ts` into `mobile/src/shared/wear-version.ts`, read by `mobile/wear/build.gradle.kts`).
   - `versionCode` is automatically offset by `+100000` relative to `android.injected.version.code` (or override via `-PwearVersionCode=<n>` / `WEAR_VERSION_CODE`) so Wear OS and phone APKs/AABs never collide in Play Console.
2. **Run `.github/workflows/mobile-wear-play-release.yml`** manually (`workflow_dispatch`):
   - `track`: `wear:internal` _(default)_ | `wear:alpha` | `wear:production`.
   - `release_status`: `completed` _(default)_ | `draft`.
   - `skip_submit`: `false` _(default)_ — set to `true` for a build-only dry run without decoding or requiring `GOOGLE_PLAY_SERVICE_ACCOUNT_JSON_BASE64`.
   - `existing_build_id`: optional finished `wear-production` EAS build ID to submit directly without rebuilding.
3. **Verify submit profile mapping** (defined in `eas.json` and `mobile/eas.json`):

   | Track             | `completed`            | `draft`                      |
   | ----------------- | ---------------------- | ---------------------------- |
   | `wear:internal`   | `wear-play-internal`   | `wear-play-internal-draft`   |
   | `wear:alpha`      | `wear-play-closed`     | `wear-play-closed-draft`     |
   | `wear:production` | `wear-play-production` | `wear-play-production-draft` |

4. **Promote through Wear OS tracks**:
   - `wear:internal` → `wear:alpha` → `wear:production`.
   - In Play Console, select **Wear OS only** as the release type when inspecting or promoting Wear OS releases manually.

## Android App Links Reminder

Play-distributed installs are re-signed with the **Google Play App Signing** key. Always retain the Play App Signing SHA-256 certificate fingerprint (from Play Console: `Test and release > Setup > App signing`) in `web/public/.well-known/assetlinks.json` alongside any upload/preview fingerprints so `autoVerify` Android App Links (`https://synx.christran.io/...`) continue to verify on Play Store installs.
