# Software Versioning & Release Policy

## 1. Semantic Versioning (SemVer) Format
Format: **MAJOR.MINOR.PATCH**
* **MAJOR**: Bumps for incompatible API changes (breaking changes).
* **MINOR**: Bumps for backward-compatible features.
* **PATCH**: Bumps for backward-compatible bug fixes.

## 2. Release-Based Versioning Policy (CRITICAL)
- **Bump whenever a change goes out to users**: Bump the version for every user-facing release, even on the same calendar day as the previous release. A same-day hotfix gets a **patch** bump, or a **minor** bump if it changes the UI.
- **Append only to unreleased versions**: Only add changes to an existing version's changelog entry in `web/app/constants/changelog.ts` or `mobile/src/constants/changelog.ts` while that version is still unreleased. A mobile version counts as released only when it ships to real users, not when it merges to `main`.
- **Dates and separate surfaces**: Changelog dates stay plain Pacific calendar dates (`America/Los_Angeles`) for the day of release, and several versions can share the same date. Web and mobile versions stay separate, and a surface is bumped only when that PR changes it.
