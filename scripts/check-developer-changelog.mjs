import { pathToFileURL } from 'node:url';

export const DEFAULT_CHANGELOG_PATH = 'docs/developer-changelog.md';
export const DEFAULT_BASE_REF = 'HEAD';
const SHA_LENGTH = 7;
const BACKTICKED_SHA_PATTERN = /`([0-9a-f]{7})`/g;

/**
 * Extract all backticked 7-char lowercase commit SHAs appearing in a line.
 *
 * @param {string} line
 * @returns {string[]}
 */
export function extractCommitShas(line) {
  const matches = [];
  for (const match of line.matchAll(BACKTICKED_SHA_PATTERN)) {
    matches.push(match[1]);
  }
  return matches;
}

/**
 * Parse `docs/developer-changelog.md` into `## ` sections with unique 7-char
 * commit SHAs per section. Repeating a SHA across subsections within the same
 * `## ` section (for example, `### User-facing` and `### Database`) is allowed
 * and deduplicated within that section.
 *
 * @param {string} markdown
 * @returns {{
 *   sections: Array<{ heading: string; line: number; shas: string[] }>;
 *   recordedShas: string[];
 * }}
 */
export function parseDeveloperChangelog(markdown) {
  /** @type {Array<{ heading: string; line: number; shaSet: Set<string> }>} */
  const rawSections = [];
  /** @type {Set<string>} */
  const allShas = new Set();

  const lines = markdown.split(/\r?\n/);
  /** @type {{ heading: string; line: number; shaSet: Set<string> } | null} */
  let current = null;

  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    if (line.startsWith('## ')) {
      current = { heading: line.trim(), line: index + 1, shaSet: new Set() };
      rawSections.push(current);
    }
    if (!current) continue;

    for (const sha of extractCommitShas(line)) {
      current.shaSet.add(sha);
      allShas.add(sha);
    }
  }

  return {
    sections: rawSections.map((section) => ({
      heading: section.heading,
      line: section.line,
      shas: [...section.shaSet],
    })),
    recordedShas: [...allShas],
  };
}

/**
 * Find commit SHAs that appear in two or more distinct `## ` sections.
 *
 * @param {Array<{ heading: string; line: number; shas: string[] }>} sections
 * @returns {Array<{ sha: string; sections: Array<{ heading: string; line: number }> }>}
 */
export function findCrossSectionDuplicates(sections) {
  /** @type {Map<string, Array<{ heading: string; line: number }>>} */
  const occurrences = new Map();

  for (const section of sections) {
    const entry = { heading: section.heading, line: section.line };
    for (const sha of new Set(section.shas)) {
      const list = occurrences.get(sha) ?? [];
      list.push(entry);
      occurrences.set(sha, list);
    }
  }

  return [...occurrences.entries()]
    .filter(([, sectionRefs]) => sectionRefs.length > 1)
    .map(([sha, sectionRefs]) => ({ sha, sections: sectionRefs }))
    .sort((a, b) => a.sha.localeCompare(b.sha));
}

/**
 * Return commits (preserving the input chronological order) whose 7-char SHA
 * prefix is not recorded in `recordedShas`.
 *
 * @param {Iterable<string>} recordedShas
 * @param {Array<{ sha: string; date?: string; subject?: string; changelogOnly?: boolean }>} commits
 * @param {{ ignoreSelf?: boolean }} [options]
 * @returns {Array<{ sha: string; date?: string; subject?: string; changelogOnly?: boolean }>}
 */
export function findUnrecordedCommits(recordedShas, commits, options = {}) {
  const recordedSet = new Set(Array.from(recordedShas, (sha) => sha.slice(0, SHA_LENGTH)));
  const ignoreSelf = options.ignoreSelf === true;

  return commits.filter((commit) => {
    if (ignoreSelf && commit.changelogOnly) return false;
    return !recordedSet.has(commit.sha.slice(0, SHA_LENGTH));
  });
}

/**
 * Run both cross-section duplicate validation and unrecorded commit detection
 * purely from in-memory inputs.
 *
 * @param {string} markdown
 * @param {Array<{ sha: string; date?: string; subject?: string; changelogOnly?: boolean }>} [commits]
 * @param {{ ignoreSelf?: boolean; strict?: boolean }} [options]
 */
export function checkDeveloperChangelog(markdown, commits = [], options = {}) {
  const parsed = parseDeveloperChangelog(markdown);
  const duplicates = findCrossSectionDuplicates(parsed.sections);
  const unrecordedCommits = findUnrecordedCommits(parsed.recordedShas, commits, {
    ignoreSelf: options.ignoreSelf,
  });
  const ok = duplicates.length === 0 && (!options.strict || unrecordedCommits.length === 0);

  return {
    sectionCount: parsed.sections.length,
    recordedCount: parsed.recordedShas.length,
    recordedShas: parsed.recordedShas,
    duplicates,
    unrecordedCommits,
    ok,
  };
}

const BOOLEAN_FLAGS = new Map([
  ['--strict', 'strict'],
  ['--ignore-self', 'ignoreSelf'],
  ['--help', 'help'],
  ['-h', 'help'],
]);

const VALUE_FLAGS = new Map([
  ['--base', 'base'],
  ['--file', 'file'],
]);

/**
 * Parse a value flag (`--flag value` or `--flag=value`), returning null if `arg`
 * does not match any supported value flag.
 *
 * @param {string[]} argv
 * @param {number} index
 * @returns {{ key: 'base' | 'file'; value: string; nextIndex: number } | null}
 */
function parseValueFlag(argv, index) {
  const arg = argv[index];
  const eqIndex = arg.indexOf('=');
  const flag = eqIndex === -1 ? arg : arg.slice(0, eqIndex);
  const key = VALUE_FLAGS.get(flag);
  if (!key) return null;

  const value = eqIndex === -1 ? argv[index + 1] : arg.slice(eqIndex + 1);
  if (!value) throw new Error(`Missing value for ${flag}`);
  return {
    key: /** @type {'base' | 'file'} */ (key),
    value,
    nextIndex: eqIndex === -1 ? index + 1 : index,
  };
}

/**
 * Parse CLI arguments for `scripts/check-developer-changelog.mjs`.
 *
 * @param {string[]} argv
 */
export function parseCliArgs(argv) {
  const parsed = {
    base: DEFAULT_BASE_REF,
    file: DEFAULT_CHANGELOG_PATH,
    strict: false,
    ignoreSelf: false,
    help: false,
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    const boolKey = BOOLEAN_FLAGS.get(arg);
    if (boolKey) {
      parsed[/** @type {'strict' | 'ignoreSelf' | 'help'} */ (boolKey)] = true;
      continue;
    }

    const valueFlag = parseValueFlag(argv, i);
    if (!valueFlag) throw new Error(`Unknown argument: ${arg}`);

    parsed[valueFlag.key] = valueFlag.value;
    i = valueFlag.nextIndex;
  }

  if (parsed.base.startsWith('-')) {
    throw new Error(`Invalid --base ref: ${parsed.base}`);
  }

  return parsed;
}

/**
 * Format one unrecorded commit line for CLI output.
 *
 * @param {{ sha: string; date?: string; subject?: string; changelogOnly?: boolean }} commit
 * @returns {string}
 */
function formatCommitLine(commit) {
  const parts = [commit.sha.slice(0, SHA_LENGTH)];
  if (commit.date) parts.push(commit.date);
  if (commit.subject) parts.push(commit.subject);
  if (commit.changelogOnly) parts.push('[changelog-only]');
  return `  ${parts.join(' ')}`;
}

/**
 * Format duplicate SHA warnings for CLI output.
 *
 * @param {Array<{ sha: string; sections: Array<{ heading: string; line: number }> }>} duplicates
 * @returns {string[]}
 */
function formatDuplicateLines(duplicates) {
  return duplicates.map((dup) => {
    const where = dup.sections.map((section) => `L${section.line} ${section.heading}`).join(' | ');
    return `  ${dup.sha}: ${where}`;
  });
}

/**
 * Format a human-readable summary report for CLI output.
 *
 * @param {ReturnType<typeof checkDeveloperChangelog>} result
 * @param {{ file: string; base: string; strict: boolean; ignoreSelf: boolean }} meta
 * @returns {string}
 */
export function formatReport(result, meta) {
  const unrecordedLabel = meta.ignoreSelf
    ? 'Unrecorded commits (excluding changelog-only)'
    : 'Unrecorded commits';
  const lines = [
    `Developer changelog check (${meta.file}, base: ${meta.base})`,
    `- Recorded commits: ${result.recordedCount} (across ${result.sectionCount} sections)`,
    `- Cross-section duplicates: ${result.duplicates.length}`,
    ...formatDuplicateLines(result.duplicates),
    `- ${unrecordedLabel}: ${result.unrecordedCommits.length}`,
    ...result.unrecordedCommits.map(formatCommitLine),
  ];

  if (meta.strict && result.unrecordedCommits.length > 0) {
    lines.push('Error: unrecorded commits detected (--strict).');
  }
  if (result.duplicates.length > 0) {
    lines.push('Error: cross-section duplicate SHAs detected.');
  }

  return lines.join('\n');
}

/**
 * Split non-empty trimmed lines from git command stdout.
 *
 * @param {string} output
 * @returns {string[]}
 */
function splitNonEmptyLines(output) {
  return output
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
}

/**
 * Parse tab-delimited `git show --format=%h%x09%ad%x09%s` lines into a lookup map.
 *
 * @param {string} output
 * @returns {Map<string, { date: string; subject: string }>}
 */
function parseCommitMetaOutput(output) {
  /** @type {Map<string, { date: string; subject: string }>} */
  const metaByShortSha = new Map();
  for (const line of splitNonEmptyLines(output)) {
    const [shortSha, date = '', ...subjectParts] = line.split('\t');
    metaByShortSha.set(shortSha, { date, subject: subjectParts.join('\t') });
  }
  return metaByShortSha;
}

/**
 * Determine whether every file touched by a commit matches `changelogRelPath`.
 *
 * @param {string[]} touchedFiles
 * @param {string} changelogRelPath
 * @returns {boolean}
 */
function isChangelogOnlyCommit(touchedFiles, changelogRelPath) {
  return touchedFiles.length > 0 && touchedFiles.every((file) => file === changelogRelPath);
}

/**
 * Load commit metadata from git for every commit reachable from `base`
 * whose 7-char SHA is not yet recorded.
 *
 * @param {{ base: string; recordedShas: string[]; changelogRelPath: string }} params
 * @returns {Promise<Array<{ sha: string; date: string; subject: string; changelogOnly: boolean }>>}
 */
async function readUnrecordedGitCommits({ base, recordedShas, changelogRelPath }) {
  const { execFileSync } = await import('node:child_process');
  const recordedSet = new Set(recordedShas);

  const revListOutput = execFileSync('git', ['rev-list', '--reverse', base, '--'], {
    encoding: 'utf8',
  });
  const missingShas = splitNonEmptyLines(revListOutput).filter(
    (sha) => sha.length >= SHA_LENGTH && !recordedSet.has(sha.slice(0, SHA_LENGTH)),
  );

  if (missingShas.length === 0) return [];

  const env = { ...process.env, TZ: 'America/Los_Angeles' };
  const logOutput = execFileSync(
    'git',
    [
      'show',
      '--no-patch',
      '--format=%h%x09%ad%x09%s',
      '--date=format-local:%Y-%m-%d',
      ...missingShas,
    ],
    { encoding: 'utf8', env },
  );
  const metaByShortSha = parseCommitMetaOutput(logOutput);

  return missingShas.map((fullSha) => {
    const shortSha = fullSha.slice(0, SHA_LENGTH);
    const meta = metaByShortSha.get(shortSha) ?? { date: '', subject: '' };
    const touchedOutput = execFileSync(
      'git',
      [
        'diff-tree',
        '--no-commit-id',
        '--name-only',
        '-r',
        '-m',
        '--first-parent',
        '--root',
        fullSha,
      ],
      { encoding: 'utf8' },
    );
    return {
      sha: shortSha,
      date: meta.date,
      subject: meta.subject,
      changelogOnly: isChangelogOnlyCommit(splitNonEmptyLines(touchedOutput), changelogRelPath),
    };
  });
}

function usageText() {
  return [
    'Usage: node scripts/check-developer-changelog.mjs [options]',
    '',
    'Options:',
    '  --base <ref>    Git ref to scan (default: HEAD)',
    `  --file <path>   Developer changelog path (default: ${DEFAULT_CHANGELOG_PATH})`,
    '  --ignore-self   Exclude commits that only touch the developer changelog file',
    '  --strict        Exit non-zero when unrecorded commits exist',
    '  -h, --help      Show this help text',
  ].join('\n');
}

/**
 * CLI entrypoint.
 *
 * @param {string[]} [argv]
 */
export async function runCli(argv = process.argv.slice(2)) {
  const args = parseCliArgs(argv);
  if (args.help) {
    console.log(usageText());
    return 0;
  }

  const fs = await import('node:fs');
  const path = await import('node:path');
  const { execFileSync } = await import('node:child_process');

  const resolvedFile = path.resolve(process.cwd(), args.file);
  if (!fs.existsSync(resolvedFile)) {
    throw new Error(`Developer changelog not found at ${resolvedFile}`);
  }

  const repoRoot = execFileSync('git', ['rev-parse', '--show-toplevel'], {
    encoding: 'utf8',
  }).trim();
  const changelogRelPath = path.relative(repoRoot, resolvedFile).split(path.sep).join('/');

  const markdown = fs.readFileSync(resolvedFile, 'utf8');
  const parsed = parseDeveloperChangelog(markdown);
  const candidateCommits = await readUnrecordedGitCommits({
    base: args.base,
    recordedShas: parsed.recordedShas,
    changelogRelPath,
  });

  const result = checkDeveloperChangelog(markdown, candidateCommits, {
    ignoreSelf: args.ignoreSelf,
    strict: args.strict,
  });

  console.log(formatReport(result, args));
  return result.ok ? 0 : 1;
}

if (
  typeof process !== 'undefined' &&
  Array.isArray(process.argv) &&
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  runCli()
    .then((code) => {
      if (code !== 0) process.exit(code);
    })
    .catch((err) => {
      console.error(err instanceof Error ? err.message : String(err));
      process.exit(1);
    });
}
