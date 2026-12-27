#!/usr/bin/env node
/**
 * Repacks a cached native Android debug APK with freshly compiled JS (Hermes
 * bytecode), Metro-exported assets, and expo-widgets bundles, then zipaligns
 * and signs with the debug keystore (v2/v3 via apksigner; v1 disabled).
 *
 * Designed to fail fast on any mismatch (e.g. a newly added unindexed Metro
 * asset) so the workflow falls back cleanly to a full Gradle build.
 */
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '../..');
const mobileDir = path.join(repoRoot, 'mobile');
const require = createRequire(import.meta.url);

function parseArgs(argv) {
  const opts = {
    baseApk: path.join(repoRoot, '.cache/native-apk/app-debug.apk'),
    keystore: path.join(repoRoot, '.cache/native-apk/debug.keystore'),
    widgetConfig: path.join(repoRoot, '.cache/native-apk/expo-widgets-layout-registry.config.json'),
    outApk: path.join(mobileDir, 'android/app/build/outputs/apk/debug/app-debug.apk'),
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--base-apk' && argv[i + 1]) opts.baseApk = path.resolve(argv[++i]);
    else if (arg === '--keystore' && argv[i + 1]) opts.keystore = path.resolve(argv[++i]);
    else if (arg === '--widget-config' && argv[i + 1]) opts.widgetConfig = path.resolve(argv[++i]);
    else if (arg === '--out' && argv[i + 1]) opts.outApk = path.resolve(argv[++i]);
    else throw new Error(`Unknown or incomplete argument: ${arg}`);
  }
  return opts;
}

function findAndroidBuildTools() {
  const sdkRoot =
    process.env.ANDROID_HOME || process.env.ANDROID_SDK_ROOT || '/usr/local/lib/android/sdk';
  const buildToolsRoot = path.join(sdkRoot, 'build-tools');
  if (!fs.existsSync(buildToolsRoot)) {
    throw new Error(`Android build-tools directory not found at ${buildToolsRoot}`);
  }
  const versions = fs
    .readdirSync(buildToolsRoot, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => d.name)
    .sort((a, b) => b.localeCompare(a, undefined, { numeric: true }));
  if (versions.length === 0) {
    throw new Error(`No Android build-tools versions found under ${buildToolsRoot}`);
  }
  return path.join(buildToolsRoot, versions[0]);
}

function resolveHermescBinary() {
  const rnPkg = require.resolve('react-native/package.json', { paths: [mobileDir, repoRoot] });
  const hermesPkg = require.resolve('hermes-compiler/package.json', {
    paths: [path.dirname(rnPkg), mobileDir, repoRoot],
  });
  const osBin =
    process.platform === 'darwin'
      ? 'osx-bin'
      : process.platform === 'win32'
        ? 'win64-bin'
        : 'linux64-bin';
  const binName = process.platform === 'win32' ? 'hermesc.exe' : 'hermesc';
  const hermesc = path.join(path.dirname(hermesPkg), 'hermesc', osBin, binName);
  if (!fs.existsSync(hermesc)) {
    throw new Error(`hermesc binary not found at ${hermesc}`);
  }
  return hermesc;
}

function run(cmd, args, cwd = repoRoot) {
  execFileSync(cmd, args, { cwd, stdio: 'inherit', env: process.env });
}

function runAsync(cmd, args, cwd = repoRoot) {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { cwd, stdio: 'inherit', env: process.env });
    child.on('error', reject);
    child.on('close', (code, signal) => {
      if (code === 0) resolve();
      else reject(new Error(`${path.basename(cmd)} exited with ${code ?? signal}`));
    });
  });
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  for (const [label, filePath] of [
    ['base APK', opts.baseApk],
    ['debug keystore', opts.keystore],
    ['widget registry config', opts.widgetConfig],
  ]) {
    if (!fs.existsSync(filePath) || fs.statSync(filePath).size === 0) {
      throw new Error(`Missing or empty ${label}: ${filePath}`);
    }
  }

  const buildToolsDir = findAndroidBuildTools();
  const zipalign = path.join(
    buildToolsDir,
    process.platform === 'win32' ? 'zipalign.exe' : 'zipalign',
  );
  const apksigner = path.join(
    buildToolsDir,
    process.platform === 'win32' ? 'apksigner.bat' : 'apksigner',
  );
  for (const tool of [zipalign, apksigner]) {
    if (!fs.existsSync(tool)) {
      throw new Error(`Required Android SDK tool not found: ${tool}`);
    }
  }

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'synx-apk-repack-'));
  try {
    const bundleDir = path.join(tmpDir, 'bundle');
    const assetsDest = path.join(tmpDir, 'res');
    const sourceMapsDir = path.join(tmpDir, 'sourcemaps');
    const manifestDir = path.join(tmpDir, 'manifest');
    fs.mkdirSync(bundleDir, { recursive: true });
    fs.mkdirSync(assetsDest, { recursive: true });
    fs.mkdirSync(sourceMapsDir, { recursive: true });
    fs.mkdirSync(manifestDir, { recursive: true });

    // 1. Export JS bundle + assets matching RN Gradle's BundleHermesCTask
    const entryFile = execFileSync(
      process.execPath,
      ['-e', "require('expo/scripts/resolveAppEntry')", mobileDir, 'android', 'absolute'],
      { cwd: mobileDir, encoding: 'utf8' },
    ).trim();
    const expoPkg = require.resolve('expo/package.json', { paths: [mobileDir, repoRoot] });
    const cliFile = require.resolve('@expo/cli', {
      paths: [path.dirname(expoPkg), mobileDir, repoRoot],
    });
    const rawBundlePath = path.join(bundleDir, 'index.android.bundle');
    const packagerMapPath = path.join(sourceMapsDir, 'index.android.bundle.packager.map');

    console.log('[repack] Exporting Metro JS bundle and assets...');
    run(
      process.execPath,
      [
        cliFile,
        'export:embed',
        '--platform',
        'android',
        '--dev',
        'false',
        '--reset-cache',
        '--entry-file',
        entryFile,
        '--bundle-output',
        rawBundlePath,
        '--assets-dest',
        assetsDest,
        '--sourcemap-output',
        packagerMapPath,
        '--minify',
        'false',
        '--verbose',
      ],
      mobileDir,
    );

    // 2. Compile Hermes bytecode in parallel with expo-widgets & embedded app.manifest
    //    (Hermes needs no Metro instance; expo-widgets and createManifestForBuildAsync
    //     run sequentially in the sibling branch so Metro instances never contend.)
    const hermesc = resolveHermescBinary();
    const hbcPath = path.join(bundleDir, 'index.android.bundle.hbc');
    const expoWidgetsDir = path.dirname(
      require.resolve('expo-widgets/package.json', { paths: [mobileDir, repoRoot] }),
    );
    const widgetsBundleOut = path.join(tmpDir, 'expo_widgets_bundle.bundle');
    const widgetsRegistryOut = path.join(tmpDir, 'expo_widgets_layout_registry.json');
    const expoUpdatesManifestScript = require.resolve(
      'expo-updates/utils/build/createManifestForBuildAsync.js',
      {
        paths: [mobileDir, repoRoot],
      },
    );
    const appManifestOut = path.join(manifestDir, 'app.manifest');

    console.log(
      `[repack] Compiling Hermes bytecode (${hermesc}) alongside expo-widgets & app.manifest...`,
    );
    await Promise.all([
      runAsync(
        hermesc,
        [
          '-w',
          '-emit-binary',
          '-max-diagnostic-width=80',
          '-out',
          hbcPath,
          rawBundlePath,
          '-O',
          '-output-source-map',
        ],
        mobileDir,
      ),
      (async () => {
        await runAsync(
          process.execPath,
          [
            path.join(expoWidgetsDir, 'scripts/build-bundle.mjs'),
            mobileDir,
            'android',
            widgetsBundleOut,
          ],
          repoRoot,
        );
        await runAsync(
          process.execPath,
          [
            path.join(expoWidgetsDir, 'scripts/build-layout-registry.mjs'),
            mobileDir,
            'android',
            widgetsRegistryOut,
            opts.widgetConfig,
          ],
          repoRoot,
        );
        await runAsync(
          process.execPath,
          [
            '-e',
            `require(${JSON.stringify(expoUpdatesManifestScript)}).createManifestForBuildAsync("android", ${JSON.stringify(mobileDir)}, ${JSON.stringify(manifestDir)}, ${JSON.stringify(entryFile)}).catch((e) => { console.error(e); process.exit(1); });`,
          ],
          mobileDir,
        );
      })(),
    ]);

    const hbcHeader = fs.readFileSync(hbcPath).subarray(0, 4);
    if (hbcHeader.length < 4) {
      throw new Error('Compiled Hermes bundle is empty or truncated');
    }
    if (!fs.existsSync(appManifestOut) || fs.statSync(appManifestOut).size === 0) {
      throw new Error('Generated app.manifest is missing or empty');
    }

    // 3. Repack APK entries preserving original compression types & stripping old signatures
    const unalignedApk = path.join(tmpDir, 'repacked-unaligned.apk');
    const alignedApk = path.join(tmpDir, 'repacked-aligned.apk');
    const pyScript = `
import json, os, re, sys, zipfile

base_apk, out_apk, hbc_path, app_manifest_path, widgets_bundle, widgets_reg, assets_dir = sys.argv[1:8]

SIG_RE = re.compile(r"^META-INF/(MANIFEST\\.MF|.*\\.(SF|RSA|DSA|EC|SIG))$", re.IGNORECASE)

with zipfile.ZipFile(base_apk, "r") as zin:
    entries = {info.filename: info for info in zin.infolist()}

    if "assets/app.manifest" not in entries:
        raise RuntimeError("Expected entry missing from cached APK: assets/app.manifest")
    base_manifest = json.loads(zin.read("assets/app.manifest").decode("utf-8"))
    with open(app_manifest_path, "rb") as f:
        new_manifest_bytes = f.read()
    new_manifest = json.loads(new_manifest_bytes.decode("utf-8"))

    def asset_keys(manifest):
        return {
            (a.get("resourcesFolder"), a.get("resourcesFilename"))
            for a in manifest.get("assets", [])
        }

    removed_assets = sorted(asset_keys(base_manifest) - asset_keys(new_manifest))
    if removed_assets:
        raise RuntimeError(
            f"Removed Metro assets detected ({removed_assets[:10]}); native rebuild required to prune res/ and resources.arsc."
        )

    replacements = {}
    for req_entry, file_path, force_stored in [
        ("assets/index.android.bundle", hbc_path, True),
        ("assets/app.manifest", app_manifest_path, False),
        ("res/raw/expo_widgets_bundle.bundle", widgets_bundle, False),
        ("res/raw/expo_widgets_layout_registry.json", widgets_reg, False),
    ]:
        if req_entry not in entries:
            raise RuntimeError(f"Expected entry missing from cached APK: {req_entry}")
        ctype = zipfile.ZIP_STORED if force_stored else entries[req_entry].compress_type
        with open(file_path, "rb") as f:
            replacements[req_entry] = (f.read(), ctype)

    # Map Metro-exported assets into existing APK res/ entries (aapt2 adds -v4 to density dirs)
    matched_assets = 0
    for root, _, files in os.walk(assets_dir):
        for fname in files:
            full = os.path.join(root, fname)
            rel = os.path.relpath(full, assets_dir).replace(os.sep, "/")
            parts = rel.split("/", 1)
            candidates = [f"res/{rel}"]
            if len(parts) == 2 and not parts[0].endswith("-v4"):
                candidates.append(f"res/{parts[0]}-v4/{parts[1]}")
            target = next((c for c in candidates if c in entries), None)
            if target is None:
                raise RuntimeError(
                    f"Metro asset '{rel}' has no matching resource entry in cached APK ({candidates}); native rebuild required."
                )
            with open(full, "rb") as f:
                replacements[target] = (f.read(), entries[target].compress_type)
            matched_assets += 1

    with zipfile.ZipFile(out_apk, "w") as zout:
        for info in zin.infolist():
            name = info.filename
            if SIG_RE.match(name):
                continue
            new_info = zipfile.ZipInfo(name)
            new_info.date_time = (1980, 1, 1, 0, 0, 0)
            if name in replacements:
                data, ctype = replacements[name]
            else:
                data = zin.read(name)
                ctype = info.compress_type
            new_info.compress_type = ctype
            zout.writestr(new_info, data, compress_type=ctype)

print(f"[repack] Replaced bundle, app.manifest, 2 widget resources, and {matched_assets} Metro assets.")
`;
    const pyPath = path.join(tmpDir, 'repack.py');
    fs.writeFileSync(pyPath, pyScript, 'utf8');
    run(
      'python3',
      [
        pyPath,
        opts.baseApk,
        unalignedApk,
        hbcPath,
        appManifestOut,
        widgetsBundleOut,
        widgetsRegistryOut,
        assetsDest,
      ],
      repoRoot,
    );

    // 5. Zipalign and sign with debug keystore (v2/v3; v1 disabled)
    console.log('[repack] Zipaligning and signing APK with debug.keystore...');
    run(zipalign, ['-p', '-f', '4', unalignedApk, alignedApk], repoRoot);
    fs.mkdirSync(path.dirname(opts.outApk), { recursive: true });
    run(
      apksigner,
      [
        'sign',
        '--ks',
        opts.keystore,
        '--ks-pass',
        'pass:android',
        '--ks-key-alias',
        'androiddebugkey',
        '--key-pass',
        'pass:android',
        '--v1-signing-enabled',
        'false',
        '--v2-signing-enabled',
        'true',
        '--v3-signing-enabled',
        'true',
        '--out',
        opts.outApk,
        alignedApk,
      ],
      repoRoot,
    );
    run(apksigner, ['verify', '--verbose', opts.outApk], repoRoot);
    console.log(`[repack] Successfully produced ${opts.outApk}`);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
