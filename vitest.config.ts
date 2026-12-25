import path from "node:path";
import { defineConfig } from "vitest/config";
import { cloudflareTest, readD1Migrations } from "@cloudflare/vitest-plugin";

export default defineConfig({
  plugins: [
    cloudflareTest(async () => {
      // Tests build their D1 schema from the same backend/migrations/ folder that
      // production uses, so the test schema can't drift from the real one.
      const migrations = await readD1Migrations(
        path.join(import.meta.dirname, "backend", "migrations")
      );
      return {
        main: "./test/dummy-worker.ts",
        wrangler: { configPath: "./backend/wrangler.jsonc" },
        miniflare: {
          // Test-only binding, read by test/apply-migrations.ts.
          bindings: { TEST_MIGRATIONS: migrations },
        },
      };
    }),
  ],
  resolve: {
    tsconfigPaths: true,
  },
  test: {
    include: ["test/**/*.test.ts"],
    setupFiles: ["./test/apply-migrations.ts"],
    testTimeout: 15_000,
  },
});
