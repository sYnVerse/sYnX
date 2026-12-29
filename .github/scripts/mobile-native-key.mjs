#!/usr/bin/env node
/**
 * Computes the deterministic native cache key for the cached Android debug APK.
 *
 * Uses Expo's @expo/fingerprint (matching mobile/app.json's fingerprint policy)
 * and folds in build-time inputs baked into the native APK that @expo/fingerprint
 * may omit:
 *   - EXPO_PUBLIC_* env vars
 *   - dummy google-services.json
 *   - target ABI (x86_64)
 *   - workflow build-apk env/step spec from .github/workflows/mobile-e2e.yml
 *   - installed react-native / hermes-compiler / expo / expo-widgets versions
 *   - native icon/splash/notification asset paths referenced by mobile/app.json
 *     (notification-icon.png is omitted by @expo/fingerprint)
 *   - mobile/plugins/** and mobile/app.config.js (also tracked by @expo/fingerprint)
 *   - mobile/scripts/patch-expo-widgets.js and mobile/scripts/sync-version.js
 *
 * JS application source (including widget UI layouts under mobile/src/widgets/,
 * whose bundles in res/raw/expo_widgets_* are rebuilt on repack while native
 * AppWidgetProvider XML only depends on app.json) is intentionally excluded.
 * Bump cacheSchemaVersion whenever the .cache/native-apk payload layout changes.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '../..');
const mobileDir = path.join(repoRoot, 'mobile');
const require = createRequire(import.meta.url);

function sha256Buffer(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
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
        path: path.relative(baseDir, full).replace(/\\/g, '/'),
        sha256: sha256File(full),
      });
    }
  }
  return entries.sort((a, b) => a.path.localeCompare(b.path));
}

function readPackageVersion(pkgName, searchPaths) {
  const pkgPath = require.resolve(`${pkgName}/package.json`, { paths: searchPaths });
  return JSON.parse(fs.readFileSync(pkgPath, 'utf8')).version;
}

function readMobileAppVersion() {
  const versionPath = path.join(repoRoot, 'shared/mobile-version.ts');
  if (!fs.existsSync(versionPath)) return null;
  const match = fs
    .readFileSync(versionPath, 'utf8')
    .match(/MOBILE_APP_VERSION\s*=\s*['"]([^'"]+)['"]/);
  return match ? match[1] : null;
}

function readNativeAssetsFromAppJson() {
  const appJsonPath = path.join(mobileDir, 'app.json');
  const appJson = JSON.parse(fs.readFileSync(appJsonPath, 'utf8'));
  const expo = appJson.expo || {};
  const assetRefs = new Set();
  const addRef = (v) => {
    if (typeof v === 'string' && (v.startsWith('./assets/') || v.startsWith('assets/'))) {
      assetRefs.add(v.replace(/^\.\//, ''));
    }
  };

  addRef(expo.icon);
  addRef(expo.android?.adaptiveIcon?.foregroundImage);
  addRef(expo.android?.adaptiveIcon?.backgroundImage);
  addRef(expo.android?.adaptiveIcon?.monochromeImage);
  for (const pluginEntry of expo.plugins || []) {
    if (Array.isArray(pluginEntry) && pluginEntry[1] && typeof pluginEntry[1] === 'object') {
      addRef(pluginEntry[1].image);
      addRef(pluginEntry[1].icon);
    }
  }

  return Array.from(assetRefs)
    .sort((a, b) => a.localeCompare(b))
    .map((relPath) => ({
      path: relPath,
      sha256: sha256File(path.join(mobileDir, relPath)),
    }));
}

function readWorkflowBuildSpec() {
  const yamlPkg = require.resolve('js-yaml', { paths: [repoRoot, mobileDir] });
  const yaml = require(yamlPkg);
  const workflowPath = path.join(repoRoot, '.github/workflows/mobile-e2e.yml');
  const doc = yaml.load(fs.readFileSync(workflowPath, 'utf8'));
  const buildJob = doc?.jobs?.['build-apk'];
  if (!buildJob) {
    throw new Error('build-apk job not found in .github/workflows/mobile-e2e.yml');
  }
  const steps = buildJob.steps || [];
  const nativeStepNames = [
    'Sync shared modules and version',
    'Ensure dummy google-services.json for prebuild',
    'Prebuild Android project',
    'Embed JS bundle and enable Gradle build cache',
    'Build Android debug APK (x86_64)',
  ];
  const stepByName = new Map(steps.filter((s) => s.name).map((s) => [s.name, s]));
  const missingSteps = nativeStepNames.filter((name) => !stepByName.has(name));
  if (missingSteps.length > 0) {
    throw new Error(
      `Missing expected build-apk steps in .github/workflows/mobile-e2e.yml: ${missingSteps.join(', ')}`,
    );
  }
  const nativeStepSet = new Set(nativeStepNames);
  const nativeSteps = steps
    .filter((s) => nativeStepSet.has(s.name))
    .map((s) => ({
      name: s.name,
      workingDirectory: s['working-directory'] || null,
      env: s.env || null,
      run: s.run || null,
    }));
  const setupNodeStep = steps.find(
    (s) => typeof s.uses === 'string' && s.uses.startsWith('actions/setup-node@'),
  );
  const setupJavaStep = steps.find(
    (s) => typeof s.uses === 'string' && s.uses.startsWith('actions/setup-java@'),
  );
  if (!setupNodeStep || !setupJavaStep) {
    throw new Error('Expected actions/setup-node and actions/setup-java steps in build-apk');
  }
  return {
    jobEnv: buildJob.env || null,
    toolchain: {
      setupNode: { uses: setupNodeStep.uses, with: setupNodeStep.with || null },
      setupJava: { uses: setupJavaStep.uses, with: setupJavaStep.with || null },
    },
    nativeSteps,
  };
}

async function main() {
  const fpPkgPath = require.resolve('@expo/fingerprint', { paths: [mobileDir, repoRoot] });
  const { createFingerprintAsync } = require(fpPkgPath);

  const fingerprint = await createFingerprintAsync(mobileDir, { platforms: ['android'] });

  const expoPublicEnv = Object.fromEntries(
    Object.entries(process.env)
      .filter(([k]) => k.startsWith('EXPO_PUBLIC_'))
      .sort(([a], [b]) => a.localeCompare(b)),
  );

  const reactNativePkgPath = require.resolve('react-native/package.json', {
    paths: [mobileDir, repoRoot],
  });
  const reactNativeDir = path.dirname(reactNativePkgPath);

  const extraInputs = {
    cacheSchemaVersion: 3,
    abi: 'x86_64',
    expoPublic: expoPublicEnv,
    googleServicesSha256: sha256File(path.join(mobileDir, 'google-services.json')),
    workflowBuildSpecSha256: sha256Buffer(
      Buffer.from(JSON.stringify(readWorkflowBuildSpec()), 'utf8'),
    ),
    versions: {
      reactNative: JSON.parse(fs.readFileSync(reactNativePkgPath, 'utf8')).version,
      hermesCompiler: readPackageVersion('hermes-compiler', [reactNativeDir, mobileDir, repoRoot]),
      expo: readPackageVersion('expo', [mobileDir, repoRoot]),
      expoWidgets: readPackageVersion('expo-widgets', [mobileDir, repoRoot]),
    },
    mobileVersion: readMobileAppVersion(),
    nativeAssets: readNativeAssetsFromAppJson(),
    appConfigSha256: sha256File(path.join(mobileDir, 'app.config.js')),
    mobilePlugins: hashDirectoryFiles(path.join(mobileDir, 'plugins')),
    nativeScripts: {
      patchExpoWidgets: sha256File(path.join(mobileDir, 'scripts/patch-expo-widgets.js')),
      syncVersion: sha256File(path.join(mobileDir, 'scripts/sync-version.js')),
    },
  };

  const extraHash = sha256Buffer(Buffer.from(JSON.stringify(extraInputs), 'utf8'));
  const cacheKey = `native-apk-v1-x86_64-${fingerprint.hash.slice(0, 16)}-${extraHash.slice(0, 16)}`;

  console.log(`Native APK cache key: ${cacheKey}`);
  console.log(`@expo/fingerprint (android): ${fingerprint.hash}`);
  console.log(`Extra build inputs hash: ${extraHash}`);
  console.log(`Extra build inputs: ${JSON.stringify(extraInputs)}`);

  if (process.env.GITHUB_OUTPUT) {
    fs.appendFileSync(
      process.env.GITHUB_OUTPUT,
      `key=${cacheKey}\nfingerprint=${fingerprint.hash}\nextra_hash=${extraHash}\n`,
    );
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
