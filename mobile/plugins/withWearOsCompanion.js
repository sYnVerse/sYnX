/**
 * Expo config plugin: preserves the `:wear` Wear OS companion module,
 * Google Play Services Wearable dependency, Kotlin Compose compiler classpath,
 * and `WAKE_LOCK` permission across `npx expo prebuild --clean` CNG builds.
 *
 * Kept as plain CommonJS so Expo prebuild and Node tests can load it directly.
 */
const {
  withAndroidManifest,
  withAppBuildGradle,
  withProjectBuildGradle,
  withSettingsGradle,
} = require('expo/config-plugins');

const WEAR_MODULE_NAME = ':wear';
const WEAR_PROJECT_DIR = '../wear';
const WEAR_PLAY_SERVICES_DEP = 'com.google.android.gms:play-services-wearable:20.0.1';
const WEAR_COMPOSE_PLUGIN_ID =
  'org.jetbrains.kotlin.plugin.compose:org.jetbrains.kotlin.plugin.compose.gradle.plugin';
const WEAR_FALLBACK_KOTLIN_VERSION = '2.3.21';
const WEAR_WAKE_LOCK_PERMISSION = 'android.permission.WAKE_LOCK';

const SETTINGS_INCLUDE_MARKER = "include ':wear'";
const SETTINGS_DIR_MARKER = "project(':wear').projectDir";

/**
 * Adds `include ':wear'` and maps its projectDir to `mobile/wear` (`../wear`
 * relative to `mobile/android`). Idempotent on repeated prebuild runs.
 */
function applySettingsGradle(contents) {
  let next = contents;
  const hasInclude = next.includes(SETTINGS_INCLUDE_MARKER) || next.includes('include(":wear")');
  const hasProjectDir =
    next.includes(SETTINGS_DIR_MARKER) || next.includes('project(":wear").projectDir');

  if (hasInclude && hasProjectDir) {
    return next;
  }

  const lines = [];
  if (!hasInclude) {
    lines.push(`include '${WEAR_MODULE_NAME}'`);
  }
  if (!hasProjectDir) {
    lines.push(
      `project('${WEAR_MODULE_NAME}').projectDir = new File(settingsDir, '${WEAR_PROJECT_DIR}')`,
    );
  }

  const separator = next.endsWith('\n') ? '\n' : '\n\n';
  next = `${next}${separator}// Added by mobile/plugins/withWearOsCompanion.js\n${lines.join('\n')}\n`;
  return next;
}

/**
 * Registers the Kotlin Compose compiler Gradle plugin classpath in the root
 * `android/build.gradle` `buildscript.dependencies` block so `:wear` can apply
 * `id("org.jetbrains.kotlin.plugin.compose")` matching Expo's Kotlin version.
 */
function applyProjectBuildGradle(contents) {
  if (
    contents.includes(WEAR_COMPOSE_PLUGIN_ID) ||
    contents.includes('compose-compiler-gradle-plugin')
  ) {
    return contents;
  }

  const classpathLine = `        classpath("${WEAR_COMPOSE_PLUGIN_ID}:\${findProperty('android.kotlinVersion') ?: findProperty('kotlinVersion') ?: '${WEAR_FALLBACK_KOTLIN_VERSION}'}")`;
  const kotlinClasspathRegex =
    /(^\s*classpath\s*\(?[^\n]*org\.jetbrains\.kotlin:kotlin-gradle-plugin[^\n]*$)/m;
  if (kotlinClasspathRegex.test(contents)) {
    return contents.replace(kotlinClasspathRegex, `$1\n${classpathLine}`);
  }

  const buildscriptDepsRegex = /(buildscript\s*\{[\s\S]*?dependencies\s*\{)/m;
  if (buildscriptDepsRegex.test(contents)) {
    return contents.replace(buildscriptDepsRegex, `$1\n${classpathLine}`);
  }

  return contents;
}

/**
 * Ensures the phone app's `android/app/build.gradle` declares the Google Play
 * Services Wearable dependency explicitly.
 */
function applyAppBuildGradle(contents) {
  if (contents.includes('com.google.android.gms:play-services-wearable')) {
    return contents;
  }

  const depLine = `    implementation("${WEAR_PLAY_SERVICES_DEP}")`;
  const depsBlockRegex = /(^\s*dependencies\s*\{)/m;
  if (depsBlockRegex.test(contents)) {
    return contents.replace(depsBlockRegex, `$1\n${depLine}`);
  }

  return `${contents}\n\ndependencies {\n${depLine}\n}\n`;
}

/**
 * Ensures `android.permission.WAKE_LOCK` is declared in the manifest without
 * duplicating existing entries.
 */
function ensureWakeLockPermission(androidManifest) {
  const manifest = androidManifest.manifest ?? (androidManifest.manifest = {});
  const usesPermissions = manifest['uses-permission'] ?? (manifest['uses-permission'] = []);
  const alreadyPresent = usesPermissions.some(
    (entry) => entry?.$?.['android:name'] === WEAR_WAKE_LOCK_PERMISSION,
  );
  if (!alreadyPresent) {
    usesPermissions.push({
      $: { 'android:name': WEAR_WAKE_LOCK_PERMISSION },
    });
  }
  return androidManifest;
}

function withWearOsCompanion(config) {
  let nextConfig = config;

  nextConfig = withSettingsGradle(nextConfig, (cfg) => {
    cfg.modResults.contents = applySettingsGradle(cfg.modResults.contents);
    return cfg;
  });

  nextConfig = withProjectBuildGradle(nextConfig, (cfg) => {
    cfg.modResults.contents = applyProjectBuildGradle(cfg.modResults.contents);
    return cfg;
  });

  nextConfig = withAppBuildGradle(nextConfig, (cfg) => {
    cfg.modResults.contents = applyAppBuildGradle(cfg.modResults.contents);
    return cfg;
  });

  nextConfig = withAndroidManifest(nextConfig, (cfg) => {
    cfg.modResults = ensureWakeLockPermission(cfg.modResults);
    return cfg;
  });

  return nextConfig;
}

module.exports = withWearOsCompanion;
module.exports.WEAR_MODULE_NAME = WEAR_MODULE_NAME;
module.exports.WEAR_PROJECT_DIR = WEAR_PROJECT_DIR;
module.exports.WEAR_PLAY_SERVICES_DEP = WEAR_PLAY_SERVICES_DEP;
module.exports.WEAR_COMPOSE_PLUGIN_ID = WEAR_COMPOSE_PLUGIN_ID;
module.exports.WEAR_WAKE_LOCK_PERMISSION = WEAR_WAKE_LOCK_PERMISSION;
module.exports.applySettingsGradle = applySettingsGradle;
module.exports.applyProjectBuildGradle = applyProjectBuildGradle;
module.exports.applyAppBuildGradle = applyAppBuildGradle;
module.exports.ensureWakeLockPermission = ensureWakeLockPermission;
