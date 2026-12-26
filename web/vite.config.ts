import { reactRouter } from "@react-router/dev/vite";
import { cloudflare } from "@cloudflare/vite-plugin";
import { sentryCloudflareVitePlugin } from "@sentry/cloudflare/vite";
import { sentryReactRouter } from "@sentry/react-router/vite";
import babel from "vite-plugin-babel";
import { defineConfig, type PluginOption } from "vite";

export default defineConfig(async (configEnv) => {
  const hasSentryAuthToken = Boolean(process.env.SENTRY_AUTH_TOKEN?.trim());
  const sentryProjects = Array.from(
    new Set([
      process.env.SENTRY_PROJECT?.trim() || "synx-web",
      process.env.SENTRY_SERVER_PROJECT?.trim() || "synx-server",
    ]),
  );

  return {
    plugins: [
      cloudflare({
        viteEnvironment: { name: "ssr" },
        configPath: "../backend/wrangler.jsonc",
        persistState: { path: "../backend/.wrangler/state" },
      }),
      babel({
        include: [/[\\/]app[\\/].*\.[jt]sx?$/],
        exclude: [/node_modules/, /\.test\.[jt]sx?$/, /\.server\.[jt]sx?$/],
        babelConfig: {
          presets: [
            ["@babel/preset-typescript", { isTSX: true, allExtensions: true }],
          ],
          plugins: ["babel-plugin-react-compiler"],
        },
      }),
      reactRouter(),
      sentryCloudflareVitePlugin({
        wranglerConfigPath: "../backend/wrangler.jsonc",
      }),
      ...(hasSentryAuthToken
        ? await sentryReactRouter(
            {
              org: process.env.SENTRY_ORG || "synverse",
              project: sentryProjects,
              authToken: process.env.SENTRY_AUTH_TOKEN,
              sourcemaps: {
                // Remove client maps after upload so they are never served publicly,
                // while leaving server maps intact for Wrangler's upload_source_maps.
                filesToDeleteAfterUpload: ["build/client/**/*.map"],
              },
            },
            configEnv,
          )
        : []),
    ].filter(Boolean) as PluginOption[],
    ssr: {
      resolve: {
        conditions: ["workerd", "worker", "browser"],
      },
    },
    resolve: {
      tsconfigPaths: true,
      mainFields: ["browser", "module", "main"],
    },
    build: {
      minify: true,
    },
  };
});
