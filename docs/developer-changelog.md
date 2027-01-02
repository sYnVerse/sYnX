# Developer changelog

Internal engineering record of every commit on `main` across **Web**, **Mobile**, **Wear OS**, **MCP**, **Backend**, **Shared**, **CI**, and **Docs**—including backend refactors, real-time sync work, D1 database migrations, CI pipelines, formatting, and dependency updates that users do not see.

This file is strictly for developers and is not displayed in the app. User-facing What's New lists (`web/app/constants/changelog.ts`, `mobile/src/constants/changelog.ts`) and the independent MCP changelog (`docs/mcp-changelog.md`) remain separate. All section dates are Pacific calendar days (`America/Los_Angeles`, formatted `YYYY-MM-DD`).

## 2027-01-01 — no version bump (`5a1cf5b`)

Shipped without a What's New update.

- Mobile: Ignored Android keystores (`*.jks`, `*.keystore`) and Wear/native module Gradle build outputs in `mobile/.gitignore` (`fb98849`, PR 652).
- Mobile: Added 3 new Google Play / signing SHA-256 certificate fingerprints to `web/public/.well-known/assetlinks.json` (`1fcd6f0`, PR 653).
- Mobile: Merged PR 653 updating `web/public/.well-known/assetlinks.json` with new SHA-256 fingerprints (`7cf8a4d`, PR 653).
- CI: Configured EAS Submit profiles for Android and Wear OS in `mobile/eas.json`, ignored decoded Play service account keys, and added `.github/workflows/mobile-android-play-release.yml` (`54741a7`, PR 654).
- CI: Synced root `eas.json` with `mobile/eas.json` and added `play-internal-draft` and `play-open-draft` submit profiles (`41b5b43`, PR 654).
- CI: Merged PR 654 configuring EAS Submit and the manual Google Play release workflow (`5a1cf5b`, PR 654).

## 2027-01-01 — Mobile v5.11.3

### User-facing

- Mobile: Extracted shared `useDeferredModalOpen` (`AppState` active + rAF + 16 ms deferral) for all widget and deep-link modal opens on Android resume, flushed `WidgetListPickerSheet` bottom corners above the gesture bar, and bumped Mobile to `v5.11.3` (`1daa3af`, PR 650).

### Internal

No separate internal commits in this release.

### Database

No migrations in this release.

## 2026-12-31 — Web v7.9.5

### User-facing

- Web: Tracked the previously synced settings snapshot in `useProfileSettings` so background loader revalidation (such as `initTimeZone`) updates untouched fields instead of showing a blank Home time zone or false unsaved-changes prompt, bumping Web to `v7.9.5` (`b4a8b38`, PR 648).

### Internal

No separate internal commits in this release.

### Database

No migrations in this release.

## 2026-12-31 — no version bump (`fe8f340`)

Shipped without a What's New update.

- CI: Hardened flaky Playwright E2E specs (`issue-104-should-items`, `signed-in-auth-and-profile`, `bulk-actions`) and fixed an `anchorDate` test bug (`fe8f340`, PR 645).

## 2026-12-31 — Mobile v5.11.2

### User-facing

- Mobile: Fixed Android bottom-sheet scroll bleed, overscroll distortion, and Fabric ghosting across modals and deferred deep-linked `TaskModal` opens until `AppState` is active, bumping Mobile to `v5.11.2` (`bb44cd2`, PR 642).

### Internal

No separate internal commits in this release.

### Database

No migrations in this release.

## 2026-12-31 — MCP v1.1.0

### User-facing

- MCP: Established single-source `MCP_SERVER_VERSION = '1.1.0'` wired to `MCP_SERVER_INFO.version` across `initialize`, `server/discover`, `/.well-known/mcp/server-card.json`, and `/.well-known/mcp`, backfilled `docs/mcp-changelog.md`, and documented independent MCP SemVer rules in `AGENTS.md` (versioning the MCP protocol and metadata features from PRs 533, 612, 614, and 630) (`40716a7`, PR 640).

### Internal

No separate internal commits in this release.

### Database

No migrations in this release.

## 2026-12-31 — no version bump (`c7b8818`)

Shipped without a What's New update.

- Web: Cleared all 304 remaining type-aware Oxlint warnings across `web/` with semantic HTML elements and zero suppressions (PR 4 of 5 for issue 587) (`026bef8`, PR 636).
- CI: Cleared the final 13 widget test Oxlint warnings and enabled `--deny-warnings` in both root and mobile `lint` scripts (PR 5 of 5 closing issue 587) (`c7b8818`, PR 638).

## 2026-12-30 — no version bump (`b905bcd`)

Shipped without a What's New update.

- CI: Patched `ws` DoS advisories via scoped npm overrides (`miniflare`/`@cloudflare/vite-plugin` -> `^8.23.4`, React Native/Metro dev consumers -> `^7.5.16`) (`8f12198`, PR 625).
- CI: Fixed UTC midnight and clock-boundary flakes across Playwright Smart View tests, Google Tasks quota tests, and mobile calendar refresh tests (`6ac1d0e`, PR 627).
- Web: Eliminated an SSR infinite re-render loop in `TodoPageContent` under React Compiler `useMemoCache` on Cloudflare Workers edge SSR and added SSR deep-link tests (`5b49709`, PR 628).
- Shared: Attached opaque sYnID user UUIDs (`event.user = { id }`) to Sentry events across Web, Backend/MCP, and Mobile while scrubbing all PII (`shared/sentry-scrub.ts`) (`7cea0db`, PR 630).
- Docs: Added an Error Monitoring & Diagnostics disclosure section for Sentry and opaque user UUIDs to `/privacy` (`web/app/routes/privacy.tsx`) (`56240d1`, PR 632).
- Docs: Linked sYnX's `/privacy` page and footer/feature surfaces to the full ecosystem sYnVerse Privacy Policy (`https://christran.io/privacy`) (`b905bcd`, PR 634).

## 2026-12-30 — Web v7.9.4 / Mobile v5.11.1

### User-facing

- Web: Fixed PR 615 runtime guard regressions affecting Web and Mobile so `clear_completed` pending delete requests on shared lists are no longer dropped and 409 conflict draft recovery retains server task versions without reminders, bumping Web to `v7.9.4` and Mobile to `v5.11.1` (`24ccf7d`, PR 623).

### Internal

No separate internal commits in this release.

### Database

No migrations in this release.

## 2026-12-30 — Mobile v5.11.0

### User-facing

- Mobile: Unified `CurrentListWidget` and `PinnedListWidget` into `Task List 1` / `Task List 2`, added inline widget list switching (`WidgetListPickerSheet`) backed by multi-list cache snapshots, sped up background widget sync (`withWidgetBackgroundSync.js`), and bumped Mobile to `v5.11.0` (`4b343ec`, PR 621).

### Internal

No separate internal commits in this release.

### Database

No migrations in this release.

## 2026-12-30 — Web v7.9.3

### User-facing

- Web: Added a minimal non-caching PWA service worker (`web/public/sw.js` with `Cache-Control: no-cache` in `web/public/_headers`) and desktop/mobile install manifest screenshots, bumping Web to `v7.9.3` (`a48dd10`, PR 619).

### Internal

No separate internal commits in this release.

### Database

No migrations in this release.

## 2026-12-30 — no version bump (`d59d5e8`)

Shipped without a What's New update.

- Mobile: Cleared all 305 type-aware Oxlint warnings across `mobile/` with zero suppressions (PR 3 of 5 for issue 587) (`d59d5e8`, PR 617).

## 2026-12-29 — no version bump (`f45a1cc`)

Shipped without a What's New update.

- MCP: Added `description`, `websiteUrl`, HTTPS `icons`, and RFC 9728 `resource_name` metadata across `initialize`, Server Card, Manifest, and OAuth Protected Resource responses (`7cb7dee`, PR 612).
- MCP: Added stateless MCP `2026-07-28` (and `2025-11-25`) protocol support with `server/discover`, cache hint TTLs, and portable single-type JSON Schema input definitions (`7f22e7d`, PR 614).
- Backend: Cleared all 333 type-aware Oxlint warnings across `backend/`, `shared/` (synced to `mobile/src/shared/`), and `.github/scripts/` (PR 1 of 5 for issue 587) (`6cef224`, PR 615).
- CI: Cleared all 1,971 type-aware Oxlint warnings across `test/` and `e2e/` with zero suppressions (PR 2 of 5 for issue 587) (`f45a1cc`, PR 616).

## 2026-12-29 — Mobile v5.10.3

### User-facing

- Mobile: Deferred Switch List `New list` modal handoff (`useDeferredNewListRequest.ts`) and removed early `null` return in `ListPickerSheet` to fix Android modal/touch races, bumping Mobile to `v5.10.3` (`4d21ac3`, PR 611).

### Internal

No separate internal commits in this release.

### Database

No migrations in this release.

## 2026-12-29 — Mobile v5.10.2

### User-facing

- Mobile: Made phone `activeTimeInsights` controlled so Lists navigation closes Time Insights, wired the Switch List `New list` modal, and bumped Mobile to `v5.10.2` (`2ef8233`, PR 609).

### Internal

No separate internal commits in this release.

### Database

No migrations in this release.

## 2026-12-29 — Wear OS v1.0.1

### User-facing

No user-facing changes in this release.

### Internal

- Wear OS: Updated `com.google.guava:guava` to `33.8.0-android` in `mobile/wear/build.gradle.kts` to address CVE-2026-102554 (`0571fc0`, PR 605).
- Wear OS: Bumped `WEAR_APP_VERSION` in `shared/wear-version.ts` from `1.0.0` to `1.0.1` to ship the Guava security update and updated Wear unit tests (`f9c06bd`, PR 608).

### Database

No migrations in this release.

## 2026-12-29 — Web v7.9.2 / Mobile v5.10.1

### User-facing

- Mobile: Reduced Google Tasks daily API quota burn (caching OAuth access tokens per isolate, excluding token refreshes from quota, spacing background pulls to 30 minutes), forwarded active mobile tab presses, and hid completed tasks in Mobile Calendar View (`e5c1e18`, PR 603).

### Internal

- Shared: Bumped Web to `v7.9.2` and Mobile to `v5.10.1` and published What's New entries covering PR 603 (`2bc5ff4`, PR 604).

### Database

No migrations in this release.

## 2026-12-29 — Web v7.9.1

### User-facing

- Web: Added automatic stale Vite chunk recovery (`lazyWithRetry.ts` and `RouteErrorBoundary`), replaced a malformed Share List SVG icon in `TaskToolbar`, and bumped Web to `v7.9.1` (`fd302d8`, PR 598).

### Internal

No separate internal commits in this release.

### Database

No migrations in this release.

## 2026-12-29 — Web v7.9.0 / Mobile v5.10.0

### User-facing

- Web: Shipped Web `v7.9.0` and Mobile `v5.10.0`: Web optimistic task/subtask creates with batched loader reads, Web Settings modal revamped into a categorized hub matching Mobile parity, real-time Durable Object WebSocket sync for all server-backed user settings, Mobile MCP integrations settings section, unified Mobile Lists/Tasks hub with header list picker (`ListPickerSheet`), simplified Tasks header and Deadline/List selector modals, single-line task title truncation, and height-measured reorder mode (`e65bcb5`, PR 580).

### Internal

- Included in PR 580: consolidated CI path detection into reusable `.github/workflows/detect-changes.yml`, excluded mobile-only tests from Web CI, added opt-in Maestro UI screenshot capture (`.maestro/capture-ui-screenshots.yaml`), and fixed Maestro tour-and-widget shard teardown.

### Database

No migrations in this release.

## 2026-12-28 — Web v7.8.1 / Mobile v5.9.2 / Wear OS v1.0.0

### User-facing

- Wear OS: Shipped Wear OS `v1.0.0` (extracting `shared/wear-version.ts`, adding immediate background sync, real launcher icon, and `.github/workflows/mobile-wear-preview.yml`), alongside Google Tasks live sync bug fixes and user WebSocket settings broadcasts for Web `v7.8.1` and Mobile `v5.9.2` (`51dbe7a`, PR 571).

### Internal

No separate internal commits in this release.

### Database

No migrations in this release.

## 2026-12-27 — no version bump (`c657aa2`)

Shipped without a What's New update.

- CI: Added `[eas skip]` / `[skip eas]` commit-message guards to `.github/workflows/mobile-android-preview.yml` (`99be64f`, PR 564).
- CI: Replaced root and mobile ESLint configs with shared type-aware Oxlint (`oxlint.config.ts`), oxfmt (`oxfmt.config.ts`), `.editorconfig`, and updated CI and `AGENTS.md` (`20cc6c7`, PR 565).
- CI: Applied repository-wide `oxfmt` formatting (2-space indent, single quotes, trailing commas, `printWidth: 100`, LF) and synced `shared/` to `mobile/src/shared/` (`f8b1e70`, PR 565).
- CI: Recorded the bulk `oxfmt` formatting commit in `.git-blame-ignore-revs` (`60d7d3f`, PR 565).
- CI: Merged PR 565 completing the migration from ESLint to Oxlint and oxfmt (`61fa219`, PR 565).
- Mobile: Restored `TasksScreen` archive/delete fallback callback, enabled `no-explicit-any` in Oxlint, and skipped EAS previews on Renovate devDependency PRs (`4235826`, PR 566).
- CI: Switched `mobile-android-preview.yml` to opt-in triggers gated on numeric SemVer increments in `shared/mobile-version.ts` (`c657aa2`, PR 567).

## 2026-12-27 — Mobile v5.9.1

### User-facing

- Mobile: Replaced background query fetching bindings on `RefreshControl` with local manual-refresh state to stop tab-switch spinners and reset Settings sub-views on tab exit, bumping Mobile to `v5.9.1` (`03bb25f`, PR 563).

### Internal

No separate internal commits in this release.

### Database

No migrations in this release.

## 2026-12-27 — no version bump (`ebd1d53`)

Shipped without a What's New update.

- Shared: Added a repo-wide runtime circular-import test (`test/no-circular-imports.test.ts`) and resolved 5 existing import cycles across backend and shared modules (`026f57e`, PR 560).
- Backend: Batched independent D1 reads and update+select pairs into single `db.batch()` round trips (`backend/services/d1-batch.server.ts`) across API v1 routes and core services (`ebd1d53`, PR 561).

## 2026-12-26 — no version bump (`89d636d`)

Shipped without a What's New update.

- Backend: Refactored backend, API, Durable Objects, and MCP modules (batch 1) to lift CodeScene Code Health scores above 9.0 (`48c26fe`, PR 557).
- Docs: Consolidated all agent rules into a single root `AGENTS.md` and removed legacy `.agents/`, `.antigravity/`, `.claude/`, `.cursor/`, `.gemini/`, and `CLAUDE.md` rule files (`eef9b5a`, PR 559).
- Shared: Refactored shared modules (splitting `deep-link-parse`, `draft-recovery-codec`, `mobile-session-refresh`, `mobile-task-rows`, `native-update-urls`, etc.) to lift CodeScene Code Health scores (`89d636d`, PR 558).

## 2026-12-26 — Web v7.8.0 / Mobile v5.9.0

### User-facing

- Web: Shipped Web `v7.8.0` and Mobile `v5.9.0`: two-way Google Tasks sync alongside device calendar sync (encrypted refresh tokens, pull/push/retry queue, list import and settings), quiet hours scheduling for non-urgent update push notifications, and React Navigation migration on Mobile for Sentry Mobile Vitals (`00a419a`, PR 547).

### Internal

- Included in PR 547: added manual Sentry `mcp.server` span instrumentation (`backend/services/mcp-sentry.server.ts`), ignored expected 4xx React Router route errors in Sentry, uploaded `synx-server` sourcemaps, and resolved CodeScene findings.

### Database

- `backend/migrations/0020_google_tasks_sync.sql`: Added `todos.updated_at` and created `google_connections`, `google_list_links`, `google_task_links`, `google_sync_queue`, and `google_oauth_states` tables (`00a419a`).
- `backend/migrations/0021_scheduled_update_notifications.sql`: Created `scheduled_update_notifications` queue table for quiet-hours update push delivery (`00a419a`).

### Not shipped to users

- Wear OS: Initial Wear OS companion app (`mobile/wear/`) and Data Layer bridge landed in PR 549 (prior to independent Wear OS versioning and public release in Wear OS `v1.0.0`).
- Mobile (iOS): Direct APNs backend service (`backend/services/apns.server.ts`) and iOS update URL hardening landed in PR 553 ahead of an iOS App Store release.

## 2026-12-25 — Web v7.7.0 / Mobile v5.8.0

### User-facing

- Web: Shipped Web `v7.7.0` and Mobile `v5.8.0`: MCP discovery endpoints (SEP-1649 Server Card, SEP-1960 Manifest, Official MCP Registry `server.json` at `1.0.0`), MCP setup UI and OAuth scope/rate-limit/attribution hardening, branded `/download/android` page with OG previews and R2 headers, Mobile inline subtasks under parent tasks with unified controls and search highlighting, and aligned canonical sYnX brand assets across Web and Mobile (`58d4bbb`, PR 528).

### Internal

- Included in PR 528: integrated Sentry v11 error monitoring with PII scrubbing (`shared/sentry-scrub.ts`), release binding, and sourcemap uploads; migrated Workers tests to `@cloudflare/vitest-plugin`; and resolved CodeScene complexity findings.

### Database

- `backend/migrations/0019_list_activity_actor_client_id.sql`: Added `list_activity.actor_client_id` to record verified OAuth/MCP client identifiers (`58d4bbb`).

## 2026-12-24 — MCP v1.0.0

### User-facing

- MCP: Launched the OAuth-protected remote Streamable HTTP MCP server (`v1.0.0` in `MCP_SERVER_INFO`) at `/mcp` with RFC 9728 metadata (`/.well-known/oauth-protected-resource`), 8 `synx_*` tools, `/features#mcp` documentation, and `llms.txt` updates (`efca1be`, PR 527).

### Internal

No separate internal commits in this release.

### Database

No migrations in this release.

## 2026-12-24 — no version bump (`af96149`)

Shipped without a What's New update.

- Mobile: Added an optional 24-hour native time picker override (`SYNX_USE_24H_PICKER`) for users keeping 12-hour reminder labels (later included in Mobile `v5.8.0` What's New) (`af96149`, PR 525).

## 2026-12-24 — Web v7.6.0 / Mobile v5.7.0

### User-facing

- Web: Shipped Web `v7.6.0` and Mobile `v5.7.0`: expanded cross-platform deep link suite and Android App Links routing, natural-language quick-add day-of-month recurrence and `#list` hints, Android voice task capture (`useVoiceQuickAdd`), one-tap quick reminder time chips and OS 24-hour clock detection (`expo-localization`), mobile client-side wishlist OpenGraph unfurl fallback (with `Paste` autofill), and hardened `WidgetsUpdater.kt` (`daf3eda`, PR 521).

### Internal

- Included in PR 521: bumped Expo SDK 58 dependencies to `expo@58.1.5` and replaced polynomial HTML regexes in wishlist unfurling.

### Database

No migrations in this release.

## 2026-12-23 — Mobile v5.6.3

### User-facing

- Mobile: Shortened the OTA update check cooldown and hoisted the What's New modal out of `TasksScreen` into `BottomTabNavigator`, bumping Mobile to `v5.6.3` (`4b3546c`, PR 514).

### Internal

No separate internal commits in this release.

### Database

No migrations in this release.

## 2026-12-22 — no version bump (`d231e23`)

Shipped without a What's New update.

- CI: Added a zero-dependency QR code generator (`mobile/scripts/qrcode.js`) to embed R2 preview APK QR codes directly in PR build comments (`c7d407f`, PR 513).
- CI: Excluded CI and post-publish scripts from `mobile-android-preview.yml` and `mobile-e2e.yml` path filters (`d231e23`, PR 518).

## 2026-12-22 — Mobile v5.6.2

### User-facing

- Mobile: Hid the redundant `Switch lists` header button in `TasksScreen` during tablet two-pane mode, bumping Mobile to `v5.6.2` (`ae0a908`, PR 508).

### Internal

No separate internal commits in this release.

### Database

No migrations in this release.

## 2026-12-22 — no version bump (`83ef44e`)

Shipped without a What's New update.

- CI: Moved the Android preview fingerprint check and OTA publish pipeline from EAS Workflows into `.github/workflows/mobile-android-preview.yml` and `mobile-eas-release-helpers.mjs` (`83ef44e`, PR 510).

## 2026-12-22 — Web v7.5.1

### User-facing

- Web: Decluttered the Web Wishlist Mode toolbar by hiding task-only controls for parity with Mobile, bumping Web to `v7.5.1` (`f71753d`, PR 506).

### Internal

No separate internal commits in this release.

### Database

No migrations in this release.

## 2026-12-22 — Mobile v5.6.1

### User-facing

- Mobile: Added device-local Auto / 24-hour / 12-hour time format preferences and threaded 24-hour clock support into `DateTimePicker` and reminder labels, bumping Mobile to `v5.6.1` (`c50da9b`, PR 502).

### Internal

No separate internal commits in this release.

### Database

No migrations in this release.

## 2026-12-22 — no version bump (`5c0d988`)

Shipped without a What's New update.

- CI: Moved R2 APK upload, update push notifications, and GitHub PR build comments out of EAS Workflows into `.github/workflows/eas-post-publish.yml` and `resolve-eas-release.js` (`5c0d988`, PR 500).

## 2026-12-22 — Web v7.5.0 / Mobile v5.6.0

### User-facing

- Web: Shipped Web `v7.5.0` and Mobile `v5.6.0`: Wishlist Mode with Surprise Mode, guest gift claiming, and SSRF-safe OpenGraph URL autofill across Web, Mobile, and API; per-list notification mute/unmute opt-out for shared editable lists; decluttered mobile web list view above the fold; Lighthouse 12 accessibility/performance and SEO Phase 1 improvements; and Mobile Phase 1 iOS readiness (modal-stacking alert overlay and widget sync guards) (`f2778bd`, PR 488).

### Internal

No separate internal commits in this release.

### Database

- `backend/migrations/0017_shared_list_notifications.sql`: Added `shared_list_access.notifications_muted` for per-list reminder muting (`f2778bd`).
- `backend/migrations/0018_wishlist_mode.sql`: Added wishlist list flags (`is_wishlist`, `hide_claims_from_owner`), gift item metadata/claim columns on `todos`, and `idx_todos_list_claimed_at` (`f2778bd`).

## 2026-12-21 — Web v7.4.2 / Mobile v5.5.3

### User-facing

- Web: Fanned out due reminders on collaborative (`public_edit`) lists to the owner and eligible collaborators across Web and Mobile notification channels with deduplication, bumping Web to `v7.4.2` and Mobile to `v5.5.3` (`a6723ce`, PR 485).

### Internal

No separate internal commits in this release.

### Database

No migrations in this release.

## 2026-12-20 — Mobile v5.5.2

### User-facing

- Mobile: Captured persisted pre-refresh widget snapshot metadata in widget refresh diagnostics and bumped Mobile to `v5.5.2` (`8629b9e`, PR 483).

### Internal

No separate internal commits in this release.

### Database

No migrations in this release.

## 2026-12-19 — Web v7.4.1 / Mobile v5.5.1

### User-facing

- Web: Shipped Web `v7.4.1` and Mobile `v5.5.1`: synced Web Smart View and Time Insights state with `?view=` URL history, added Android hardware Back navigation across Insights/search/tab history, migrated widgets to `openURL` with refresh diagnostics, and added seasonal Christmas default theme (`9adf73b`, PR 480).

### Internal

- Included in PR 480: added Android fingerprint CI check scripts (`mobile-fingerprint-check.mjs`), replaced interpolated `THEME_INIT_SCRIPT` with a static literal, and added Maestro back-navigation and Playwright URL-view-history E2E specs.

### Database

No migrations in this release.

## 2026-12-18 — Web v7.4.0 / Mobile v5.5.0

### User-facing

- Web: Shipped Web `v7.4.0` and Mobile `v5.5.0`: Christmas seasonal theme (snowfall, frosted chrome, festive animations) across Web and Mobile, decluttered Mobile Lists screen with menu rows and collapsible sections, and shared Web unsaved-changes guard with persistent draft recovery (`680c710`, PR 466).

### Internal

- Included in PR 466: skipped Gradle parity rebuild on release-branch native APK cache hits and added `e2e/christmas-theme.spec.ts`.

### Database

No migrations in this release.

## 2026-12-17 — Mobile v5.4.1

### User-facing

- Mobile: Made Smart View task completions optimistic with immediate local open-subtasks prompt detection and expanded checkbox `hitSlop` in `SmartViewPane`, bumping Mobile to `v5.4.1` (`9306ff3`, PR 464).

### Internal

No separate internal commits in this release.

### Database

No migrations in this release.

## 2026-12-17 — Web v7.3.0 / Mobile v5.4.0

### User-facing

- Web: Shipped Web `v7.3.0` and Mobile `v5.4.0`: Selection Mode with floating bulk action bar (`POST /api/v1/todos/batch`), cross-list `Unscheduled` Smart View with inline subtasks, preserved recurring task schedule anchors, in-app `AppAlertModal` replacing system `Alert.alert` dialogs on Mobile, Smart Views open-subtasks prompt fixes, expired-account sign-out notices, Android `/mobile/callback` return button, and cache bypass on account add/switch (`63d10c5`, PR 431).

### Internal

- Included in PR 431: centralized `shared/api-endpoints.ts` with typed `callWebApi` / `callMobileApi` clients and router contract tests, added the mobile 4-pill layout guardrail to docs, and updated versioning rules to tie version bumps to user-facing releases instead of calendar days.

### Database

- `backend/migrations/0016_recurrence_anchor.sql`: Added and backfilled `todos.recurrence_anchor_at` and `task_completions.previous_recurrence_anchor_at` to preserve recurring schedules (`63d10c5`).

## 2026-12-15 — Web v7.2.1 / Mobile v5.3.2

### User-facing

- Web: Fixed HTTP 405 errors when completing tasks in Smart Views on Web and Mobile by switching from `PUT` to `POST /api/v1/todos/:id/completed`, bumping Web to `v7.2.1` and Mobile to `v5.3.2` (`218b95a`, PR 434).

### Internal

No separate internal commits in this release.

### Database

No migrations in this release.

## 2026-12-15 — Mobile v5.3.1

### User-facing

- Mobile: Changed the Smart Views + Insights strip in `ListsScreen` to a 2x2 wrap grid so labels stay single-line on ~360dp phones and two-pane sidebars (`4cfb39c`, PR 433).
- Mobile: Bumped Mobile to `v5.3.1` and aligned the Insights pill icon snug next to its label (`a7ac169`, PR 433).
- Mobile: Merged PR 433 shipping Mobile `v5.3.1` (`8b1beed`, PR 433).

### Internal

- CI: Merged `main` (PR 430 CI updates) into `fix/mobile-smart-views-2x2-grid` (`6bf01d2`, PR 433).

### Database

No migrations in this release.

## 2026-12-15 — no version bump (`0476fff`)

Shipped without a What's New update.

- CI: Split Playwright E2E into `.github/workflows/web-e2e.yml`, hardened cached debug APK repacking and toolchain validation, and switched APK signing to v2/v3 (`3e70e71`, PR 430).
- CI: Merged PR 430 renaming E2E checks and hardening cached debug APK repacking (`0476fff`, PR 430).

## 2026-12-15 — Web v7.2.0 / Mobile v5.3.0

### User-facing

- Mobile: Added the CSV completion log export helper (`mobile/src/utils/exportCompletions.ts`) (`eece1f8`, PR 418).
- Mobile: Wired CSV completion log export via the native Share Sheet into `TasksSettingsSection` (`b38082f`, PR 418).
- Mobile: Merged PR 418 adding Mobile CSV completion log export (`8929ebf`, PR 418).
- Mobile: Exposed offline outbox queue status and a manual retry hook (`useOfflineQueueStatus`) (`d2a1b64`, PR 419).
- Mobile: Added `OfflineQueueBanner` to `TasksScreen` and `ListsScreen` (`8b3b6a2`, PR 419).
- Mobile: Merged PR 419 adding Mobile offline queue status indicator and manual retry (`ae3f148`, PR 419).
- Web: Added the reusable `useKeyboardShortcuts` hook for global Web keyboard shortcuts (`356d212`, PR 420).
- Web: Added `KeyboardShortcutsModal` cheat sheet and wired global keyboard shortcuts across `TodoPage`, calendar, and toolbar (`f7dd17b`, PR 420).
- Web: Merged PR 420 adding Web global keyboard shortcuts and cheat sheet (`43d5a89`, PR 420).
- Web: Added a `Move to list` selector in `EditTaskModal`, list actions, and Guest Mode (`8ab3ba2`, PR 421).
- Mobile: Added a `Move to list` picker in `TaskModal` with cache reconciliation (`dd4d9d6`, PR 421).
- Web: Merged PR 421 supporting moving tasks between lists across API, Web, and Mobile (`6567a30`, PR 421).
- Mobile: Hardened CSV export unmount guards, validation, and share toast feedback (`bf7129c`, PR 422).
- Mobile: Hydrated offline outbox status on launch and gated offline retry state (`71358fc`, PR 422).
- Web: Added `?` shortcut toggle, stable listener ref, and guarded `preventDefault` for global shortcuts (`bdbdaeb`, PR 422).
- Web: Merged PR 422 addressing review findings from PRs 418–421 (`00f2da1`, PR 422).
- Web: Added `Cmd/Ctrl+K` `GlobalSearchModal` quick switcher and cross-list task search (`09f677d`, PR 423).
- Mobile: Added cross-list search bar and `GlobalSearchResults` component in `ListsScreen` (`f246284`, PR 423).
- Mobile: Wired the `GlobalSearchResults` query and search bar state in `ListsScreen` (`4737737`, PR 423).
- Web: Merged PR 423 adding cross-list global search on Web and Mobile (`6c313d8`, PR 423).
- Web: Added cross-list Smart Views (`Today`, `Overdue`, `Upcoming`) in the Web Sidebar and `SmartViewPanel` (`399c4bc`, PR 424).
- Mobile: Added the Smart Views strip and `SmartViewPane` in `ListsScreen` and two-pane layout (`8cf9dc9`, PR 424).
- Web: Merged PR 424 adding cross-list Smart Views on Web and Mobile (`6cc8c44`, PR 424).
- Web: Polished Smart Views timer updates, midnight rollover, and mobile list filters (`033985c`, PR 425).
- Web: Merged PR 425 with final polish for Web `v7.2.0` and Mobile `v5.3.0` (`5f2da09`, PR 425).
- Web: Added Time Tracking & Focus Insights (`/api/v1/stats/time`, `TimeInsightsPane`, `StickyActiveTimerBar`, `ForgottenTimerModal`, and duration editing) across Web, Mobile, and API (`08db109`, PR 426).
- Web: Added one-tap overdue task triage (`POST /api/v1/todos/reschedule-overdue`) and Today missed-reminder amber cues across Web and Mobile (`3cee288`, PR 427).
- Web: Merged release PR 417 shipping Web `v7.2.0` and Mobile `v5.3.0` (`a50e0dd`, PR 417).

### Internal

- Shared: Cut the `release/v7.2.0-mobile-v5.3.0` branch and bumped Web to `v7.2.0` and Mobile to `v5.3.0` (`fd8beb3`, PR 417).
- Mobile: Added unit and component tests for CSV completion log export (`test/mobile-csv-export.test.ts`) (`14ede7d`, PR 418).
- Mobile: Added unit tests for `OfflineQueueBanner` and hardened hook mocks (`65583a3`, PR 419).
- Web: Added unit tests for global keyboard shortcuts (`test/web-keyboard-shortcuts.test.ts`) (`6d84497`, PR 420).
- Backend: Added backend support for moving tasks between lists in `PUT /api/v1/todos/:id` and `TodoManager` (`c89fb5a`, PR 421).
- Backend: Added backend and mobile tests for moving tasks between lists (`932789b`, PR 421).
- Backend: Hardened move-task-between-lists revision checks, subtask/archive guards, and mobile query invalidation (`2ab27a9`, PR 422).
- Backend: Added `GET /api/v1/todos?scope=all` and shared cross-list search helpers (`shared/global-search.ts`) (`2c80e59`, PR 423).
- Backend: Added cross-list global search tests across API, Web, and Mobile (`944ac30`, PR 423).
- Web: Resolved React Compiler lint rules in `GlobalSearchModal` and `TodoPage` (`95154ab`, PR 423).
- Web: Addressed PR 423 code review findings across Web and Mobile global search (`3dbde52`, PR 423).
- Shared: Added timezone-accurate Smart View aggregation helpers (`shared/smart-views.ts`) (`1b6c20b`, PR 424).
- Shared: Added Smart Views unit and component tests for Shared, Web, and Mobile (`feb4e8a`, PR 424).
- CI: Mocked SmartView imports in OTA tests and disambiguated the `Today` button in Playwright E2E (`397d5cd`, PR 424).
- Backend: Checked destination edit permissions before archive state on task moves and reset the `task` URL parameter (`f9a9fe9`, PR 425).
- Docs: Updated Web `v7.2.0` and Mobile `v5.3.0` What's New entries for the full release scope (`b097190`, PR 425).

### Database

No migrations in this release.

## 2026-12-14 — no version bump (`67534fc`)

Shipped without a What's New update.

- CI: Removed `.github/dependabot.yml` after migrating to Renovate and relaxed React Compiler patch-version pin tests (`ccd872c`, PR 407).
- Web: Updated web devDependencies (`@babel/preset-typescript` `7.29.17`, `autoprefixer` `10.7.1`, `tailwindcss` `3.4.19`) (`c60ca1a`, PR 402).
- CI: Updated `.nvmrc` Node.js version to `v26` (`54903ce`, PR 405).
- CI: Updated GitHub Actions majors (`actions/upload-artifact@v7`, `actions/setup-java@v6`, `actions/cache/restore@v6`, `gradle/actions/setup-gradle@v6`) and CI Node version to `26` (`a3ca8ba`, PR 404).
- Mobile: Auto-synced `MOBILE_LATEST_*` Worker secrets on EAS builds, added SemVer fallback for optional native updates, and polished Check for Updates feedback (`5b98247`, PR 412).
- CI: Pruned 8 orphaned root `package.json` overrides and removed unused `vite-tsconfig-paths` from `web/package.json` (`2d4e4c1`, PR 415).
- CI: Locked `@babel/core` and `eslint` in Renovate's mobile SDK 58 safety rule and gated major and `0.x` minor updates behind the Dependency Dashboard (`94e4f17`, PR 414).
- CI: Added Playwright E2E coverage (`e2e/v7-1-ux-and-drafts.spec.ts`) for v7.1.0/v7.1.1 focus shortcuts, list dialogs, draft badges, and sign-out warnings (`69b2667`, PR 416).
- Backend: Updated backend dependencies (`jose` `^6.0.0`, `@cloudflare/workers-types` `^5.0.0`) (`67534fc`, PR 410).

## 2026-12-14 — Mobile v5.2.0

### User-facing

- Mobile: Shipped Mobile `v5.2.0`: Today's Agenda home screen widget, adaptive two-pane tablet/foldable layouts with hinge posture support and tablet rotation, optional biometric/device-credential App Lock (`AppLockGate`), `expo-network` real-time connectivity listener for instant offline/online sync, one-tap clipboard copy with inline `Copied!` feedback, and bundled `expo-file-system` / `expo-sharing` for upcoming exports (`abb5414`, PR 369).

### Internal

- Included in PR 369: extracted per-section hooks for SettingsScreen, replaced `?raw` source-regex UI tests across Web and Mobile with rendered tree assertions (batches 1–4b), eliminated Vitest stderr noise, and added Maestro tests for clipboard copy and App Lock.

### Database

No migrations in this release.

## 2026-12-13 — Web v7.1.1

### User-facing

- Web: Wrapped the Create List modal in a `<form onSubmit>` handler so pressing Enter submits the form and preserves the selected preset or custom category, bumping Web to `v7.1.1` (`cb4ae47`, PR 368).

### Internal

No separate internal commits in this release.

### Database

No migrations in this release.

## 2026-12-12 — Web v7.1.0 / Mobile v5.1.0

### User-facing

- Web: Shipped Web `v7.1.0` and Mobile `v5.1.0`: unsaved draft indicator badges across lists on Web and Mobile, smarter field focus and keyboard dismissal, reorganized Mobile Settings section hub (with tab re-tap reset and dirty-state guard), per-account pinned widget persistence, inline `Complete all` / `Keep subtasks` / `Cancel` notification actions, and Cloudflare R2 hosting for Android preview APKs (`r2-apk-storage.js`) (`4d422e3`, PR 358).

### Internal

No separate internal commits in this release.

### Database

No migrations in this release.

## 2026-12-11 — Mobile v5.0.1

### User-facing

- Mobile: Expanded the Mobile What's New modal height to ~80% of usable viewport height with symmetric safe-area margins, bumping Mobile to `v5.0.1` (`d2fc30c`, PR 354).
- Mobile: Returned HTTP 401 (instead of 403) on invalid/expired bearer tokens for private lists and prevented transient auth or storage errors from unpinning Android widgets (`618b87f`, PR 356).

### Internal

No separate internal commits in this release.

### Database

No migrations in this release.

## 2026-12-10 — no version bump (`672a561`)

Shipped without a What's New update.

- Backend: Added a shared `parseJsonBody` request validation helper (`backend/services/request-body.server.ts`) and migrated `/api/v1/*` routes to use it (`672a561`, PR 352).

## 2026-12-10 — Web v7.0.0 / Mobile v5.0.0

### User-facing

- Web: Shipped Web `v7.0.0` and Mobile `v5.0.0` real-time sync release: Cloudflare Durable Objects (`ListSyncDO`) live WebSocket sync across devices, two-tier throttled silent FCM background sync on Android, unified Mobile offline outbox with causal ordering, atomic modal saves with HTTP 409 conflict draft recovery (`Reopen` toast) and sign-out draft warning, and atomic Mobile account switching (`532f195`, PR 320).

### Internal

- Included in PR 320: parallel Maestro Android E2E shards with fingerprint-cached debug APK repacking (`mobile-native-key.mjs`, `repack-debug-apk.mjs`, `verify-apk-parity.mjs`), always-reporting gate job, WebSocket session-revocation hardening, and ESLint Node-globals fixes for `.github/scripts`.

### Database

No migrations in this release.

## 2026-12-08 — no version bump (`5464cf2`)

Shipped without a What's New update.

- Backend: Implemented Stage 1a sync concurrency (`todos.version`, `lists.revision`, field-level merge, and `device_tokens.device_id`) across API routes and `TodoManager` (`5464cf2`, PR 317).

### Database

- `backend/migrations/0015_sync_concurrency_and_device_id.sql`: Added `todos.version`, `lists.revision`, `device_tokens.device_id`, and `idx_device_tokens_user_device` (`5464cf2`).

## 2026-12-06 — Mobile v4.2.0

### User-facing

- Mobile: Added OTA and native update push notifications (`POST /api/v1/mobile/update-notify`, `notify-mobile-update.js`), a skippable update toast, and a Settings update badge, bumping Mobile to `v4.2.0` (`a1c8a36`, PR 314).

### Internal

No separate internal commits in this release.

### Database

- `backend/migrations/0014_device_token_build_metadata.sql`: Added `channel`, `runtime_version`, `app_version`, `build_version`, and a channel/platform index to `device_tokens` (`a1c8a36`).

## 2026-12-05 — no version bump (`caef82d`)

Shipped without a What's New update.

- CI: Resolved public EAS APK artifact URLs via `eas build:view --json` so PR comments and QR codes link directly to the `.apk` download (`caef82d`, PR 312).

## 2026-12-04 — no version bump (`5dfb9f2`)

Shipped without a What's New update.

- CI: Hardened GitHub App private key PEM parsing in `mobile/scripts/post-build-comment.js` (single-line, CRLF, base64, and EAS file-path keys) (`5dfb9f2`, PR 311).

## 2026-12-04 — Web v6.1.0 / Mobile v4.1.0

### User-facing

- Web: Shipped Web `v6.1.0` and Mobile `v4.1.0` (and retroactively recorded Mobile `v4.0.1`): multi-account switcher across Web (server-side account vault) and Mobile (simultaneous per-account push registration), bi-weekly and custom recurrence intervals, Smart Quick Add priority words and hints, Web task details modal and simplified task rows with clickable badges/`•••` menu, outside-tap modal dismiss with unsaved-changes prompts, selective browser guest-list import on sign-in, first-launch Mobile welcome tour, full-screen blocking native update gate (HTTP 426), reliable Mobile drag-handle reordering, instant optimistic UI with tap-time haptics, server-checked widget/reminder completion, dangling-subtask prevention, and repeat double-advance protection (`02f7410`, PR 289).

### Internal

- Included in PR 289: replaced 400 ms storage polling for What's New dismissal with a completion event, preserved cold-start widget check-offs with explicit unpinned-widget sentinels, and expanded Maestro flows (`account-switcher.yaml`, `welcome-tour.yaml`).

### Database

- `backend/migrations/0013_multi_account_support.sql`: Created `web_account_slots` table and rebuilt `device_tokens` with `UNIQUE(user_id, token)` so multiple accounts can share a device push token (`02f7410`).

## 2026-12-02 — no version bump (`4c376ed`)

Shipped without a What's New update.

- CI: Changed `expo-doctor` in `ci.yml` to emit a GitHub Actions warning rather than failing the Mobile check (`4c376ed`, PR 288).

## 2026-12-01 — no version bump (`b631320`)

Shipped without a What's New update.

- CI: Added `.github/renovate.json5` locking Expo-managed mobile packages, holding TypeScript on 6.x, grouping updates, and enabling low-risk automerge (`28ea444`, PR 273).
- Mobile: Prompted before completing open subtasks from home screen widgets and reminder notifications (`taskCompleteRequests.ts`; shipped OTA without an immediate version bump and later recorded retroactively as Mobile `v4.0.1` in PR 289) (`b631320`, PR 274).

## 2026-12-01 — Web v6.0.0 / Mobile v4.0.0

### User-facing

- Web: Shipped Web `v6.0.0` and Mobile `v4.0.0`: Smart Quick Add natural-language parser (`chrono-node`), task Start/Stop timers with completion history/stats and CSV export, duration quick-pick toast and repeat undo, synced custom manual task sort order (Web Move Up/Down & Mobile drag-to-reorder), per-user archived lists with archive suggestions, configurable default snooze duration, private list activity logs, and Android widget accidental check-off/Undo protections (`fb39ef5`, PR 249).

### Internal

- Included in PR 249: split the repository into npm workspaces (`web/`, `backend/`, `mobile/`, `shared/`), moved `migrations/` to `backend/migrations/`, bumped TypeScript to `6.0.3`, moved auth checks into React Router `authMiddleware`, adopted type-safe `href()`, added bundle verification for React Compiler, added ES256 JWKS hardening and D1 session revocation (`auth_sessions`), aligned Expo SDK `58.1.0`, added GitHub App JWT comments for EAS, and added the Maestro Android E2E workflow with SHA-256 checksum verification.

### Database

- `backend/migrations/0008_time_tracking.sql`: Added `todos.started_at`, `todos.started_by`, and `task_completions` history table with `op_id` idempotency and indexes (`fb39ef5`).
- `backend/migrations/0009_auth_sessions.sql`: Created `auth_sessions` and `auth_session_tokens` tables for web and mobile session revocation (`fb39ef5`).
- `backend/migrations/0010_list_archives.sql`: Created per-user `list_archives` table and `user_settings.archive_suggestions_enabled` (`fb39ef5`).
- `backend/migrations/0011_task_sort_order.sql`: Added and backfilled `todos.sort_order` with composite sort index (`fb39ef5`).
- `backend/migrations/0012_snooze_minutes.sql`: Added `user_settings.snooze_minutes` (`fb39ef5`).

## 2026-11-16 — Web v5.7.0

### User-facing

- Web: Shipped Web `v5.7.0` batch release: parent-task open-subtasks completion prompt (`SubtaskCompletionModal`), React 19 `useOptimistic` with rollback safeguards, React Compiler 1.0 in Vite build, reusable `RouteErrorBoundary` across all routes (masking internal framework errors), `_index` `?redirectTo=` access validation, and Playwright hydration race fixes (`f8f46d4`, PR 229).

### Internal

No separate internal commits in this release.

### Database

No migrations in this release.

## 2026-11-14 — no version bump (`71e61db`)

Shipped without a What's New update.

- Shared: Raised `DEFAULT_NATIVE_UPDATE_CONFIG` minimum and latest build version floor to build `30` (`3.9.0`) (`793f9b9`, PR 218).
- Mobile: Bumped 5 mobile production dependencies (`@tanstack/react-query*`, `lucide-react-native`, etc.) (`71e61db`, PR 220).

## 2026-11-14 — Mobile v3.9.0

### User-facing

- Mobile: Shipped Mobile `v3.9.0` batch release: Complete and 10-minute Snooze reminder notification actions (preserving repeating schedules), drag-and-drop task priority reordering, open-subtasks completion/promotion prompt, foreground resume list/draft preservation, hardened calendar soft-ask cooldown, standardized optimistic rollback safeguards, and React Compiler enabled via Expo experiments (`12c804f`, PR 217).

### Internal

No separate internal commits in this release.

### Database

No migrations in this release.

## 2026-11-13 — Mobile v3.8.0

### User-facing

- Mobile: Added native update detection (`/api/v1/mobile/version`, `/download/android`, `NativeUpdateBanner`, Settings indicator) to alert users when a new binary build is required, bumping Mobile to `v3.8.0` (`f2cb2ef`, PR 205).

### Internal

No separate internal commits in this release.

### Database

No migrations in this release.

## 2026-11-10 — Web v5.6.5 / Mobile v3.7.2

### User-facing

- Web: Rendered `TodoPage` directly on `/` after `/callback` 302 redirect, moved shared list links to `/list/:id`, and removed `/<uuid>` App Link matching from `mobile/app.json`, bumping Web to `v5.6.5` and Mobile to `v3.7.2` (`75b1a56`, PR 199).

### Internal

No separate internal commits in this release.

### Database

No migrations in this release.

## 2026-11-10 — Web v5.6.4

### User-facing

- Web: Used an HTML landing page on `/callback` (`app/auth-landing.server.ts`) and documented redirect behavior (`docs/auth-redirect-behavior.md`) to prevent Android App Links from intercepting web sign-in, bumping Web to `v5.6.4` (`ac211b5`, PR 194).
- Web: Removed the default React export from `callback.tsx` so React Router serves the auth landing HTML response directly as a resource route (`2fa5a51`, PR 195).

### Internal

No separate internal commits in this release.

### Database

No migrations in this release.

## 2026-11-09 — no version bump (`4bb84be`)

Shipped without a What's New update.

- CI: Switched `ci.yml` to run on pull requests only to avoid redundant post-merge runs on `main` (`07b841c`, PR 191).
- Mobile: Added compact due dates alongside reminder times in Android home screen widget snapshots (`4bb84be`, PR 192).

## 2026-11-09 — Mobile v3.7.1

### User-facing

- Mobile: Fixed system theme sunrise/sunset transitions (`AppState` + `Appearance` listeners), list card border styling, and list options/edit/share modals (`EditListModal`, `ShareListModal`), bumping Mobile to `v3.7.1` (`cdf8793`, PR 185).

### Internal

No separate internal commits in this release.

### Database

No migrations in this release.

## 2026-11-08 — Mobile v3.7.0

### User-facing

- Mobile: Redesigned task and subtask editing on `TasksScreen` (`ListOptionsModal`, `SubtaskEditModal`, on-demand search icon, header edit pencil), bumping Mobile to `v3.7.0` (`69e2a45`, PR 179).
- Mobile: Installed `expo-application` to resolve the native binary version and build number from the OS runtime instead of hardcoded fallbacks (`c98f329`, PR 188).

### Internal

- CI: Added fingerprint-gated conditional EAS workflow logic to publish OTA updates vs build a new preview APK (`33684c6`, PR 183).
- CI: Added empty-string fallbacks for skipped EAS workflow job outputs in the PR comment step (`2686a3c`, PR 186).
- Mobile: Bumped 4 `@tanstack/react-query` mobile dependencies (`[eas skip]`) (`108f2e6`, PR 177).
- CI: Updated `dorny/paths-filter` rules in `ci.yml` so mobile-only PRs skip Web and Playwright E2E checks (`88e35d9`, PR 190).

### Database

No migrations in this release.

## 2026-11-08 — no version bump (`4cf7f1a`)

Shipped without a What's New update.

- CI: Configured distinct Dependabot prefixes, groups, and labels for web and mobile ecosystems and dropped the obsolete `turbo-stream` ignore rule (`4cf7f1a`, PR 175).

## 2026-11-07 — no version bump (`905ac2f`)

Shipped without a What's New update.

- CI: Bumped 4 web production dependencies (`isbot`, `react`, `react-dom`, `valibot`) (`8ead621`, PR 163).
- Mobile: Bumped 4 mobile production dependencies (`@tanstack/react-query*` and related packages) (`905ac2f`, PR 164).

## 2026-11-07 — Web v5.6.3

### User-facing

- Web: Streamed deferred loader data (activity log, pending delete queues, provider profile) via `Await`/`Suspense`, switched sidebar navigation to prefetched `<Link>`s, and renumbered Web `v6.0.0–v6.0.2` to `v5.6.0–v5.6.2` while bumping Web to `v5.6.3` (`a7298cf`, PR 173).

### Internal

No separate internal commits in this release.

### Database

No migrations in this release.

## 2026-11-07 — Web v6.0.2 / Mobile v3.6.0

### User-facing

- Web: Upgraded the web app from Remix `2.17` to React Router `8.5.1` on Vite `8.3.6` and `@cloudflare/vite-plugin`, initially bumping Web to `v6.0.0` (later renumbered to `v5.6.0–v5.6.2` in PR 173) (`600e410`, PR 145).
- Mobile: Used dynamic bottom safe-area inset padding on the Mobile Settings screen and bumped Mobile to `v3.5.1` (`96aa193`, PR 147).
- Web: Prevented task pickers from clipping inside scroll containers via `FloatingPopover`, bumping Web to `v6.0.1` (`54cf11e`, PR 150).
- Mobile: Raised mobile bottom-sheet actions above the Android system navigation bar (`f8b4745`, PR 148).
- Web: Prevented the duration picker popover from overflowing narrow screens (`ee2762d`, PR 151).
- Mobile: Persisted push notification opt-out and synchronized revoked OS permissions, bumping Mobile to `v3.5.2` (`4218660`, PR 149).
- Web: Made list categories optional and allowed clearing them across Web, API, and Mobile, bumping Web to `v6.0.2` (`bb9bd22`, PR 152).
- Mobile: Displayed reminder dates on the Tasks screen and added a calendar-access soft-ask prompt (`CalendarAccessSoftAsk`) (`7a34f50`, PR 154).
- Mobile: Redesigned the Lists screen (`ListRow`) and hid completed tasks from list previews, bumping Mobile to `v3.6.0` (`2bd791b`, PR 155).
- Mobile: Implemented `expo-updates` for over-the-air JavaScript and asset updates with rollback handling and EAS workflow integration (`4f11bea`, PR 162).
- Web: Merged PR 145 (`chore/web-react-router-8`) delivering React Router 8.5.1 and all consolidated Web (`v6.0.2`) and Mobile (`v3.6.0`) sub-PRs (`ef215ef`, PR 145).

### Internal

- CI: Added the `deploy:preview` npm script for Cloudflare Workers Builds (`b0dc097`, PR 145).
- CI: Merged `main` (Playwright UI suite) into `chore/web-react-router-8` (`b5596d2`, PR 145).
- CI: Merged `main` (OTA architecture docs) into `chore/web-react-router-8` (`3c61973`, PR 145).

### Database

No migrations in this release.

## 2026-11-07 — no version bump (`f62e917`)

Shipped without a What's New update.

- Docs: Added the `expo-updates` OTA architecture and implementation plan (`docs/mobile-ota-updates.md`) (`f62e917`, PR 160).

## 2026-11-06 — no version bump (`49df6cf`)

Shipped without a What's New update.

- CI: Expanded the Playwright E2E suite to cover signed-in auth/profile, shared lists, and broader guest flows using a loopback-only `ALLOW_DEV_TEST_AUTH` bypass (`49df6cf`, PR 153).

## 2026-11-04 — no version bump (`502955f`)

Shipped without a What's New update.

- CI: Added Playwright E2E smoke tests (`e2e/playwright.config.ts`, `e2e/list-page.spec.ts`) and wired them into GitHub Actions CI (`502955f`, PR 144).

## 2026-11-03 — Web v5.5.1

### User-facing

- Web: Extracted list-page hooks and section components (`TodoPage`, `Sidebar`, `TaskToolbar`, modals) and restored the header underline under the list title, bumping Web to `v5.5.1` (`c8b3b94`, PR 129).
- Web: Counted subtasks in list progress rings across Web and Mobile widgets (`countTaskProgress`), shared preset list categories, and updated Expo SDK 58 patch packages (`0aa597a`, PR 137).

### Internal

- Web: Split the list route loader and 16 action intents out of `app/routes/$id.tsx` into `app/features/list/` modules with dispatch tests (`02a2fef`, PR 127).
- Web: Extracted list-page leaf components, formatting helpers, and calendar modals (`EditTaskModal`, `QuickAddTaskModal`) into separate files (`db0ee71`, PR 128).

### Database

No migrations in this release.

## 2026-11-02 — Web v5.5.0 / Mobile v3.5.0

### User-facing

- Web: Recorded task creators (`todos.created_by`) so collaborators on Collaborative lists can delete tasks they created without owner approval, bumping Web to `v5.5.0` and Mobile to `v3.5.0` (`f517939`, PR 119).
- Mobile: Shared all 8 SMS carriers in `shared/phone-carriers.ts` and replaced mobile's 3-chip selector with `PhoneCarrierPickerModal` (`e4fa9bb`, PR 120).
- Mobile: Added task sorting choices on Mobile and unified Web/Mobile sort logic via `shared/task-sort.ts` (`bccfe10`, PR 121).
- Web: Added a collapsible `Completed` section at the bottom of task and subtask lists across Web and Mobile (`b61c849`, PR 123).
- Mobile: Updated Android widgets to follow each list's task sort order and re-sync when sort changes (`8910e82`, PR 125).
- Mobile: Added a deep-link action to switch the Pinned List widget's target list directly from the widget (`528aa42`, PR 126).

### Internal

- Mobile: Extracted `TaskRow` and `useTaskMutations` out of `TasksScreen` with no behavior change (`b913638`, PR 122).

### Database

- `migrations/0007_todo_created_by.sql`: Added `todos.created_by` to track which signed-in user created a task (`f517939`).

## 2026-11-01 — Web v5.4.3

### User-facing

- Web: Filtered list search results to show only matching subtasks with highlighted match text and bumped Web to `v5.4.3` (`80982ad`, PR 117).

### Internal

No separate internal commits in this release.

### Database

No migrations in this release.

## 2026-10-31 — no version bump (`2b2e7d2`)

Shipped without a What's New update.

- Mobile: Bumped `axios` (`1.21.0`) and `lucide-react-native` in `mobile/` (`f6bfcef`, PR 82).
- Mobile: Bumped `follow-redirects` from `1.16.1` to `1.16.2` in `mobile/package-lock.json` (`6480a89`, PR 88).
- CI: Upgraded Wrangler to `4.156` and added Cloudflare Worker Previews with a dedicated `synx-preview` D1 database (`wrangler.preview-migrations.jsonc`) (`c0580da`, PR 114).
- CI: Renamed the Cloudflare Worker from `to-do-list` to `synx` in `wrangler.jsonc` and `README.md` (`2fbd54a`, PR 116).
- CI: Served Worker Previews on `workers.dev` (isolated from `.christran.io` cookies) (`2b2e7d2`, PR 115).

## 2026-10-31 — Web v5.4.2 / Mobile v3.4.2

### User-facing

- Web: Fixed recurring task check-off activity logging, preserved guest task durations, and enforced view-only shared lists for guests, bumping Web to `v5.4.2` and Mobile to `v3.4.2` (`d5e1cd0`, PR 89).

### Internal

No separate internal commits in this release.

### Database

No migrations in this release.

## 2026-10-31 — no version bump (`a5c6e8c`)

Shipped without a What's New update.

- Mobile: Bumped Expo SDK 58 patch versions (`expo`, `@expo/ui`, `expo-widgets`, `expo-background-task`, `expo-task-manager`, `react-native-screens`) for `expo-doctor` (`a5c6e8c`, PR 83).

## 2026-10-30 — no version bump (`568866c`)

Shipped without a What's New update.

- CI: Dropped the `turbo-stream` v3 override that broke Remix single-fetch serialization (`e480078`, PR 81).
- Mobile: Bumped `lucide-react-native` from `1.27.0` to `1.62.0` (`568866c`, PR 80).

## 2026-10-29 — no version bump (`8ad55c1`)

Shipped without a What's New update.

- CI: Remediated critical and high Dependabot alerts by bumping Vite (`6.4.5`), Vitest (`4.1.12`), `@remix-run/dev` (`2.17.5`), and adding transitive overrides (`ws`, `body-parser`, `tar`, `sharp`, etc.) (`c963991`, PR 78).
- CI: Remediated moderate security alerts with root overrides (`react-router`, `@babel/core`, `@humanfs/node`) and consolidated mobile dependency bumps (`@tanstack/react-query`, etc.) (`8ad55c1`, PR 79).

## 2026-10-29 — Web v5.4.1 / Mobile v3.4.1

### User-facing

- Web: Merged PR 71 (`prepare-public-visibility`) shipping Web `v5.4.1` and Mobile `v3.4.1` with per-user reminder ownership, security headers, mobile sign-out cleanup, and public repository hardening (`928c7b8`, PR 71).

### Internal

- Docs: Untracked local Graphify temporary and cache files from git (`3cc08cb`, PR 71).
- Backend: Prepared sYnX for public repository visibility with `LICENSE`, `SECURITY.md`, `.dev.vars.example`, reminder ownership (`todos.reminder_user_id`), security headers, mobile sign-out cleanup, and zero-warning lint (`0bc092b`, PR 71).
- Docs: Updated Graphify knowledge graph artifacts for the public-visibility branch (`75e2806`, PR 71).
- Docs: Corrected the supported Web version (`5.x`) in `SECURITY.md` and the header date comment in migration `0006` (`c9fdbaa`, PR 71).
- Backend: Extracted `app/guest-migration.ts` and shared phone-settings limits and added unit tests for subtask parent checks, guest remapping, and settings length limits (`46f0094`, PR 71).
- Backend: Extracted `canEditReminderText`, `applySecurityHeaders`, `finalizeWorkerResponse`, `getDueReminderRecipients`, and `clearSignedOutDeviceData` with unit tests (`4561d91`, PR 71).
- Mobile: Loaded `signOutCleanup` dynamically in `test/mobile-sign-out-cleanup.test.ts` so root typecheck does not pull in mobile widget components (`b847da5`, PR 71).
- CI: Split `.github/workflows/ci.yml` into path-filtered parallel Web and Mobile jobs (`6483290`, PR 71).
- Backend: Addressed PR 71 review feedback: ungrouped mobile Dependabot updates, renamed root package to `synx`, retried mobile query cache cleanup on sign-out, and narrowed device registration error handling (`4ced2b0`, PR 71).
- Shared: Bumped Web to `v5.4.1` and Mobile to `v3.4.1` and moved PR 71 changelog entries into those versions (`63f74ff`, PR 71).
- Docs: Updated `v5.4.1` and `v3.4.1` What's New entry dates to `2026-10-30` (`a44a19d`, PR 71).

### Database

- `migrations/0006_reminder_user_id.sql`: Added `todos.reminder_user_id` so task reminders route to the signed-in user who set them (`0bc092b`).

## 2026-10-29 — Web v5.4.0 / Mobile v3.4.0

### User-facing

- Web: Fetched sign-in provider photos and suggested display names from sYnID `/userinfo` (`app/provider-profile.server.ts`, `ProfileAvatar`) across Web and Mobile, bumping Web to `v5.4.0` and Mobile to `v3.4.0` (`fad0ebe`, PR 68).
- Web: Required list-owner approval for collaborator/guest deletes on collaborative lists (`pending_delete_requests`) and added a 90-day shared-list activity log (`list_activity`) (`8254bca`, PR 70).

### Internal

No separate internal commits in this release.

### Database

- `migrations/0003_provider_profile.sql`: Added `avatar_url`, `suggested_display_name`, `display_name_suggestion_dismissed`, and `provider_profile_synced_at` to `user_settings` (`fad0ebe`).
- `migrations/0004_pending_delete_requests.sql`: Created `pending_delete_requests` table and indexes for owner delete approval (`8254bca`).
- `migrations/0005_list_activity.sql`: Created `list_activity` table and indexes for collaborative list audit history (`8254bca`).

## 2026-10-29 — no version bump (`7afaf16`)

Shipped without a What's New update.

- CI: Added npm `overrides` for vulnerable transitive `qs`, `undici`, and `postcss-selector-parser` versions (`7afaf16`, PR 66).

## 2026-10-28 — no version bump (`2dbaf1f`)

Shipped without a What's New update.

- Web: Cleared `react-hooks` lint warnings on Web by moving `localStorage` state to `useSyncExternalStore` (`app/client-storage.ts`) and using effect events (`38bbb19`, PR 62).
- CI: Added Expo ESLint (`mobile/eslint.config.js`) to the Mobile CI job and fixed JSX apostrophe lint errors (`afb46fe`, PR 63).
- Mobile: Cleared all remaining mobile ESLint warnings and enforced zero-warning lint in CI (`08887e0`, PR 64).
- Backend: Restricted guest writes on shared lists (blocking guest list creation/reminders, enforcing app-minted guest IDs, rate limits, and length caps) and cleaned up leftover D1 guest lists (`bd1883e`, PR 65).
- Web: Displayed both display name and email in the Web side-menu profile block (`app/profile-label.ts`) (`2dbaf1f`, PR 67).

### Database

- `migrations/0002_remove_guest_lists.sql`: Deleted legacy guest-owned lists, todos, and `shared_list_access` rows from D1 (`bd1883e`).

## 2026-10-27 — Web v5.3.1 / Mobile v3.3.3

### User-facing

- Mobile: Unregistered push tokens on every sign-out (even with expired sessions) and pruned tokens rejected by FCM, bumping Web to `v5.3.1` and Mobile to `v3.3.3` (`7794e6c`, PR 58).
- Web: Fixed Light Pastel theme contrast, prevented narrow-screen task truncation, pinned Node 22 (`.nvmrc`), and added Android App Links tests (`3960ce8`, PR 60).

### Internal

- Backend: Moved the D1 schema from `schema.sql` to numbered Wrangler migrations starting with `0000_baseline.sql`, added `test/apply-migrations.ts`, and refreshed `README.md` screenshots (`b3b0b60`, PR 59).
- Backend: Removed runtime `ALTER TABLE` / schema checks in app code and added hot-path D1 indexes in migration `0001_indexes.sql` (`5e95d56`, PR 61).

### Database

- `migrations/0000_baseline.sql`: Captured production D1 baseline schema (`user_settings`, `lists`, `todos`, `shared_list_access`, `device_tokens`) (`b3b0b60`).
- `migrations/0001_indexes.sql`: Added indexes for `todos(list_id)`, `todos(parent_id)`, pending reminders partial index, `lists(owner_id, created_at)`, `shared_list_access(list_id)`, and `device_tokens(user_id)` (`5e95d56`).

## 2026-10-27 — no version bump (`1dc0015`)

Shipped without a What's New update.

- CI: Added an EAS Workflow (`mobile/.eas/workflows/android-preview.yml`) and PR build-link comment script (`mobile/scripts/post-build-comment.js`) (`7e7bed2`, PR 56).
- CI: Aligned Expo SDK 58 package versions, added `npm run doctor`, migrated ESLint to flat `eslint.config.js`, added `.github/workflows/ci.yml`, and fixed web typecheck/lint errors (`1dc0015`, PR 57).

## 2026-10-26 — Web v5.3.0

### User-facing

- Web: Added IANA time zone support (`shared/time-zone.ts`, `/api/v1/settings/time-zone`) so recurring tasks stay on the user's wall-clock time across daylight saving changes, bumping Web to `v5.3.0` (`e841130`, PR 54).

### Internal

No separate internal commits in this release.

### Database

- `schema.sql`: Added `user_settings.time_zone` (`e841130`).

## 2026-10-26 — Web v5.2.2

### User-facing

- Web: Ordered What's New changelog items consistently (`NEW` -> `IMPR` -> `FIX`) across Web and Mobile via `shared/changelog.ts` with ordering tests, bumping Web to `v5.2.2` (`80b845a`, PR 52).

### Internal

No separate internal commits in this release.

### Database

No migrations in this release.

## 2026-10-26 — Mobile v3.3.2

### User-facing

- Mobile: Restored the Android status-bar notification icon and switched tasks without a duration to zero-length device calendar events, bumping Mobile to `v3.3.2` (`36fc4b3`, PR 49).
- Mobile: Included list name and priority indicators in synced device calendar event descriptions (`mobile/src/services/listNames.ts`) (`f0edd8c`, PR 50).
- Mobile: Added a completed-task calendar behavior setting and widget check-off calendar reconciliation (`calendarReconcile.ts`) (`b968a6e`, PR 51).
- Mobile: Added a native date-and-time picker pill for task reminders in `TaskModal` (`shared/reminder-time.ts`) (`4b2336c`, PR 53).

### Internal

No separate internal commits in this release.

### Database

No migrations in this release.

## 2026-10-25 — Mobile v3.3.1

### User-facing

- Mobile: Added device calendar selection (`CalendarPickerModal`), fixed the Tasks add button, standardized mobile What's New badge widths, and bumped Mobile to `v3.3.1` (`2c70cc2`, PR 46).
- Mobile: Fixed Android Pinned/Active List widget check-offs by replacing native CheckBox taps with row click handlers and added a web-style progress ring widget plugin (`972ca22`, PR 48).

### Internal

No separate internal commits in this release.

### Database

No migrations in this release.

## 2026-10-25 — Web v5.2.1

### User-facing

- Web: Standardized What's New tag widths for uniform alignment and bumped Web to `v5.2.1` (`cc0321a`, PR 45).

### Internal

- Backend: Enforced sYnID token audience (`aud`) validation across web session cookies, silent refresh, and `/api/v1` bearer auth so tokens issued for other apps are rejected (`17ab447`, PR 47).

### Database

No migrations in this release.

## 2026-10-24 — Mobile v3.3.0

### User-facing

- Mobile: Upgraded the mobile runtime to Expo SDK 58, React `19.3`, and React Native `0.88.0` and introduced Android home screen widgets (`expo-widgets`), bumping Mobile to `v3.3.0` (`454c58e`, PR 42).

### Internal

No separate internal commits in this release.

### Database

No migrations in this release.

## 2026-10-24 — Web v5.2.0

### User-facing

- Web: Added user display names (never exposing email), list owner metadata, and `Shared with me` list tracking/filtering (`app/shared-lists.server.ts`, `app/user-profile.server.ts`) across Web, API, and Mobile, bumping Web to `v5.2.0` (`c6c2319`, PR 40).
- Web: Added silent web session renewal with 15-minute access tokens and 14-day refresh tokens (`2b6c434`, PR 44).

### Internal

No separate internal commits in this release.

### Database

- `schema.sql`: Added `user_settings.display_name` and `shared_list_access` table (`c6c2319`).

## 2026-10-24 — Web v5.1.4

### User-facing

- Web: Added idempotent `POST /api/v1/todos/:id/completed`, in-flight checkbox locking, rollback toasts, and recurring-task reschedule toasts across Web and Mobile, bumping Web to `v5.1.4` (`7226b69`, PR 41).

### Internal

No separate internal commits in this release.

### Database

No migrations in this release.

## 2026-10-24 — Mobile v3.2.1

### User-facing

- Mobile: Added persistent mobile sessions with SecureStore refresh tokens, single-flight silent renewal on launch/foreground/401 (`shared/mobile-session.ts`), and non-ephemeral browser sign-in, bumping Mobile to `v3.2.1` (`baf2798`, PR 39).

### Internal

No separate internal commits in this release.

### Database

No migrations in this release.

## 2026-10-23 — Mobile v3.2.0

### User-facing

- Mobile: Shipped a mobile UI/UX batch (list context header, toast feedback, offline/error states, accessibility/type scale, tablet width, bottom-sheet list modals, System theme, and push notification soft-ask), extracted `shared/mobile-version.ts` + `mobile/scripts/sync-version.js` + `mobile/app.config.js`, and bumped Mobile to `v3.2.0` (`57ac65d`, PR 38).

### Internal

No separate internal commits in this release.

### Database

No migrations in this release.

## 2026-10-22 — Mobile v3.1.0

### User-facing

- Mobile: Added Private / View-Only / Collaborative permission banners (`ListPermissionBanner`), fail-closed edit gating, friendly access error states (`ListAccessErrorState`), and deep-link preservation across sign-in, bumping Mobile to `v3.1.0` (`9ab783c`, PR 37).

### Internal

No separate internal commits in this release.

### Database

No migrations in this release.

## 2026-10-20 — no version bump (`9494b3d`)

Shipped without a What's New update.

- Mobile: Bumped `source-map-js` from `1.2.1` to `1.2.2` in `mobile/package-lock.json` (`9494b3d`, PR 29).

## 2026-10-19 — no version bump (`a7ecc2d`)

Shipped without a What's New update.

- Mobile: Bumped `js-yaml` from `4.3.1` to `4.3.2` in `mobile/package-lock.json` (`a7ecc2d`, PR 28).

## 2026-10-18 — Web v5.1.3

### User-facing

- Web: Enabled PKCE S256 (`app/auth-cookies.server.ts`) for sYnID OpenAuth login/callback flows with automated verification scripts and bumped Web to `v5.1.3` (`a9f167b`, PR 33).
- Web: HTML-escaped task text and list titles in Resend reminder emails (`app/html-escape.server.ts`) to prevent HTML injection (`6baf009`, PR 34).
- Web: Kept `synx_auth_session` intact until central sYnID logout confirms (`app/logout-policy.server.ts`) so canceling logout preserves the session (`86b3261`, PR 35).

### Internal

No separate internal commits in this release.

### Database

No migrations in this release.

## 2026-10-18 — no version bump (`72aaa5d`)

Shipped without a What's New update.

- Mobile: Bumped `@xmldom/xmldom` from `0.8.13` to `0.8.15` in `mobile/package-lock.json` (`72aaa5d`, PR 27).

## 2026-08-03 — Web v5.1.2 / Mobile v3.0.2

### User-facing

- Web: Added web-to-app deep-link banners, aligned `/list/:id` share links, added iOS `apple-app-site-association`, improved mobile deep-link parsing, and wired central OpenAuth logout on Mobile, bumping Web to `v5.1.2` and Mobile to `v3.0.2` (`a25f220`).
- Web: Updated task search on Web and Mobile to keep parent tasks visible whenever a nested subtask matches the query (`5202770`).
- Mobile: Fixed `TaskBreakdownModal` live subtask updates after adding a subtask, reminder defaults, and calendar permission handling (`e149e4b`).

### Internal

- Docs: Reworded Web and Mobile What's New entries to use plain user-facing terminology (`0812da7`).
- Docs: Documented the same-day versioning policy in `.agents/rules/versioning.md`, `.claude/rules/versioning.md`, and `CLAUDE.md` (`18aebe0`).
- Docs: Mirrored the same-day versioning policy into `.antigravity/rules/semver.md` and `.cursor/rules/versioning.mdc` (`c5e05a1`).
- Backend: Included `listId` on `Todo` objects returned by `TodoManager` so mobile subtask creation targets the right list and made ordering tests deterministic (`82403f0`).

### Database

No migrations in this release.

## 2026-08-02 — no version bump (`20010f0`)

Shipped without a What's New update.

- Web: Made task duration optional (`null` default instead of 15 minutes) across Web and Mobile (appended to existing `v5.1.1`/`v3.0.1` What's New entries without a version bump) (`b19de2b`).
- Web: Switched task duration and reminder picker colors to centralized theme tokens (`c871c89`).
- Web: Added an interactive `DurationPicker` popover with 5/15/30/45/60 minute presets and `updateDuration` action (`a141342`).
- Web: Raised picker popover z-indexes to `z-50` and fixed optimistic `DurationPicker` clear behavior (`bf2c08f`).
- Web: Mapped `duration_minutes` from D1 in the list loader and added the `updateDuration` reducer case (`20010f0`).

## 2026-08-01 — Mobile v3.0.1

### User-facing

No user-facing changes in this release.

### Internal

- Mobile: Adjusted the Mobile SemVer baseline to `3.0.1` in `mobile/app.json`, `mobile/package.json`, and rule docs, and renumbered early Web changelog entries (`af3196f`).
- Mobile: Aligned Expo SDK 57 dependency versions, added root `eas.json`, and created `mobile/scripts/sync-shared.js` to sync `shared/` into `mobile/src/shared/` (`87ff0e3`).
- Shared: Split `shared/changelog.ts` into platform-specific `app/constants/changelog.ts` (`v5.1.1`) and `mobile/src/constants/changelog.ts` (`v3.0.1`) (`7894c96`).

### Database

No migrations in this release.

## 2026-08-01 — Mobile v3.1.2

### User-facing

- Mobile: Added optimistic React Query cache updates (`setQueryData`), tab-switch invalidation, and pull-to-refresh polish, bumping Mobile to `v3.1.2` (`230b7ed`).

### Internal

No separate internal commits in this release.

### Database

No migrations in this release.

## 2026-08-01 — Mobile v3.1.1

### User-facing

- Mobile: Fixed UTC vs local date mismatch when creating tasks on a selected calendar date in `CalendarScreen` and bumped Mobile to `v3.1.1` (`766c64a`).

### Internal

No separate internal commits in this release.

### Database

No migrations in this release.

## 2026-08-01 — Web v5.1.1

### User-facing

- Web: Removed the `N` avatar icon from the desktop What's New modal header and bumped `WEB_VERSION` to `v5.1.1` (`5be70a3`).

### Internal

No separate internal commits in this release.

### Database

No migrations in this release.

## 2026-08-01 — Web v5.1.0 / Mobile v3.1.0

### User-facing

No user-facing changes in this release.

### Internal

- Shared: Reset Web and Mobile SemVer baselines from `v8.0.2` / `v4.0.0` to `v5.1.0` / `v3.1.0` across `shared/changelog.ts`, `mobile/app.json`, `mobile/package.json`, and versioning rules (`514b23e`).

### Database

No migrations in this release.

## 2026-08-01 — Web v8.0.2 / Mobile v4.0.0

### User-facing

- Web: Introduced the What's New / Version Log modal on Web and Mobile backed by `shared/changelog.ts` (initial baselines `WEB_VERSION = v8.0.2` and `MOBILE_VERSION = v4.0.0`, with `mobile/package.json` and `mobile/app.json` bumped to `4.0.0`) (`55b9fd2`).

### Internal

No separate internal commits in this release.

### Database

No migrations in this release.

## 2026-08-01 — no version bump (`10855a4`)

Shipped without a What's New update.

- Mobile: Added native device calendar synchronization (`expo-calendar` and `mobile/src/services/calendar.ts`) creating/updating events in a `sYnX Tasks` calendar (`10855a4`).

## 2026-07-30 — no version bump (`5f52f10`)

Shipped without a What's New update.

- Mobile: Delivered Web/Mobile parity fixes for task duration (`todos.duration_minutes`), list category badges, subtask hierarchy persistence, mobile logout sessions, and view-only permission enforcement (`874e68e`, PR 26).
- Web: Improved dark dropdown option contrast, replaced raw duration inputs with a Duration button defaulting to `null`, refined list categories, and polished subtask hierarchy display (`e4d692a`).
- Backend: Added Vitest unit tests covering `durationMinutes` creation, updates, and clearing (`b1d382e`).
- Backend: Added unit tests for subtask cascade deletion, hierarchy tree building, and view-only list permissions (`5f52f10`).

### Database

- `schema.sql`: Added `todos.duration_minutes` (`INTEGER`) (`874e68e`, `e4d692a`).

## 2026-07-29 — no version bump (`1c2ce51`)

Shipped without a What's New update.

- Backend: Replaced the hardcoded `sYnX Task Reminder` subject/title with the list's actual title across email, SMS, Discord, FCM push, and browser notifications (`1c2ce51`, PR 25).

## 2026-07-28 — no version bump (`b2cb8bb`)

Shipped without a What's New update.

- Mobile: Bumped mobile React to `19.2.8` and added `mobile/.npmrc` (`legacy-peer-deps=true`) (`e0b492c`).
- Mobile: Updated the mobile notification icon PNG asset (`79e9696`).
- Mobile: Updated the mobile splash screen PNG asset (`b2cb8bb`).

## 2026-07-28 — Mobile v1.0.3

### User-facing

- Mobile: Added list/task edit modals and task duration (`durationMinutes`) support across API, Shared, and Mobile, bumping `mobile/package.json` to `1.0.3` (`4e88cd1`).

### Internal

No separate internal commits in this release.

### Database

No migrations in this release.

## 2026-07-28 — no version bump (`e3b930a`)

Shipped without a What's New update.

- Web: Added list categories across D1 `schema.sql`, shared schemas, `/api/v1/lists`, Web actions, and Mobile `ListsScreen` (`e3b930a`).

### Database

- `schema.sql`: Added `lists.category` (`DEFAULT 'Checklist'`) (`e3b930a`).

## 2026-07-28 — Mobile v1.0.2

### User-facing

- Mobile: Switched `ListsScreen` to a single-column layout with an expanded active-list task preview and bumped `mobile/package.json` to `1.0.2` (`84f5ec0`).

### Internal

No separate internal commits in this release.

### Database

No migrations in this release.

## 2026-07-28 — no version bump (`8676ef2`)

Shipped without a What's New update.

- Mobile: Shortened the mobile display name to `sYnX`, updated the notification icon, and set `appVersionSource: remote` in `mobile/eas.json` (`8126f2c`).
- Mobile: Ignored `credentials.json` and `credentials/` in `mobile/.gitignore` (`58c8d57`).
- Web: Fixed sidebar list scrolling and small-screen horizontal overflow across list rows, toolbars, and calendar grids (`736e381`, PR 24).
- Web: Added theme-aware custom scrollbar CSS tokens and utilities in `app/tailwind.css` (`e24a61b`).
- Mobile: Added mobile theming (`ThemeContext` + Light Pastel theme on Web and Mobile), haptics, `FloatingTabBar`, `SkeletonLoader`, and `TaskBreakdownModal` (`caa5bbb`).
- CI: Ignored `.idea/`, `.artifacts/`, and `mobile/android/` in `.gitignore` files (`7e14625`).
- Mobile: Added `expo-system-ui` to `mobile/package.json` (`a1fff98`).
- Mobile: Wrapped the mobile app root in `SafeAreaProvider` (`8c8fda0`).
- CI: Raised the EAS CLI minimum version to `>= 21.4.0` and enabled `autoIncrement` in `mobile/eas.json` (`8676ef2`).

## 2026-07-27 — no version bump (`3233f30`)

Shipped without a What's New update.

- Backend: Removed the obsolete expired guest-list cleanup step from the Worker cron handler in `server.ts` (`71af4a3`).
- Mobile: Added Android status-bar top padding in `BottomTabNavigator`, typed `CalendarScreen` day callbacks, and loaded stored push tokens on `SettingsScreen` (`c508a36`).
- Mobile: Regenerated `mobile/package-lock.json` after adding `react-native-svg` and `@tanstack/query-async-storage-persister` and removing `expo-router` (`7950091`).
- Mobile: Bumped `brace-expansion` (`5.0.8`) and Expo/React Native transitive packages in `mobile/` (`7a3c7f0`, PR 21).
- Web: Skipped creating empty `My Tasks` lists during guest-list import and sanitized imported list names (`d011fc7`).
- Backend: Refactored settings updates to upsert email/SMS/carrier/Discord fields with auth and Discord webhook validation and made the notification panel always visible (`87a6e79`).
- Mobile: Added pull-to-refresh (`RefreshControl`) and manual refresh buttons across Tasks, Lists, and Calendar screens (`01b3e3b`).
- Mobile: Upgraded the mobile runtime to Expo SDK 57, React 19, and React Native `0.86.0` (`b6c6bbd`).
- Mobile: Resolved `expo-doctor` schema warnings, refreshed mobile icons/splash assets, and added an unsaved-settings navigation guard on Web and Mobile (`41a6c3a`, PR 23).
- Mobile: Added the EAS build signing SHA-256 certificate fingerprint to `public/.well-known/assetlinks.json` for Android App Links verification (`0066f67`).
- Mobile: Updated mobile login screen copy to `sYnX`, `Sync your tasks. Execute your day.`, and `Sign In with sYnID` (`3233f30`).

## 2026-07-26 — no version bump (`d67dad2`)

Shipped without a What's New update.

- Web: Moved guest todo lists from D1 to browser `localStorage` with automatic migration to D1 upon sign-in to eliminate bot database traffic (`d67dad2`).

## 2026-07-26 — Mobile v1.0.0

### User-facing

- Mobile: Launched the React Native / Expo Android app (`v1.0.0` in `mobile/package.json` and `mobile/app.json`) with sYnID auth, Tasks/Calendar/Lists/Settings tabs, Android App Links (`assetlinks.json`), FCM push dispatch, shared types, and REST `/api/v1/*` endpoints (`846ed61`, PR 16).

### Internal

- Mobile: Added the `react-native-svg` peer dependency and excluded TypeScript from Expo validation in `mobile/package.json` (`bf3ae51`).

### Database

No migrations in this release.

## 2026-07-25 — no version bump (`f207b4d`)

Shipped without a What's New update.

- CI: Bumped `react` and `react-dom` from `19.2.7` to `19.2.8` (`f207b4d`, PR 15).

## 2026-07-23 — no version bump (`b9308af`)

Shipped without a What's New update.

- CI: Bumped `isbot` from `5.1.44` to `5.2.1` (`b9308af`, PR 14).

## 2026-07-15 — no version bump (`b2b048b`)

Shipped without a What's New update.

- CI: Removed unused direct dependencies (`@remix-run/server-runtime` and `nanoid`) from `package.json` (`afa81b3`).
- Docs: Added `.cursor/rules/global.mdc` with context-scoping guidelines (`0bc61a1`).
- Docs: Regenerated Graphify knowledge graph artifacts (`6a16e5c`).
- Web: Added the monthly Calendar View (`app/components/calendar-view.tsx`) with drag-and-drop task rescheduling (`b2b048b`, PR 13).

## 2026-07-04 — no version bump (`fa9d2ca`)

Shipped without a What's New update.

- CI: Bumped `valibot` (`1.4.2`), `isbot`, and `nanoid` in root dependencies (`fa9d2ca`, PR 11).

## 2026-06-27 — no version bump (`382d697`)

Shipped without a What's New update.

- Docs: Initialized Graphify knowledge graph tooling, agent rule files (`CLAUDE.md`, `.cursor/rules/graphify.mdc`), and `.graphifyignore` (`4050420`).
- Web: Added nullable `none` task priority across UI/DB and inline task text editing (`TodoManager.updateText`) with unit tests (`382d697`).

## 2026-06-20 — no version bump (`32d8df8`)

Shipped without a What's New update.

- Backend: Handled `GET /logout?local=true` by clearing the `synx_auth_session` cookie and redirecting to `/` (`e6343ed`).
- Backend: Added `lists.share_mode`, `todos.parent_id`, and `todos.recurrence` columns to `schema.sql` (`8b686a8`).
- CI: Added `.github/dependabot.yml` for weekly npm dependency updates (`774316c`).
- CI: Scoped Dependabot to production dependencies grouped into a single weekly PR (`ce8bf6f`).
- CI: Bumped 7 production dependencies (`@remix-run/*` to `2.17.5`, React 19, Valibot, isbot, nanoid) and updated `wrangler.jsonc` (`32d8df8`, PR 9).

### Database

- `schema.sql`: Added `lists.share_mode`, `todos.parent_id` (self-referencing FK), and `todos.recurrence` (`8b686a8`).

## 2026-06-19 — no version bump (`e053012`)

Shipped without a What's New update.

- Web: Made the empty-state panel fill available vertical height cleanly on small screens and added the custom `slate-350` Tailwind token (`e053012`).

## 2026-06-18 — no version bump (`d7a29da`)

Shipped without a What's New update.

- Web: Added recurring tasks (daily/weekly/monthly), one-level nested subtasks, private/view-only/collaborative list sharing, search/sort controls, dark themes, and completion confetti (`ad15cd8`).
- CI: Ignored local `.sql` files and Vitest artifacts in `.gitignore` (`8da9e3e`).
- Backend: Added `test/dummy-worker.ts` and Vitest unit tests for subtask `parentId` relationships and recurrence rescheduling (`113fca3`).
- Docs: Rewrote `README.md` for sYnX on Cloudflare D1 with feature highlights and manual D1 `ALTER TABLE` instructions (`d7a29da`).

## 2026-06-05 — no version bump (`e201d00`)

Shipped without a What's New update.

- Web: Registered in-browser WebMCP tools (`synx_add_task` and `synx_list_tasks`) on `navigator.modelContext` (`c4d074d`).
- Backend: Scoped all `TodoManager` D1 queries to `list_id`, added list ownership checks for rename/delete, validated Discord webhooks, and converted logout links to POST forms (`e201d00`).

## 2026-05-30 — no version bump (`8d664be`)

Shipped without a What's New update.

- CI: Ran `npm audit fix` and upgraded Remix to `2.17.4`, Wrangler to `4.95.0`, Vitest to `4.1.0`, `@cloudflare/vitest-pool-workers`, and Vite/ESLint configs with security overrides (`49c52f1`).
- Web: Made the Settings/Profile modal dismissible by clicking the backdrop outside the dialog (`2c2494b`).
- Web: Fixed main-panel layout scrolling on smaller screens such as 13-inch laptops (`20f5a6e`).
- CI: Added `.npmrc` with `legacy-peer-deps=true` to resolve `@remix-run/dev` vs `wrangler@4` peer dependency failures in Cloudflare Builds (`35473a3`).
- Web: Added Escape-key dismissal for the Profile modal (`9b7f702`).
- Web: Fixed overflow clipping inside the Profile modal (`9ca51e2`).
- Web: Moved the Escape-key `useEffect` hook in `$id.tsx` to fix a server-side rendering issue (`22a7564`).
- Backend: Wired cross-app sYnID SSO session handling across `app/auth.server.ts`, `/callback`, and `/logout` (`865eac2`).
- Backend: Migrated task, list, and user-settings storage from Workers KV to Cloudflare D1 (`schema.sql`, `TodoManager`, Worker cron, and tests) (`7f6d85e`).
- CI: Updated `wrangler.jsonc` D1 binding from placeholder `to-do-list-db` to production `synx-db` and its database ID (`542639c`).
- Backend: Switched SMS reminder delivery from Twilio to carrier email-to-text gateways and added `phone_carrier` to `user_settings` (`d4576d2`).
- Backend: Reordered `phone_carrier` after `discord_webhook_url` in `schema.sql` to match the live D1 column order (`21a2d06`).
- Backend: Added verbose logging to the reminder cron handler in `server.ts` (`bc3a4ce`).
- Backend: Updated the Resend sender address in `server.ts` so outbound reminder emails are accepted (`54e7675`).
- Web: Decoupled browser desktop notifications from server `reminder_sent` state using `sessionStorage` so email/SMS reminders still fire when a tab is open (`5f4cd5b`).
- Backend: Simplified Resend email HTML markup and cleared the email-to-text SMS subject line in `server.ts` (`e05bf34`).
- Web: Added a warning banner when browser notification permission is denied (`c1e8274`).
- Backend: Added a `getCookieAttributes` helper setting `Secure` on HTTPS so `/callback` and `/logout` clear session cookies reliably (`50b22ee`).
- Backend: Renamed the session cookie to `todo_auth_session`, extracted `getAuthSettings`, and redirected `/logout` to central OpenAuth logout (with `local=true` support) (`3925842`).
- Backend: Renamed the session cookie from `todo_auth_session` to `synx_auth_session` to match the sYnX brand and avoid `.christran.io` collisions (`713a104`).
- CI: Disabled `workers_dev` and `preview_urls` in `wrangler.jsonc` (`d7ae7d4`).
- Web: Added a Privacy Policy link (`https://christran.io/privacy`) to the sidebar/footer (`30876af`).
- Web: Added a Terms of Service link to the footer (`8d664be`).

### Database

- `schema.sql`: Created initial D1 tables (`user_settings`, `lists`, `todos`) replacing Workers KV (`7f6d85e`), added `user_settings.phone_carrier` (`d4576d2`), and aligned column ordering (`21a2d06`).

## 2026-05-29 — no version bump (`669d6be`)

Shipped without a What's New update.

- Backend: Switched the `$id` route loader to return Remix `json()` responses instead of plain objects or `Response.json` so guest session cookies serialize cleanly (`e713f9b`).
- Web: Added a translucent mobile sidebar backdrop overlay to dismiss the drawer on outside tap and added drawer drop shadow (`cedffca`).
- Web: Rebranded the app from `TaskFlow` / `To-Do List` to `sYnX` (`sYnX | Sync your tasks. Execute your day.`) and renamed JSON backup exports to `synx_backup_<userId>.json` (`a9f19e3`).
- Web: Raised the mobile sidebar drawer z-index from `z-35` to `z-40` so it stacks above the backdrop overlay (`bc02ec4`).
- Web: Moved the Create List button from a full-width sidebar banner to a compact `+` icon button next to the `My Lists` heading (`67ffc68`).
- Web: Replaced invalid Tailwind color classes (`text-slate-550`, `text-slate-555`, `text-indigo-450`, `text-slate-650`) with valid `slate-500` and `indigo-400` utilities (`4162427`).
- Backend: Cached the OpenAuth client instance across requests in `app/auth.server.ts` (`d29fcd5`).
- Backend: Added hostname-based OpenAuth `clientID` resolution (`CLIENT_ID_MAP` with `synx` vs `to-do-list` fallback) and per-client caching in `app/auth.server.ts` (`e4150fa`).
- Web: Changed invalid `w-4.5 h-4.5` icon classes on the mobile header, Profile/statistics button, and Sign Out button to `w-4 h-4` so the icons render (`9bba4a8`).
- Web: Added task reminder scheduling (`ReminderPicker`, `updateReminder`/`markReminderSent` intents) and client-side browser Notification API alerts (`aa1985a`).
- Backend: Added multi-channel reminder notifications (email, SMS, Discord webhook), `UserSettings` / `PendingRemindersManager` KV storage, and a Worker cron handler (`669d6be`).

## 2026-05-28 — no version bump (`6fcdd96`)

Shipped without a What's New update.

- Backend: Added OpenAuth (`auth.christran.io`) authentication via `app/auth.server.ts` and `/login`, `/callback`, and `/logout` routes gating list access (`d45b895`).
- Web: Added multi-list support (`My Tasks` default list, sidebar list management, and automatic migration of legacy per-user KV tasks into list-scoped KV keys) (`bf2fd79`).
- CI: Updated transitive dev dependencies (`brace-expansion` and `minimatch`) in root `package-lock.json` (`5dcaa66`).
- Web: Replaced the inline sidebar new-list input with a Create List modal state and made the mobile header and sidebar drawer backgrounds opaque (`bg-slate-900`) (`07df255`).
- Backend: Added `getOptionalUser` and a `guest_session` cookie fallback so unauthenticated visitors can use guest task lists without signing in (`6fcdd96`).

## 2026-05-27 — no version bump (`ee92652`)

Shipped without a What's New update.

- Web: Redesigned the UI with a dark glassmorphic theme (`Outfit` / `Inter` fonts), optimistic `useFetcher` mutations, circular SVG progress ring, All/Active/Done filter tabs, High/Medium/Low priorities, share-link copy toast, Clear Completed, and an empty-state illustration (`ee92652`).

## 2025-08-03 — no version bump (`53af65f`)

Shipped without a What's New update.

- Web: Set the HTML page title to `To-Do List | ChrisTran.io`, standardized the heading to `To-Do List`, and added a `Powered by ChrisTran.io` footer (`53af65f`).

## 2025-05-01 — no version bump (`81e1c0e`)

Shipped without a What's New update.

- Docs: Initialized the repository with a placeholder `README.md` (`# to-do-list`) (`002b6d6`).
- Web: Bootstrapped the Remix + Cloudflare Workers + Workers KV to-do list starter template with Tailwind CSS, ESLint, Vitest, and Wrangler configuration (`81e1c0e`).
