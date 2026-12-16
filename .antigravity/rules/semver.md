# Software Versioning & Breaking Change Rules for Antigravity AI

Antigravity AI Coding Assistant Rule: Maintain strict Semantic Versioning (SemVer) and track breaking changes across Web and Mobile platforms.

Current Baselines:
- Web: `v5.1.1`
- Mobile: `v3.0.1`

## 1. Semantic Versioning (SemVer) Format
Format: **MAJOR.MINOR.PATCH**
* **MAJOR**: Bumps for incompatible API changes (breaking changes). Resets Minor/Patch to 0. (e.g., `1.5.3` -> `2.0.0`)
* **MINOR**: Bumps for backward-compatible features. Resets Patch to 0. (e.g., `1.5.3` -> `1.6.0`)
* **PATCH**: Bumps for backward-compatible bug fixes. (e.g., `1.5.3` -> `1.5.4`)
* **Qualifiers**: Pre-releases use hyphens (`1.0.0-beta.1`); build metadata uses plus signs (`1.0.0+build12`).

## 2. Breaking Change Checklist (Requires MAJOR Bump)
A breaking change is any modification requiring downstream users to update their code to prevent compilation or runtime failures.

### Compile-Time / Code Level
* **Deletions**: Removing a public class, function, method, variable, or endpoint.
* **Renamings**: Changing the name or casing of any public identifier.
* **Signature Mutations**: Changing argument types, return types, or removing arguments.
* **Strict Parameters**: Adding required arguments to existing functions without default values.
* **Access Restrictions**: Changing public exposure to private, protected, or internal.

### Runtime / Behavioral
* **Input Tightening**: Rejecting data formats or inputs that were previously accepted.
* **Error Mutations**: Throwing new, unhandled exception types, or altering existing error models.
* **Output Structural Changes**: Changing return data shapes, keys, or formats (e.g., date formats).
* **Side-Effect Shifts**: Changing the default execution logic or outcome of an existing routine.

### Data & Architecture
* **API Payloads**: Dropping JSON keys or mutating their data types in responses.
* **Storage Schema**: Dropping DB columns, altering column types, or adding non-null constraints without defaults (`migrations/`).
* **Configuration**: Removing or renaming required environment variables or configuration keys.

## 3. Release-Based Versioning Policy
- **Bump Whenever a Change Goes Out to Users**: Bump the version for every user-facing release, even on the same calendar day as the previous release. A same-day hotfix gets a **patch** bump, or a **minor** bump if it changes the UI.
- **Append Only to Unreleased Versions**: Only add changes to an existing version's changelog entry in `web/app/constants/changelog.ts` or `mobile/src/constants/changelog.ts` while that version is still unreleased. A mobile version counts as released only when it ships to real users, not when it merges to `main`.
- **Dates & Separate Surfaces**: Changelog dates stay plain Pacific calendar dates (`America/Los_Angeles`) for the day of release, and several versions can share the same date. Web and mobile versions stay separate, and a surface is bumped only when that PR changes it.
