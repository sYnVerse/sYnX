import path from 'node:path';
import { defineConfig } from 'vitest/config';
import { cloudflareTest, readD1Migrations } from '@cloudflare/vitest-plugin';

const NODE_ONLY_TESTS = ['test/no-circular-imports.test.ts'];
// Excluded only when the CI Web job sets SYNX_EXCLUDE_MOBILE_TESTS=1 so the
// Mobile job runs them once without hiding them from local `npm test` or
// `npm run test:mobile`. Cross-cutting shared tests (changelog-order,
// category-tag-emoji, phone-carriers, task-progress) intentionally stay in Web.
const MOBILE_ONLY_TESTS = [
  'test/mobile-*.test.ts',
  'test/android-*.test.ts',
  'test/widget-*.test.ts',
  'test/post-build-comment.test.ts',
];
const EXCLUDE_MOBILE_TESTS = process.env.SYNX_EXCLUDE_MOBILE_TESTS === '1';

function createWorkersPlugin() {
  return cloudflareTest(async () => {
    // Tests build their D1 schema from the same backend/migrations/ folder that
    // production uses, so the test schema can't drift from the real one.
    const migrations = await readD1Migrations(
      path.join(import.meta.dirname, 'backend', 'migrations'),
    );
    return {
      main: './test/dummy-worker.ts',
      wrangler: { configPath: './backend/wrangler.jsonc' },
      miniflare: {
        // Test-only binding, read by test/apply-migrations.ts.
        bindings: { TEST_MIGRATIONS: migrations },
      },
    };
  });
}

export default defineConfig({
  test: {
    projects: [
      {
        test: {
          name: 'node',
          environment: 'node',
          include: NODE_ONLY_TESTS,
          testTimeout: 15_000,
        },
      },
      {
        plugins: [createWorkersPlugin()],
        resolve: {
          tsconfigPaths: true,
        },
        test: {
          name: 'workers',
          include: ['test/**/*.test.ts'],
          exclude: EXCLUDE_MOBILE_TESTS
            ? [...NODE_ONLY_TESTS, ...MOBILE_ONLY_TESTS]
            : NODE_ONLY_TESTS,
          setupFiles: ['./test/apply-migrations.ts'],
          testTimeout: 15_000,
        },
      },
    ],
  },
});
