# AGENTS.md

## Overview & Stack

Task management monorepo (`sYnX`) with:

- `web/` — React Router / Remix web app built for Cloudflare Workers.
- `backend/` — Cloudflare Worker API & D1 SQLite migrations (`backend/migrations/`).
- `mobile/` — Expo / React Native app (`mobile/src/shared/` synced from root `shared/`).
- `shared/` — Shared TypeScript domain code, version constants, and changelog data.
- `test/` — Vitest unit and Workers runtime integration tests.
- `e2e/` — Playwright end-to-end tests against local `wrangler dev`.
- `.maestro/` — Maestro Android E2E flows.

## Commands & Checks

CI (`.github/workflows/ci.yml` and `.github/workflows/web-e2e.yml`) runs these checks:

- `npm run lint` — Type-aware Oxlint (`oxlint --type-aware`) using `oxlint.config.ts` (`correctness: 'error'`, `suspicious: 'warn'`).
- `npm run fmt` — Format the repository with oxfmt (`oxfmt --write .`) using `oxfmt.config.ts` and `.editorconfig` (2-space indent, single quotes, trailing commas, `printWidth: 100`, LF). Run `cd mobile && npm run sync-version` after formatting `shared/` so `mobile/src/shared/` stays byte-identical.
- `npm run fmt:check` — Verify formatting without modifying files (`oxfmt --check .`); enforced in CI.
- `npm test -- --run --maxWorkers=2` — Vitest unit/integration suite.
- `npm run typecheck` — Type-check `web`, `backend`, and root (`tsc --noEmit`).
- `npm run typecheck:mobile-tests` — Type-check mobile-importing root tests (`test/tsconfig.mobile.json`).
- `npm run build` — Build `web` (and Worker server bundle under `web/build/server/`).
- `npm run check` — `typecheck` + `build` + `node scripts/verify-react-compiler-bundle.mjs` + `wrangler deploy --dry-run`.
- `npm run test:e2e` — Build and run Playwright E2E suite (`e2e/playwright.config.ts`). Individual suite: `npx playwright test -c e2e/playwright.config.ts e2e/<file>.spec.ts`.
- `npm --workspace=mobile run typecheck` — Mobile TypeScript check.
- `npm --workspace=mobile run lint` — Type-aware Oxlint run against `mobile/` using the shared `../oxlint.config.ts`.
- `cd mobile && npm run doctor` — Run after changing mobile deps or before mobile builds/releases (Node 22.13+). Fix SDK mismatches with `cd mobile && npx expo install --fix`. In CI, `expo-doctor` is a warning only; do not bump Expo/RN versions solely to clear patch-version drift unless asked.
- `cd mobile && npm run sync-version` — Syncs `shared/` -> `mobile/src/shared/` and `shared/mobile-version.ts` -> `mobile/package.json` / `mobile/app.json`.

Tests that import mobile/React Native code belong in `test/tsconfig.mobile.json` and the root `tsconfig.json` exclude list, not the web typecheck.

## Shared Code & Versioning (SemVer)

- **Sync rule**: Root `shared/` must stay byte-identical to `mobile/src/shared/`. Always run `cd mobile && npm run sync-version` after changing `shared/` or `shared/mobile-version.ts`.
- **SemVer (`MAJOR.MINOR.PATCH`)**: Feature batch -> minor; fixes -> patch; breaking changes -> major.
- **Release-based policy**: Bump the version whenever a change goes out to users (even on the same Pacific calendar day as the previous release; same-day hotfix -> patch, UI change -> minor). Only append to an existing version's changelog entry while that version is still unreleased. A mobile version counts as released only when shipped to real users, not when merged to `main`.
- **Separate surfaces**:
  - **Mobile**: Single source of truth is `shared/mobile-version.ts`. `mobile/app.config.js` drives Expo `version` (`versionName` / short version). Do not hand-edit EAS-managed `versionCode` / `buildNumber`.
  - **Web**: `WEB_VERSION` in `web/app/constants/changelog.ts` is separate; bump only for user-facing web changes.
- **Changelog order**: Within each version in `shared/changelog.ts`, items go `NEW` -> `IMPR` -> `FIX` with plain Pacific calendar dates (`America/Los_Angeles`, no timezone). Enforced by `test/changelog-order.test.ts`.
- **Pre-finish checklist**: version file -> `cd mobile && npm run sync-version` -> changelog -> tests.

### MCP Versioning

`MCP_SERVER_VERSION` in `backend/services/mcp-server.server.ts` follows independent SemVer paired with `docs/mcp-changelog.md` (Pacific `YYYY-MM-DD` dates). MCP-only changes do **not** require bumping `WEB_VERSION` or `MOBILE_VERSION`.

- **Patch (`1.0.x`)**: Bug fixes, validation/error message fixes, or telemetry/internal improvements with no tool schema changes.
- **Minor (`1.x.0`)**: New MCP tools, optional parameters, new resources/prompts, or new supported MCP protocol versions.
- **Major (`x.0.0`)**: Breaking tool renames, removed tools, or incompatible schema/auth changes.

### Internal Developer Changelog

- **Do not edit during normal PRs:** Feature, fix, chore, and refactor PRs must **not** edit `docs/developer-changelog.md` (avoids constant merge conflicts and pre-merge SHA guesses). Keep user-facing What's New files (`web/app/constants/changelog.ts`, `mobile/src/constants/changelog.ts`, `docs/mcp-changelog.md`) separate as usual.
- **Sync in batches:** Update `docs/developer-changelog.md` only in dedicated sync/backfill PRs (e.g., weekly or after a release).
- **Sync workflow:** Run `node scripts/check-developer-changelog.mjs` (or `npm run changelog:check`) to list every commit on `main` not yet recorded in `docs/developer-changelog.md` and verify zero cross-section duplicate SHAs. Record each unrecorded commit in plain language from its diff, grouped newest-first by Pacific calendar day (`America/Los_Angeles`, `YYYY-MM-DD`, no timezone suffix), tracking all four versioned surfaces (`Web`, `Mobile`, `Wear OS`, `MCP`) with surface prefixes (`Web`, `Mobile`, `Wear OS`, `MCP`, `Backend`, `Shared`, `CI`, `Docs`) and `### User-facing` / `### Internal` / `### Database` subsections (or `## YYYY-MM-DD — no version bump (<sha>)` with `Shipped without a What's New update.`).

## Database Schema (D1 Migrations)

Schema lives in `backend/migrations/` (numbered SQL files, baseline `0000_baseline.sql`):

- New schema change: `npx wrangler d1 migrations create synx-db <name> --config backend/wrangler.jsonc`, then `npm run db:migrate:local`.
- Tests build their DB from `backend/migrations/` (`test/apply-migrations.ts`); do not hand-write `CREATE TABLE` in tests.
- Never edit migrations already merged to `main`; fix with a new migration.
- Expand-and-contract within a release: keep changes additive; only drop/rename once no deployed web or mobile code relies on the old column/table.
- No DDL (`CREATE`/`ALTER`/`DROP`) or `PRAGMA` schema checks in app code; do not swallow schema errors in `try/catch`.
- Never run `wrangler d1 migrations apply` or `execute` with `--remote` by hand, and never run `npm run deploy` locally (Workers Builds applies production migrations on push to `main`). Read-only `npx wrangler d1 migrations list synx-db --remote --config backend/wrangler.jsonc` is safe.

## Worker Previews

PR previews deploy via `npm run deploy:preview` using `backend/wrangler.jsonc` (`previews` block) and `backend/wrangler.preview-migrations.jsonc`:

- Previews use `synx-preview` D1, never `synx-db`. If changing the preview DB, update both config files.
- Previews do not inherit production settings; add new bindings to `previews` pointed at preview-safe resources.
- Do not add notification secrets (Resend, Twilio, Firebase) or cron triggers to previews.
- Previews run on `workers.dev` behind Cloudflare Access. Do not move them to a `christran.io` hostname (`.christran.io` cookies would leak to preview code), and keep Access enabled so Version URLs stay protected.
- Sign-in is not enabled on previews yet; verify preview changes in guest mode.

## Local E2E Test Auth

- Gated strictly by `ALLOW_DEV_TEST_AUTH="true"` AND loopback host (`127.0.0.1` or `localhost`), requiring an explicit query param (`test_login=true`, `test_user_id`, or `userId`). Verified by `test/e2e-test-auth.test.ts`.
- `ALLOW_DEV_REDIRECTS` is only for OAuth dev redirects and never enables test auth bypass.

## Mobile UI

- Never place 4+ text/count pills in a single non-wrapping `flexDirection: "row"` inside mobile or two-pane sidebar containers (`ListsScreen`, etc.). Use a 2-column `flexWrap: "wrap"` grid or horizontal `ScrollView` with `numberOfLines={1}` for ~360dp phones and ~300dp unfolded sidebars.

## CodeScene MCP & Code Health

Use the CodeScene MCP server (`codescene`) as the Code Health gate alongside Oxlint and tests:

- **Setup & health check**: Authenticate via the MCP `login` tool (OAuth) or `CS_ACCESS_TOKEN`. Run `verify_installation` if any CodeScene MCP call fails to diagnose CLI or repo configuration issues.
- **Single-file review**: Run `code_health_review` (or `code_health_score`) on non-trivial source files you edit (skip unsupported types like `.sql`, `.json`, `.yaml`, `.md`, `.css`, `.sh`). Score bands: **10.0** optimal, **9.0–9.9** green, **4.0–8.9** yellow (technical debt), **1.0–3.9** red (severe debt).
- **Pre-commit safeguard**: Run `pre_commit_code_health_safeguard` with `git_repository_path` before creating commits. Fix any reported Code Health degradation before committing.
- **Pre-PR review**: Run `analyze_change_set` with `base_ref: "origin/main"` (or `"main"`) before opening or updating a PR. Resolve any degraded quality gate findings (for example, `Large Method` or `Bumpy Road Ahead` regressions introduced by formatting or edits) in a follow-up commit rather than rebasing commits listed in `.git-blame-ignore-revs`.
- **Backlog queries (when API-connected)**: Use `list_technical_debt_hotspots_for_project` and `list_technical_debt_goals_for_project` to prioritize refactoring targets.

## Git & Repo Hygiene

- Use Conventional Commit prefixes on commits and PR titles.
- PRs into `main` may use `Closes #N` / `Fixes #N`; PRs into a release branch must use `Part of #N`.
- Keep LF (`\n`) line endings only (enforced by `.editorconfig` and `oxfmt.config.ts`); verify `git diff --check` is clean.
- Bulk formatting commits are recorded in `.git-blame-ignore-revs`; do not rebase or rewrite those SHAs after recording them.
- Never push directly to `main` or merge PRs without authorization.
