import path from 'node:path';
import { defineConfig } from 'vitest/config';
import { cloudflareTest, readD1Migrations } from '@cloudflare/vitest-plugin';

const NODE_ONLY_TESTS = ['test/no-circular-imports.test.ts'];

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
          exclude: NODE_ONLY_TESTS,
          setupFiles: ['./test/apply-migrations.ts'],
          testTimeout: 15_000,
        },
      },
    ],
  },
});
