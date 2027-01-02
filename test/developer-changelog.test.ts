import { describe, expect, it } from 'vitest';
import developerChangelogRaw from '../docs/developer-changelog.md?raw';
import {
  checkDeveloperChangelog,
  findCrossSectionDuplicates,
  findUnrecordedCommits,
  formatReport,
  parseCliArgs,
  parseDeveloperChangelog,
} from '../scripts/check-developer-changelog.mjs';

describe('developer changelog parser and validator', () => {
  it('allows repeating a SHA within the same section across User-facing and Database subsections', () => {
    const fixture = [
      '# Developer changelog',
      '',
      'Intro text mentioning `deadbee` should be ignored before the first section.',
      '',
      '## 2027-01-01 — Web v8.0.0',
      '',
      '### User-facing',
      '',
      '- Web: Shipped reminders overhaul (`abc1234`, PR 700).',
      '',
      '### Internal',
      '',
      '- Backend: Refactored reminder queue (`def5678`, PR 701).',
      '',
      '### Database',
      '',
      '- `0042_reminders.sql`: Added index (`abc1234`, PR 700).',
      '',
      '## 2026-12-31 — no version bump (`999aaaa`)',
      '',
      "Shipped without a What's New update.",
      '',
      '- CI: Updated workflow (`999aaaa`, PR 699).',
    ].join('\n');

    const parsed = parseDeveloperChangelog(fixture);
    expect(parsed.sections).toHaveLength(2);
    expect(parsed.recordedShas).toEqual(['abc1234', 'def5678', '999aaaa']);
    expect(findCrossSectionDuplicates(parsed.sections)).toEqual([]);

    const result = checkDeveloperChangelog(fixture, [
      { sha: '999aaaa1111111', date: '2026-12-31', subject: 'ci: update workflow' },
      { sha: 'abc12342222222', date: '2027-01-01', subject: 'feat: reminders overhaul' },
      { sha: 'def56783333333', date: '2027-01-01', subject: 'refactor: reminder queue' },
    ]);
    expect(result.ok).toBe(true);
    expect(result.duplicates).toEqual([]);
    expect(result.unrecordedCommits).toEqual([]);
  });

  it('flags cross-section duplicate SHAs and fails validation', () => {
    const fixture = [
      '## 2027-01-02 — Web v8.0.1',
      '',
      '### User-facing',
      '',
      '- Web: Follow-up tweak (`abc1234`, PR 702).',
      '',
      '## 2027-01-01 — Web v8.0.0',
      '',
      '### User-facing',
      '',
      '- Web: Initial release (`abc1234`, PR 700).',
      '- Shared: Added helper (`111bbbb`, PR 701).',
    ].join('\n');

    const result = checkDeveloperChangelog(fixture);
    expect(result.ok).toBe(false);
    expect(result.duplicates).toEqual([
      {
        sha: 'abc1234',
        sections: [
          { heading: '## 2027-01-02 — Web v8.0.1', line: 1 },
          { heading: '## 2027-01-01 — Web v8.0.0', line: 7 },
        ],
      },
    ]);
  });

  it('reports unrecorded commits in chronological order and respects ignoreSelf/strict', () => {
    const recorded = ['aaa1111', 'bbb2222'];
    const commits = [
      { sha: 'aaa11110000000', date: '2026-12-30', subject: 'feat: first' },
      { sha: 'ccc33330000000', date: '2026-12-31', subject: 'fix: second' },
      {
        sha: 'ddd44440000000',
        date: '2027-01-01',
        subject: 'docs: sync developer changelog',
        changelogOnly: true,
      },
      { sha: 'bbb22220000000', date: '2027-01-01', subject: 'chore: third' },
      { sha: 'eee55550000000', date: '2027-01-02', subject: 'feat: fourth' },
    ];

    expect(findUnrecordedCommits(recorded, commits).map((commit) => commit.sha)).toEqual([
      'ccc33330000000',
      'ddd44440000000',
      'eee55550000000',
    ]);

    expect(
      findUnrecordedCommits(recorded, commits, { ignoreSelf: true }).map((commit) => commit.sha),
    ).toEqual(['ccc33330000000', 'eee55550000000']);

    const fixture = [
      '## 2027-01-01 — no version bump (`bbb2222`)',
      '- Shared: Recorded (`aaa1111`, `bbb2222`).',
    ].join('\n');

    const informational = checkDeveloperChangelog(fixture, commits, { strict: false });
    expect(informational.ok).toBe(true);
    expect(informational.unrecordedCommits).toHaveLength(3);

    const strict = checkDeveloperChangelog(fixture, commits, { strict: true });
    expect(strict.ok).toBe(false);

    const report = formatReport(informational, {
      file: 'docs/developer-changelog.md',
      base: 'HEAD',
      strict: false,
      ignoreSelf: false,
    });
    expect(report).toContain('ddd4444 2027-01-01 docs: sync developer changelog [changelog-only]');
  });

  it('parses CLI flags accurately', () => {
    expect(parseCliArgs([])).toEqual({
      base: 'HEAD',
      file: 'docs/developer-changelog.md',
      strict: false,
      ignoreSelf: false,
      help: false,
    });

    expect(parseCliArgs(['--base', 'origin/main', '--strict', '--ignore-self'])).toEqual({
      base: 'origin/main',
      file: 'docs/developer-changelog.md',
      strict: true,
      ignoreSelf: true,
      help: false,
    });

    expect(parseCliArgs(['--base=main', '--file=custom.md'])).toEqual({
      base: 'main',
      file: 'custom.md',
      strict: false,
      ignoreSelf: false,
      help: false,
    });

    expect(() => parseCliArgs(['--base', '--strict'])).toThrow(/Invalid --base ref/);
    expect(() => parseCliArgs(['--unknown'])).toThrow(/Unknown argument/);
  });

  it('validates the real docs/developer-changelog.md has zero cross-section duplicate SHAs', () => {
    const result = checkDeveloperChangelog(developerChangelogRaw);
    expect(result.sectionCount).toBeGreaterThan(0);
    expect(result.recordedCount).toBeGreaterThan(0);
    expect(result.duplicates).toEqual([]);
    expect(result.ok).toBe(true);
  });
});
