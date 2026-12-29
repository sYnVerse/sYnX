# sYnX

sYnX is a to-do list app for the web and Android. The web app is a React Router app on Cloudflare Workers with a Cloudflare D1 database and a SQLite-backed Durable Object (`ListSyncDO`) for real-time sync. The Android app is built with Expo and React Native, and uses the same account, REST API, and WebSocket sync hub. Both live in this repo.

Live at [synx.christran.io](https://synx.christran.io).

![sYnX web app: a list with priorities, reminders, durations, recurring tasks and subtasks](docs/screenshots/web-list.png)

<table>
  <tr>
    <td><img src="docs/screenshots/mobile-tasks.png" width="200" alt="Android app: Tasks tab"></td>
    <td><img src="docs/screenshots/mobile-calendar.png" width="200" alt="Android app: Calendar tab"></td>
    <td><img src="docs/screenshots/mobile-settings.png" width="200" alt="Android app: Settings with reminder channels"></td>
    <td><img src="docs/screenshots/mobile-whats-new.png" width="200" alt="Android app: What's New"></td>
  </tr>
  <tr>
    <td align="center">Tasks</td>
    <td align="center">Calendar</td>
    <td align="center">Settings</td>
    <td align="center">What's New</td>
  </tr>
</table>

## Features

**Lists and tasks** (web and mobile)

- Multiple lists (with archiving), each with a category: `Checklist`, `Study`, `Shopping`, `Movies`, `Work`, `Personal`, `Travel`, `Fitness`, or a custom one.
- Smart Quick Add with natural priority words (`high priority`, `urgent`, `medium`, `low`) and recurrence parsing.
- Tasks with a priority (none, low, medium, high), an optional duration (`5m` to `60m` presets or a custom value), start/stop task timers, and subtasks nested under their parent task.
- Reminders, with quick presets or a picked date and time, and recurrence (daily, weekly, bi-weekly, monthly, or custom intervals every _N_ days, weeks, months, or years). Repeating tasks keep their local clock time in your home time zone, including across daylight saving changes, and reset subtasks per cycle.
- Click any task or subtask (in list or calendar view) to open the Task Details modal, with simplified task rows (`•••` action menus on web) and outside-tap/Escape dismissal that confirms before discarding unsaved edits.
- Inline editing of task and list titles, drag-to-reorder custom task ordering, search (including subtask text), filters (all, active, done), sorting by date created, priority, reminder time or name, and clearing completed tasks.
- A calendar view next to the list view. On the web you can drag unscheduled tasks onto a day.

**Real-time sync and conflict recovery**

- Live updates for tasks, subtasks, and lists across open web tabs, Android devices, and shared-list collaborators over `ListSyncDO` WebSockets without refreshing.
- Two-tier silent FCM background sync keeps Android reminders, notifications, device calendars, and home-screen widgets up to date when tasks or lists change elsewhere, preventing stale reminders from firing.
- Field-level versioning (`409 version_conflict`) and atomic task detail saves prevent silent overwrites across devices. Failed or conflicting task edits and inline renames persist drafts locally across reloads/restarts and show a **"Reopen"** notice to restore your draft and choose _Keep mine_ or _Use latest_.
- Completing a parent task prompts for open subtasks—including subtasks awaiting delete approval on shared lists—and duplicate completions across devices or offline replays won't double-advance repeating schedules.

**Sharing**

- Each list is Private, View-Only or Collaborative. Anyone with the link can open a View-Only list, and anyone with the link can edit a Collaborative one.
- Lists you open from someone else's link appear under "Shared with me", with the owner's display name. Emails are never shown.

**Accounts and guest mode**

- Sign-in goes through sYnID, an OpenAuth server at `auth.christran.io`, with PKCE. Sessions renew in the background.
- Multi-account support (up to 5 signed-in accounts) with an account switcher in Settings on both web and mobile.
- Without signing in, the web app works in guest mode. Guest lists are kept in the browser's local storage, and signing in shows an import checklist so you can choose which guest lists to bring into your account.

**Reminders and notifications**

- A cron trigger runs every minute and sends due reminders by email (Resend), text message (an email-to-SMS carrier gateway through Resend, or Twilio), Discord webhook, and push notification to your phones (Firebase Cloud Messaging).
- Silent Android background sync pushes reconcile scheduled and presented reminders across devices when tasks are completed, deleted, or rescheduled elsewhere.
- The web app can also show browser notifications while it's open.
- Reminder channels, your display name and your home time zone are set in Settings.

**Web extras**

- Five color themes: Midnight Indigo (default), Emerald Forest, Sunset Rose, Cyberpunk Neon and Light Pastel.
- A progress ring for each list, confetti when you finish the last task, and a What's New popup for each release.

![sYnX web app calendar view](docs/screenshots/web-calendar.png)

For the Android app's extras, see [Mobile app](#mobile-app).

## Web and backend

|                |                                                                                                                                                                        |
| -------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Framework      | [React Router](https://reactrouter.com/) 8 (on Vite 8) with React 19, running on [Cloudflare Workers](https://developers.cloudflare.com/workers/) with static assets   |
| Database       | [Cloudflare D1](https://developers.cloudflare.com/d1/) (`synx-db`, binding `DB`)                                                                                       |
| Real-time sync | [Cloudflare Durable Objects](https://developers.cloudflare.com/durable-objects/) (`ListSyncDO`, SQLite-backed with WebSockets Hibernation API, binding `LIST_SYNC_DO`) |
| Styling        | Tailwind CSS 3                                                                                                                                                         |
| Auth           | [OpenAuth](https://openauth.js.org/) client (`@openauthjs/openauth`) against sYnID                                                                                     |
| Validation     | [Valibot](https://valibot.dev/)                                                                                                                                        |
| Tooling        | Wrangler 4, TypeScript 6.0, ESLint 9 (flat config), Vitest 4 with `@cloudflare/vitest-plugin`                                                                          |

`backend/server.ts` is the Worker entry. Its `fetch` handler dispatches `/api/v1/*` requests (including WebSocket upgrades) through `backend/api/router.ts` and falls through to the React Router web app (`web/`), while its `scheduled` handler runs the every-minute reminder cron and hourly expired guest-list cleanup (`triggers.crons` in `backend/wrangler.jsonc`).

`ListSyncDO` (`backend/durable-objects/list-sync-do.ts`) fans out live updates over `list:<listId>` and `user:<userId>` WebSocket channels with zero-wake `ping`/`pong` and `lastSeenRevision` catch-up, while D1 remains the single source of truth. Mutations trigger best-effort `waitUntil` WebSocket broadcasts (`backend/services/list-sync-broadcast.server.ts`) and two-tier throttled (15s high / 60s normal) silent Android FCM pushes (`backend/services/sync-push.server.ts`, gated to Android `app_version >= 5.0.0`).

### REST and WebSocket API (`/api/v1`)

The mobile app uses these routes (`backend/api/v1/`). They expect a sYnID access token in an `Authorization: Bearer <token>` header (list WebSocket upgrades also support rate-limited guest sessions).

| Route                                  | Methods                                                          |
| -------------------------------------- | ---------------------------------------------------------------- |
| `/api/v1/lists`                        | `GET`, `POST`                                                    |
| `/api/v1/lists/:id`                    | `GET`, `PUT`, `DELETE`                                           |
| `/api/v1/lists/:id/share-mode`         | `PUT`                                                            |
| `/api/v1/lists/:id/shared`             | `DELETE` (remove from Shared with me)                            |
| `/api/v1/lists/:id/ws`                 | `GET` (WebSocket upgrade for live list updates)                  |
| `/api/v1/sync/ws`                      | `GET` (WebSocket upgrade for authenticated user-channel updates) |
| `/api/v1/todos`                        | `GET`, `POST`                                                    |
| `/api/v1/todos/:id`                    | `PUT`, `DELETE`                                                  |
| `/api/v1/todos/:id/completed`          | `POST`                                                           |
| `/api/v1/todos/:id/toggle`             | `POST`                                                           |
| `/api/v1/todos/:id/start`              | `POST` (start timer), `DELETE` (cancel timer)                    |
| `/api/v1/todos/:id/undo-repeat`        | `POST`                                                           |
| `/api/v1/todos/:id/mark-reminder-sent` | `POST`                                                           |
| `/api/v1/todos/reorder`                | `POST`                                                           |
| `/api/v1/todos/clear-completed`        | `POST`                                                           |
| `/api/v1/settings`                     | `GET`, `PUT`                                                     |
| `/api/v1/settings/time-zone`           | `PUT`                                                            |
| `/api/v1/devices`                      | `POST` (register a push token), `DELETE` (unregister it)         |
| `/api/v1/mobile/update-notify`         | `POST` (trigger OTA / native update notifications)               |

### Remote MCP server (`/mcp`)

sYnX exposes an OAuth 2.1 protected Streamable HTTP Model Context Protocol (MCP) server at `https://synx.christran.io/mcp` using sYnID authentication (`https://auth.christran.io`). Wishlist Surprise Mode never exposes gift claim status or claimer identities to list owners.

**Discovery endpoints**

- **MCP Server Card (SEP-1649):** `https://synx.christran.io/.well-known/mcp/server-card.json`
- **MCP Manifest (SEP-1960):** `https://synx.christran.io/.well-known/mcp`
- **OAuth Protected Resource Metadata (RFC 9728):** `https://synx.christran.io/.well-known/oauth-protected-resource`

**Client setup**

- **Claude Code:**
  ```bash
  claude mcp add --transport http synx https://synx.christran.io/mcp
  ```
- **VS Code** ([Install in VS Code](vscode:mcp/install?%7B%22name%22%3A%22synx%22%2C%22type%22%3A%22http%22%2C%22url%22%3A%22https%3A%2F%2Fsynx.christran.io%2Fmcp%22%7D)) — `.vscode/mcp.json`:
  ```json
  {
    "servers": {
      "synx": {
        "type": "http",
        "url": "https://synx.christran.io/mcp"
      }
    }
  }
  ```
- **Cursor** — `.cursor/mcp.json` (or `~/.cursor/mcp.json`):
  ```json
  {
    "mcpServers": {
      "synx": {
        "url": "https://synx.christran.io/mcp"
      }
    }
  }
  ```
- **Gemini CLI** — `~/.gemini/settings.json` (or `.gemini/settings.json`):
  ```json
  {
    "mcpServers": {
      "synx": {
        "httpUrl": "https://synx.christran.io/mcp"
      }
    }
  }
  ```

**Official MCP Registry (`server.json`)**

The repo root includes `server.json` conforming to the Official MCP Registry schema under `io.christran/synx`. Publishing is intentionally manual (not automated in CI) once end-to-end OAuth 2.1 login, token refresh, and tool calls are verified across clients:

```bash
mcp-publisher validate
mcp-publisher publish
```

### Environment variables and secrets

Set these on the Worker in the Cloudflare dashboard, or locally in a `.dev.vars` file (gitignored). Only `DB` is needed to run locally. Each notification channel is skipped when its secret isn't set.

| Name                                                            | Used for                                                                       |
| --------------------------------------------------------------- | ------------------------------------------------------------------------------ |
| `DB`                                                            | D1 binding, set up in `backend/wrangler.jsonc`                                 |
| `LIST_SYNC_DO`                                                  | `ListSyncDO` Durable Object binding, set up in `backend/wrangler.jsonc`        |
| `GUEST_WRITE_LIMITER`                                           | Cloudflare rate-limit binding for guest writes and guest WebSocket upgrades    |
| `OPENAUTH_ISSUER`                                               | sYnID issuer URL (defaults to `https://auth.christran.io`)                     |
| `CLIENT_ID_MAP`                                                 | Optional JSON map from hostname to OAuth client ID (defaults to `synx`)        |
| `SYNX_ALLOWED_CLIENT_IDS`                                       | Optional comma-separated list of accepted token audiences (defaults to `synx`) |
| `RESEND_API_KEY`                                                | Reminder emails and email-to-SMS                                               |
| `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_FROM_NUMBER` | Text messages through Twilio, used when no carrier is set                      |
| `FIREBASE_SERVICE_ACCOUNT_JSON`                                 | Push notifications and silent Android background sync through FCM              |

## Mobile app

The Android app lives in [`mobile/`](mobile/). It's an Expo SDK 58 app (React Native 0.88, React 19.3) in the Expo project `synx`, owned by `chris-tran`, with the Android package `io.christran.synx`. It uses the production web app's `/api/v1` REST and WebSocket routes.

**Features**

- Tasks, Calendar, Lists and Settings tabs, with the same lists, tasks, subtasks, priorities, durations, timers, reminders, custom recurrence, and sharing as the web app.
- Sign-in with sYnID (PKCE) through the system browser, with multi-account support (up to 5 accounts), atomic account switching, and push reminders for all signed-in accounts. Sessions are kept in secure storage and renew in the background.
- Live WebSocket sync while open (with quiet offline/reconnecting status and automatic outbox drain on reconnect/wake) plus two-tier silent FCM background sync (`v5.0.0+`) that keeps reminders, device calendars, and widgets fresh in the background.
- Instant optimistic UI updates with tap-time haptics, 6-dot drag handle reordering, atomic task detail saves with persisted **"Reopen"** draft recovery across restarts, and a unified offline outbox that preserves completions, snoozes, and widget check-offs across cold starts.
- Push notifications for reminders through Firebase Cloud Messaging. The phone's push token and device ID are registered with `/api/v1/devices` and removed when you sign out.
- Three Android home screen widgets: **Active List** (check off tasks), **Pinned List & Up Next**, and **Progress & Quick Add** (a progress ring and one-tap add). Checking off a task with open subtasks from a widget or reminder opens the app to confirm; offline check-offs queue in the outbox and sync later.
- Optional sync of tasks that have reminders to a device calendar you choose.
- An offline copy of your lists (TanStack Query, saved to AsyncStorage), light, dark and system themes, deep links (`synx://` links and `synx.christran.io` list links, including a quick-add action), and a skippable first-launch welcome tour (reopenable from Settings).
- OTA & native build update notifications with a skip-able in-app restart toast and Settings badge, plus a full-screen update gate when the native binary is below the required version.
- Home time zone support: when you travel, the app asks before switching your repeating reminders to the local time.

<img src="docs/screenshots/mobile-widgets.png" width="320" alt="Android home screen with the Progress &amp; Quick Add widget and the Active List widget">

### Shared code and versions

- [`shared/`](shared/) holds code that both apps use: validation schemas, recurrence and time zone logic, list permissions, changelog types, widget snapshot logic, real-time sync event contracts (`sync-events.ts`), unified offline outbox helpers (`offline-outbox.ts`), draft recovery (`draft-recovery.ts`), and subtask completion rules (`todo-completed.ts`). `mobile/scripts/sync-shared.js` copies it into `mobile/src/shared/`. The copy runs on `npm start`, `prebuild` and the EAS pre-install hook, and CI fails if it's out of date.
- The mobile version's single source of truth is `MOBILE_APP_VERSION` in [`shared/mobile-version.ts`](shared/mobile-version.ts). `cd mobile && npm run sync-version` copies it into `mobile/package.json` and `mobile/app.json`, and `mobile/app.config.js` sets Expo's `version` from it. EAS manages the Android `versionCode` remotely.
- The current version and its release notes are in the [mobile changelog](mobile/src/constants/changelog.ts).

### Local development

```bash
cd mobile
npm install
npm start          # expo start (syncs shared/ and the version first)
npm run android    # build and run the native Android app (expo run:android)
npm run typecheck
npm run lint       # expo lint (ESLint with eslint-config-expo)
npm run doctor     # expo-doctor; needs Node 22.13 or newer
```

Run `npm run doctor` after any change to mobile dependencies and before a release. If package versions don't match the Expo SDK, fix them with `npx expo install --fix`.

Push notifications need `mobile/google-services.json`, which is gitignored. In EAS builds, `mobile/scripts/decode-google-services.js` writes it from the `GOOGLE_SERVICES_JSON_BASE64` environment variable.

### EAS builds

- [`mobile/.eas/workflows/android-preview.yml`](mobile/.eas/workflows/android-preview.yml) gates preview releases on native runtime fingerprints on every push to `main` that touches `mobile/**` or `shared/**`, ignoring Markdown files. For pure JS/TS changes matching an existing preview build's native fingerprint, it publishes an Over-The-Air (OTA) update to the `preview` channel (saving EAS build credits). When native dependencies or configs change, it triggers a full Android preview APK compilation. Pull requests never start a build.
- When the workflow finishes, `mobile/scripts/post-build-comment.js` comments on the merged pull request with either the OTA update details or the direct APK download link with an embedded QR code. It needs the `SYNX_GITHUB_COMMENT_TOKEN` secret in the EAS `preview` environment.
- To skip the build, put `[eas skip]` in the commit message (or in the PR title, for squash merges).
- `mobile/eas.json` also has `development` and `production` (app bundle) profiles.
- Over-The-Air (OTA) updates architecture, runtime compatibility rules, and rollout plan are documented in [`docs/mobile-ota-updates.md`](docs/mobile-ota-updates.md).

## Development

You need Node 22 or newer: Wrangler 4 requires it, and CI uses Node 22. `.nvmrc` pins 22 for nvm and Workers Builds.

```bash
npm install
npx wrangler d1 migrations apply synx-db --local --config backend/wrangler.jsonc --persist-to backend/.wrangler/state  # create the local D1 database
npm run dev                                                                                                           # React Router dev server on Vite, with local D1
```

The local app runs in guest mode until you sign in. Signing in locally needs a sYnID client that allows your local callback URL.

| Script                           | What it does                                                                                                                             |
| -------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| `npm run dev`                    | React Router dev server (Vite), with the Cloudflare bindings from `backend/wrangler.jsonc`                                               |
| `npm run build`                  | Production build into `web/build/`                                                                                                       |
| `npm run preview`                | Build, then run it in the Workers runtime with `wrangler dev`                                                                            |
| `npm start`                      | `wrangler dev` on an existing build (`web/build/server/wrangler.json`)                                                                   |
| `npm run check`                  | Typecheck, build, React Compiler check, and `wrangler deploy --dry-run`                                                                  |
| `npm run cf-typegen`             | Regenerate `backend/worker-configuration.d.ts` (binding types)                                                                           |
| `npm run lint`                   | ESLint                                                                                                                                   |
| `npm test`                       | Vitest                                                                                                                                   |
| `npm run test:e2e`               | Playwright end-to-end tests against local `wrangler dev`                                                                                 |
| `npm run typecheck`              | Web, backend, and root workspace typechecks                                                                                              |
| `npm run typecheck:mobile-tests` | Typecheck the root tests that import mobile code, using the mobile types                                                                 |
| `npm run deploy`                 | Build, apply D1 migrations to production, then deploy. Workers Builds runs this; don't run it by hand                                    |
| `npm run deploy:preview`         | Build, apply D1 migrations to the preview database, then deploy a Worker Preview. Workers Builds runs this for PRs; don't run it by hand |

## Testing and CI

Tests live in [`test/`](test/) (Vitest), [`e2e/`](e2e/) (Playwright), and [`.maestro/`](.maestro/) (Maestro Android E2E).

- **Unit and Integration Tests** (`test/`) run inside the Workers runtime with `@cloudflare/vitest-plugin`. Each test file gets its own isolated D1 database built from `backend/migrations/`, and tests cover backend API handlers, `ListSyncDO` Durable Object hibernation/throttling, silent FCM push dispatch, web server routes and hooks, `shared/`, and mobile services/hooks.
- **Web End-to-End Tests** (`e2e/`) run in real Chromium via Playwright against a local `wrangler dev` Worker instance backed by a local D1 database. They cover guest workflows, guest-list import prompts, synthetic test authentication, multi-user list sharing, permissions, and live WebSocket sync (`e2e/realtime-sync.spec.ts`).
- **Mobile End-to-End Tests** (`.maestro/`) run on Android emulators via Maestro in [`.github/workflows/e2e-mobile.yml`](.github/workflows/e2e-mobile.yml) across four parallel shards (`smoke-tasks`, `smoke-lists-calendar`, `tour-and-widget`, `account-switcher`) with an always-reporting gate job. Pure JS/TS changes repack a cached debug APK (`.github/scripts/repack-debug-apk.mjs`) instead of recompiling Gradle from scratch. Flows cover live 409 conflict detection and recovery, offline completion and reconnect, subtask prompts, widget check-offs, and multi-account switching.

[GitHub Actions](.github/workflows/ci.yml) runs parallel CI jobs (`Backend`, `Web`, `Mobile`) plus `e2e-web / Web (Playwright)` ([`.github/workflows/e2e-web.yml`](.github/workflows/e2e-web.yml)), `e2e-mobile / Mobile (Maestro)` ([`.github/workflows/e2e-mobile.yml`](.github/workflows/e2e-mobile.yml)), and `CodeQL` on every pull request (branch protection gates merge on all checks passing):

```bash
# Backend checks
npm --workspace=backend run typecheck
npx wrangler d1 migrations apply synx-db --local --config backend/wrangler.jsonc --persist-to backend/.wrangler/state
npm run build
npx wrangler deploy --dry-run --config web/build/server/wrangler.json

# Web Job
npm run lint
npm test -- --run --maxWorkers=2
npm run typecheck

# E2E Job
npx wrangler d1 migrations apply synx-db --local --config backend/wrangler.jsonc --persist-to backend/.wrangler/state
npm run test:e2e

# Mobile Job
npm --workspace=mobile run typecheck
npm --workspace=mobile run lint
npm --workspace=mobile run doctor
npm run typecheck:mobile-tests
npm run test:mobile
```

CI also checks that `mobile/src/shared/` and the mobile version files are in sync, runs `expo-doctor` as a non-failing warning check, and runs mobile lint when `mobile/` or `shared/` changes. Dependency updates are managed via Renovate (`.github/renovate.json5`) and Dependabot.

### Running End-to-End Tests Locally

Playwright tests run against a local `wrangler dev` server automatically managed by `e2e/playwright.config.ts`.

**1. One-time browser setup:**

```bash
npx playwright install --with-deps chromium
```

**2. Ensure local D1 migrations are applied:**

```bash
npx wrangler d1 migrations apply synx-db --local --config backend/wrangler.jsonc --persist-to backend/.wrangler/state
```

**3. Run the E2E test suite:**

```bash
npm run test:e2e
```

**4. Run specific test files or UI mode:**

```bash
npx playwright test e2e/guest-list-check.spec.ts
npx playwright test --ui
```

## Deploy and database migrations

The `synx` Worker deploys through [Cloudflare Workers Builds](https://developers.cloudflare.com/workers/ci-cd/builds/), which is connected to this repo:

- **Pull requests and other branches** run `npm run deploy:preview`: build, apply any pending D1 migrations to the preview database (`synx-preview`), then `wrangler preview`.
- **`main`** runs `npm run deploy`: build, apply any pending D1 migrations to production, then `wrangler deploy`.

### Database schema and migrations

The app stores its data in a Cloudflare D1 (SQLite) database named `synx-db`. The schema lives in numbered SQL files in [`backend/migrations/`](backend/migrations/), and Wrangler records which ones have run in a `d1_migrations` table inside the database. `backend/migrations/0000_baseline.sql` is the full schema as it existed in production on Oct 27, 2026, and `backend/migrations/0001_indexes.sql` adds indexes for the busiest queries.

#### Change the schema

1. Create a new numbered migration file and write the SQL in it:
   ```bash
   npx wrangler d1 migrations create synx-db <short_name> --config backend/wrangler.jsonc
   ```
2. Apply it to your local dev database:
   ```bash
   npx wrangler d1 migrations apply synx-db --local --config backend/wrangler.jsonc --persist-to backend/.wrangler/state
   ```
3. Run the tests. They build their database from `backend/migrations/`, so they pick up the change automatically.

Rules:

- Never edit a migration that has already been applied. Fix mistakes with a new migration.
- Keep changes additive within a release (expand, then contract): add the new column or table first, ship code that uses it, and only drop the old one in a later release.
- Don't run DDL (`CREATE`/`ALTER`/`DROP`) from app code. The app assumes the schema from `backend/migrations/` is already in place.

#### Production

Production migrations run in the deploy pipeline, not by hand. `npm run deploy` (what Cloudflare Workers Builds runs on every push to `main`) builds the app, applies any pending migrations to the remote database, then deploys the Worker. If a migration fails, the deploy stops before the new code goes live. To see which migrations production has applied (read-only):

```bash
npx wrangler d1 migrations list synx-db --remote --config backend/wrangler.jsonc
```

## Versioning and changelogs

The web and mobile apps have separate SemVer version lines: minor versions for features, patch versions for fixes, and major versions for breaking changes. The full rules, including when to bump and the release checklist, are in [`AGENTS.md`](AGENTS.md).

- **Web**: `WEB_VERSION` and the What's New entries are in the [web changelog](web/app/constants/changelog.ts). Bump it only for user-facing web changes.
- **Mobile**: `MOBILE_APP_VERSION` is in [`shared/mobile-version.ts`](shared/mobile-version.ts), and the release notes are in the [mobile changelog](mobile/src/constants/changelog.ts).
- Within each version, changelog items go NEW, then IMPR, then FIX. `test/changelog-order.test.ts` enforces this.

## Project structure

```
backend/                Cloudflare Worker API, Durable Objects, services, and D1 database layer
  api/                  REST and WebSocket API router and /api/v1 handlers
  durable-objects/      ListSyncDO WebSockets Hibernation hub and silent-push throttling
  services/             Auth, FCM, silent sync push, broadcasts, due reminders, guest access, TodoManager
  migrations/           D1 schema migrations
  server.ts             Worker entry: API/WS dispatch, React Router SSR, and scheduled crons
  wrangler.jsonc        Worker config: D1 & ListSyncDO bindings, cron triggers, rate limits, web assets
web/                    React Router + Tailwind CSS web frontend workspace
  app/                  Pages ($id.tsx is the main list page), components, features, changelog
  public/               Static public assets (.well-known, etc.)
shared/                 Code shared by web, backend, and mobile (synced into mobile/src/shared/)
mobile/                 Expo / React Native Android app
  src/                  Screens, components, widgets, services (realtimeSync, silentSync, offlineOutbox), API client
  scripts/              sync-shared, sync-version, google-services decode, EAS build comment
  plugins/              Expo config plugins (widget progress ring)
  .eas/workflows/       EAS Android preview build workflow
e2e/                    Playwright end-to-end test suite
.maestro/               Maestro Android end-to-end test flows and runner script
test/                   Vitest unit and Workers runtime integration tests
.github/scripts/        Android debug APK caching and repacking helpers for Maestro CI
scripts/                React Compiler bundle check & PKCE check scripts
docs/screenshots/       README screenshots
```

Rules for coding agents are in [`AGENTS.md`](AGENTS.md).

## License

Licensed under the [GNU Affero General Public License v3.0 or later (AGPL-3.0-or-later)](LICENSE).
