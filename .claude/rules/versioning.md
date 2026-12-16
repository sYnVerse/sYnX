# Software Versioning & Breaking Change Rules

Canonical versioning rules for this repo. Other agent instruction files should point here rather than duplicating policy.

## 1. Semantic Versioning (SemVer)

Format: **MAJOR.MINOR.PATCH**

| Bump | When |
|------|------|
| **MAJOR** | Breaking changes (see checklist below). Resets minor/patch to 0. |
| **MINOR** | Backward-compatible feature batch (new UX, settings flows, etc.). Resets patch to 0. |
| **PATCH** | Backward-compatible fixes only. |

Pre-releases use hyphens (`1.0.0-beta.1`); build metadata uses plus signs (`1.0.0+build12`).

## 2. Breaking Change Checklist (Requires MAJOR)

Any change that requires downstream users to update code to avoid compile or runtime failures:

### Compile-time / code level
- Deleting or renaming a public class, function, method, variable, or endpoint
- Changing argument types, return types, or removing arguments
- Adding required arguments without defaults
- Narrowing public exposure to private/protected/internal

### Runtime / behavioral
- Rejecting inputs that were previously accepted
- Throwing new unhandled exception types or changing error models
- Changing return shapes, keys, or formats
- Changing default execution logic of an existing routine

### Data & architecture
- Dropping JSON keys or mutating response field types
- Schema changes in `backend/migrations/`: dropping columns, altering types, or adding non-null constraints without defaults
- Removing or renaming required environment variables or config keys

## 3. When to bump vs append

- **Bump whenever a change goes out to users**, even on the same day as the previous release. A same-day hotfix gets a **patch** bump, or a **minor** bump if it changes the UI.
- **Only append to an existing version's changelog entry while that version is still unreleased.** Once a version has shipped, the next user-facing change gets a new version.
- **A mobile version counts as released only when it ships to real users** (e.g., via an OTA update or store/APK build), not merely when a PR merges to `main`.
- **Changelog dates** are plain calendar dates in Pacific time (`America/Los_Angeles`) for the day of release. Several versions can share the same date.
- **Web and mobile versions stay separate**, and a surface is bumped only when that PR changes it.

## 4. Mobile vs web (separate version lines)

| Surface | Single source of truth | Changelog |
|---------|------------------------|-----------|
| **Mobile** | `shared/mobile-version.ts` → `MOBILE_APP_VERSION` (e.g. `"3.2.0"`) | `mobile/src/constants/changelog.ts` |
| **Web** | `WEB_VERSION` in `web/app/constants/changelog.ts` | same file |

Bump **web** only for user-facing web changes. Bump **mobile** only for user-facing mobile changes. Do not keep them in lockstep.

### Mobile release steps

1. Set `MOBILE_APP_VERSION` in `shared/mobile-version.ts`.
2. Add or append What's New in `mobile/src/constants/changelog.ts` (imports `MOBILE_VERSION` via shared).
3. Sync mirrored files:
   ```bash
   cd mobile && npm run sync-version
   ```
   This runs `sync-shared` then updates `mobile/package.json` and `mobile/app.json` to match. The same sync also runs on `prestart` / `prebuild` / `eas-build-pre-install`.
4. `mobile/app.config.js` reads the shared version at build time and sets Expo `version` (Android `versionName` / iOS `CFBundleShortVersionString`). Do not rely on editing `app.json` alone.

**Do not** bump only `package.json` or only a changelog string — that is how Android can ship a stale store-visible version while What's New shows a newer one.

### Android `versionCode` / iOS `buildNumber`

These are developer-facing build numbers, managed by EAS remotely (`eas.json`: `cli.appVersionSource: "remote"` + `autoIncrement: true`). With remote app version source, `autoIncrement` must be boolean `true` (not a string) — EAS then increments Android `versionCode` / iOS `buildNumber` remotely. They are **not** the store-visible SemVer. Do **not** hand-edit them in the repo for normal releases.

There is no committed `android/` directory — do not run `npx expo prebuild --clean` just to bump versions.

Optional (outside the repo) if remote build numbers need a one-time sync with Play Console / TestFlight:

```bash
cd mobile
eas build:version:get -p android
eas build:version:set -p android   # only if re-initializing remote versionCode
```

## 5. Changelog item order

Within each version's `changes`, list items by category in this order:

1. **NEW**: new features
2. **IMPR**: improvements to existing features
3. **FIX**: bug fixes

Inside a category, keep the order the items were added. When appending to an existing entry, insert the new item at the end of its category group, not at the end of the list.

The order is defined once as `CHANGELOG_CATEGORY_ORDER` in `shared/changelog.ts` (synced to `mobile/src/shared/` by `sync-shared`). Both What's New views (web `web/app/routes/$id.tsx` and mobile `ChangelogModal.tsx`) render through `sortChangelogItems`, and `test/changelog-order.test.ts` fails if any entry in `web/app/constants/changelog.ts` or `mobile/src/constants/changelog.ts` is out of order. If a new category is ever added, add it to `ChangelogCategory` and place it in `CHANGELOG_CATEGORY_ORDER` in the same change.

## 6. Pre-finish checklist

Before marking mobile versioning work done:

- [ ] `shared/mobile-version.ts` has the intended `MOBILE_APP_VERSION`
- [ ] Ran `cd mobile && npm run sync-version` (`package.json` + `app.json` match)
- [ ] What's New entry exists / was appended in `mobile/src/constants/changelog.ts`
- [ ] Changelog items in each version are ordered NEW → IMPR → FIX (section 5)
- [ ] Web left unchanged unless there were user-facing web changes (`WEB_VERSION`)
- [ ] `npm run lint`, tests (`npm test -- --run`), web typecheck (`npm run typecheck` and `npm run typecheck:mobile-tests`) and mobile typecheck pass, the same checks CI runs
- [ ] Schema changes are a new numbered file in `backend/migrations/` (`npx wrangler d1 migrations create synx-db <name> --config backend/wrangler.jsonc`), applied locally with `npx wrangler d1 migrations apply synx-db --local --config backend/wrangler.jsonc --persist-to backend/.wrangler/state`; no DDL in app code
- [ ] No already-applied migration was edited, and the change is additive within the release (expand, then contract: drop or rename only in a later release)
- [ ] No `wrangler d1 migrations apply` or `wrangler d1 execute` was run with `--remote` by hand; production migrations run only through the deploy pipeline (`npm run deploy`)
- [ ] `cd mobile && npm run doctor` passes before a mobile build or release, or after mobile dependency changes (fix SDK version mismatches with `npx expo install --fix`)
