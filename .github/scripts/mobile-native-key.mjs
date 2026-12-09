#!/usr/bin/env node
/**
 * Computes the deterministic native cache key for the cached Android debug APK.
 *
 * Uses Expo's @expo/fingerprint (matching mobile/app.json's fingerprint policy)
 * and folds in build-time inputs baked into the native APK that @expo/fingerprint
 * may omit (EXPO_PUBLIC_* env vars, dummy google-services.json, ABI, prebuild/Gradle
 * flags, installed react-native / hermes-compiler versions, mobile/assets/*, and
 * native-affecting build scripts). JS application source is intentionally excluded
 * so JS-only PRs hit the cached APK.
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, "../..");
const mobileDir = path.join(repoRoot, "mobile");
const require = createRequire(import.meta.url);

function sha256Buffer(buf) {
  return crypto.createHash("sha256").update(buf).digest("hex");
}

function sha256File(filePath) {
  if (!fs.existsSync(filePath)) return null;
  return sha256Buffer(fs.readFileSync(filePath));
}

function hashDirectoryFiles(dirPath, baseDir = dirPath) {
  if (!fs.existsSync(dirPath)) return [];
  const entries = [];
  for (const item of fs.readdirSync(dirPath, { withFileTypes: true })) {
    const full = path.join(dirPath, item.name);
    if (item.isDirectory()) {
      entries.push(...hashDirectoryFiles(full, baseDir));
    } else if (item.isFile()) {
      entries.push({
        path: path.relative(baseDir, full).replace(/\\/g, "/"),
        sha256: sha256File(full),
      });
    }
  }
  return entries.sort((a, b) => a.path.localeCompare(b.path));
}

function readPackageVersion(pkgName, searchPaths) {
  const pkgPath = require.resolve(`${pkgName}/package.json`, { paths: searchPaths });
  return JSON.parse(fs.readFileSync(pkgPath, "utf8")).version;
}

function readMobileAppVersion() {
  const versionPath = path.join(repoRoot, "shared/mobile-version.ts");
  if (!fs.existsSync(versionPath)) return null;
  const match = fs.readFileSync(versionPath, "utf8").match(/MOBILE_APP_VERSION\s*=\s*"([^"]+)"/);
  return match ? match[1] : null;
}

async function main() {
  const fpPkgPath = require.resolve("@expo/fingerprint", { paths: [mobileDir, repoRoot] });
  const { createFingerprintAsync } = require(fpPkgPath);

  const fingerprint = await createFingerprintAsync(mobileDir, { platforms: ["android"] });

  const expoPublicEnv = Object.fromEntries(
    Object.entries(process.env)
      .filter(([k]) => k.startsWith("EXPO_PUBLIC_"))
      .sort(([a], [b]) => a.localeCompare(b))
  );

  const reactNativePkgPath = require.resolve("react-native/package.json", {
    paths: [mobileDir, repoRoot],
  });
  const reactNativeDir = path.dirname(reactNativePkgPath);

  const extraInputs = {
    cacheSchemaVersion: 2,
    abi: "x86_64",
    expoPublic: expoPublicEnv,
    googleServicesSha256: sha256File(path.join(mobileDir, "google-services.json")),
    buildFlags: {
      prebuild: "npx expo prebuild --platform android --non-interactive",
      gradle: "./gradlew assembleDebug -PreactNativeArchitectures=x86_64 -PreactNativeDevServerIp=127.0.0.1",
      debuggableVariants: "[]",
      gradleCaching: "org.gradle.caching=true",
    },
    versions: {
      reactNative: JSON.parse(fs.readFileSync(reactNativePkgPath, "utf8")).version,
      hermesCompiler: readPackageVersion("hermes-compiler", [reactNativeDir, mobileDir, repoRoot]),
      expo: readPackageVersion("expo", [mobileDir, repoRoot]),
      expoWidgets: readPackageVersion("expo-widgets", [mobileDir, repoRoot]),
    },
    mobileVersion: readMobileAppVersion(),
    mobileAssets: hashDirectoryFiles(path.join(mobileDir, "assets")),
    nativeScripts: {
      patchExpoWidgets: sha256File(path.join(mobileDir, "scripts/patch-expo-widgets.js")),
      syncVersion: sha256File(path.join(mobileDir, "scripts/sync-version.js")),
    },
  };

  const extraHash = sha256Buffer(Buffer.from(JSON.stringify(extraInputs), "utf8"));
  const cacheKey = `native-apk-v1-x86_64-${fingerprint.hash.slice(0, 16)}-${extraHash.slice(0, 16)}`;

  console.log(`Native APK cache key: ${cacheKey}`);
  console.log(`@expo/fingerprint (android): ${fingerprint.hash}`);
  console.log(`Extra build inputs hash: ${extraHash}`);
  console.log(`Extra build inputs: ${JSON.stringify(extraInputs)}`);

  if (process.env.GITHUB_OUTPUT) {
    fs.appendFileSync(
      process.env.GITHUB_OUTPUT,
      `key=${cacheKey}\nfingerprint=${fingerprint.hash}\nextra_hash=${extraHash}\n`
    );
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
