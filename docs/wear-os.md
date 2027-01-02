# Wear OS Companion App (`io.christran.synx`)

sYnX includes a phone-tethered Wear OS companion module at `mobile/wear/`, linked to the Expo Android app via the Google Wearable Data Layer API and the local Expo module at `mobile/modules/synx-wear/`.

## Architecture

- **No duplicated auth or API stack on the watch:** The Android phone app remains the single source of truth for authentication, React Query/AsyncStorage cache, offline outbox replay, and Cloudflare D1 / Durable Object sync.
- **Shared contract:** `shared/wear-snapshot.ts` (synced to `mobile/src/shared/wear-snapshot.ts`) defines the wire protocol, payload size budget, sorting rules, and message validators.
- **Expo config plugin:** `mobile/plugins/withWearOsCompanion.js` preserves `:wear` in `settings.gradle`, adds the Kotlin Compose compiler plugin classpath in `build.gradle`, adds `com.google.android.gms:play-services-wearable` to `app/build.gradle`, and ensures `WAKE_LOCK` is declared on `npx expo prebuild --clean`.
- **Phone bridge (`mobile/modules/synx-wear/`):** Uses `DataClient` to publish urgent snapshots to `/tasks/today`, listens for `/tasks/complete` and `/tasks/refresh` via both `MessageClient` (foreground) and `SynxWearListenerService` (background), and buffers background completions safely in `SharedPreferences`.
- **Phone sync service (`mobile/src/services/wearSync.ts`):** Debounces React Query mutations to push compact `< 90 KB` JSON snapshots, applies watch completions optimistically, replays via `offlineOutbox.ts`, and wipes watch data on sign-out.
- **Watch app (`mobile/wear/`):** Built with Kotlin + Jetpack Compose for Wear OS (`ScalingLazyColumn`), `WearDataListenerService`, and two Wear OS Tiles (`SynxTasksTileService` for **sYnX Today** and `SynxUpNextTileService` for **sYnX Up Next**).

## Wearable Data Layer Paths

| Path              | Direction     | Transport                                  | Purpose                                                                                           |
| ----------------- | ------------- | ------------------------------------------ | ------------------------------------------------------------------------------------------------- |
| `/tasks/today`    | Phone → Watch | `DataClient` (`PutDataMapRequest`, urgent) | Compact JSON snapshot (`payload` + `updatedAt`), capped at 90 KB UTF-8                            |
| `/tasks/complete` | Watch → Phone | `MessageClient`                            | Completion request (`todoId`, `listId`, `completed`, `at`, `opId`, optional `expectedReminderAt`) |
| `/tasks/refresh`  | Watch → Phone | `MessageClient`                            | Requests an immediate snapshot push from the phone                                                |

## Local Builds

Requires JDK 17 and the Android SDK (API 37 compileSdk / API 30+ Wear OS emulator or watch):

```bash
cd mobile
npx expo prebuild --clean --platform android
cd android
./gradlew :app:assembleDebug :wear:assembleDebug
```

Install both APKs onto the paired phone and watch:

```bash
adb -s <phone-serial> install -r app/build/outputs/apk/debug/app-debug.apk
adb -s <watch-serial> install -r ../wear/build/outputs/apk/debug/wear-debug.apk
```

## EAS Build & Google Play Multi-Artifact Distribution

Both `eas.json` and `mobile/eas.json` define dedicated Wear OS profiles sharing the `io.christran.synx` application ID and signing keystore:

- `wear-preview` → `:wear:assembleRelease` (`wear/build/outputs/apk/release/*.apk`)
- `wear-production` → `:wear:bundleRelease` (`wear/build/outputs/bundle/release/*.aab`)

When uploading both the mobile AAB and Wear OS AAB under the same Google Play Console listing:

1. Ensure both artifacts are signed with the same upload keystore (configured automatically by `mobile/wear/build.gradle.kts` from `SYNX_UPLOAD_*` / `android.injected.signing.*` properties or mirrored from `:app`'s `release` signing config).
2. Ensure the Wear OS `versionCode` is distinct from the phone app's `versionCode`. Pass `-PwearVersionCode=<n>` or set `WEAR_VERSION_CODE` (default fallback adds `+100000` when `android.injected.version.code` is present).
3. Upload the phone AAB to the standard production track and the Wear OS AAB to the Wear OS form-factor track in Play Console.

For the automated GitHub Actions release workflows, required secrets, `wear:*` track promotion flow, and App Links checklist, see [docs/play-store-releases.md](play-store-releases.md).
