import fs from 'node:fs';
import path from 'node:path';
import { defineConfig } from 'vitest/config';
import { cloudflareTest, readD1Migrations } from '@cloudflare/vitest-plugin';

const NODE_ONLY_TESTS = ['test/no-circular-imports.test.ts', 'test/web-pwa-manifest.test.ts'];
const CROSS_CUTTING_MOBILE_NAMED_TESTS = new Set([
  'mobile-callback-route.test.ts',
  'mobile-version-endpoint.test.ts',
  'mobile-wishlist-client-unfurl.test.ts',
]);
// Excluded only when the CI Web job sets SYNX_EXCLUDE_MOBILE_TESTS=1 so the
// Mobile job runs them once without hiding them from local `npm test` or
// `npm run test:mobile`. Cross-cutting tests intentionally stay in Web:
// changelog-order, category-tag-emoji, phone-carriers, task-progress,
// mobile-callback-route, mobile-version-endpoint, and mobile-wishlist-client-unfurl.
const MOBILE_ONLY_TESTS = fs
  .readdirSync(path.resolve(import.meta.dirname, 'test'))
  .filter(
    (file) =>
      file === 'post-build-comment.test.ts' ||
      (/^(mobile|android|widget)-.*\.test\.ts$/.test(file) &&
        !CROSS_CUTTING_MOBILE_NAMED_TESTS.has(file)),
  )
  .map((file) => `test/${file}`);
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
          alias: [
            {
              find: /^expo$/,
              replacement: path.resolve(import.meta.dirname, 'test/helpers/expoStub.ts'),
            },
          ],
        },
        define: {
          __DEV__: 'false',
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
