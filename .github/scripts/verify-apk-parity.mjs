#!/usr/bin/env node
/**
 * Verifies content parity between a Gradle-built debug APK and a repacked debug
 * APK for the same commit. Compares entry paths, uncompressed byte SHA-256 digests
 * (including JS bundle, resources.arsc, all assets, widget bundles, and
 * AndroidManifest.xml), structural parity for embedded assets/app.manifest
 * (random UUID id, plausible commitTime, identical assets list), and ZIP_STORED
 * compression on memory-mapped entries, ignoring only APK signature files and
 * zip metadata. ZIP alignment (zipalign -c -p 4) and APK signatures (apksigner
 * verify) are checked separately by the workflow/repack steps. Exits non-zero
 * loudly on any mismatch.
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

function parseArgs(argv) {
  const opts = { gradleApk: '', repackedApk: '' };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--gradle-apk' && argv[i + 1]) opts.gradleApk = path.resolve(argv[++i]);
    else if (argv[i] === '--repacked-apk' && argv[i + 1])
      opts.repackedApk = path.resolve(argv[++i]);
    else throw new Error(`Unknown or incomplete argument: ${argv[i]}`);
  }
  if (!opts.gradleApk || !opts.repackedApk) {
    throw new Error('Usage: node verify-apk-parity.mjs --gradle-apk <path> --repacked-apk <path>');
  }
  return opts;
}

const { gradleApk, repackedApk } = parseArgs(process.argv.slice(2));
for (const p of [gradleApk, repackedApk]) {
  if (!fs.existsSync(p)) throw new Error(`APK not found: ${p}`);
}

const pyCheck = `
import hashlib, json, re, sys, time, zipfile

gradle_apk, repacked_apk = sys.argv[1:3]
IGNORE_RE = re.compile(r"^(META-INF/(MANIFEST\\.MF|.*\\.(SF|RSA|DSA|EC|SIG))|.*\\.idsig)$", re.IGNORECASE)

def read_apk(path):
    entries = {}
    with zipfile.ZipFile(path, "r") as zf:
        for info in zf.infolist():
            if IGNORE_RE.match(info.filename):
                continue
            data = zf.read(info.filename)
            entries[info.filename] = (hashlib.sha256(data).hexdigest(), info.compress_type, len(data))
    return entries

g = read_apk(gradle_apk)
r = read_apk(repacked_apk)

g_keys = set(g.keys())
r_keys = set(r.keys())
missing = sorted(g_keys - r_keys)
extra = sorted(r_keys - g_keys)
if missing or extra:
    print(f"ENTRY LIST MISMATCH: missing={missing[:20]} extra={extra[:20]}", file=sys.stderr)
    sys.exit(1)

required_keys = [
    "AndroidManifest.xml",
    "assets/app.manifest",
    "assets/index.android.bundle",
    "res/raw/expo_widgets_bundle.bundle",
    "res/raw/expo_widgets_layout_registry.json",
]
for req in required_keys:
    if req not in g:
        print(f"MISSING REQUIRED ENTRY: {req}", file=sys.stderr)
        sys.exit(1)

UUID_RE = re.compile(r"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$", re.IGNORECASE)
NOW_MS = int(time.time() * 1000)
MAX_COMMIT_TIME_DRIFT_MS = 86_400_000

def read_raw_entry(path, name):
    with zipfile.ZipFile(path, "r") as zf:
        return zf.read(name)

mismatches = []
comp_mismatches = []
for name in sorted(g_keys):
    gh, gc, gl = g[name]
    rh, rc, rl = r[name]
    if name == "assets/app.manifest":
        # createManifestForBuildAsync generates fresh random UUID id & commitTime per build;
        # assert exact schema shape, recent commitTime, and identical assets payload.
        gm = json.loads(read_raw_entry(gradle_apk, name).decode("utf-8"))
        rm = json.loads(read_raw_entry(repacked_apk, name).decode("utf-8"))
        if (
            set(gm.keys()) != {"id", "commitTime", "assets"}
            or set(rm.keys()) != {"id", "commitTime", "assets"}
            or not isinstance(gm["id"], str) or not UUID_RE.match(gm["id"])
            or not isinstance(rm["id"], str) or not UUID_RE.match(rm["id"])
            or not isinstance(gm["commitTime"], int) or gm["commitTime"] <= 0
            or abs(NOW_MS - gm["commitTime"]) > MAX_COMMIT_TIME_DRIFT_MS
            or not isinstance(rm["commitTime"], int) or rm["commitTime"] <= 0
            or abs(NOW_MS - rm["commitTime"]) > MAX_COMMIT_TIME_DRIFT_MS
            or gm["assets"] != rm["assets"]
        ):
            mismatches.append((name, gh, gl, rh, rl))
    elif gh != rh:
        mismatches.append((name, gh, gl, rh, rl))
    if name == "assets/index.android.bundle" or name == "resources.arsc" or name.startswith("lib/"):
        if gc != rc or gc != zipfile.ZIP_STORED:
            comp_mismatches.append((name, gc, rc))

if mismatches:
    print(f"CONTENT MISMATCH on {len(mismatches)} entries:", file=sys.stderr)
    for name, gh, gl, rh, rl in mismatches[:20]:
        print(f"  {name}: gradle={gh[:12]}({gl}B) != repacked={rh[:12]}({rl}B)", file=sys.stderr)
    sys.exit(1)

if comp_mismatches:
    print(f"COMPRESSION MISMATCH (expected ZIP_STORED): {comp_mismatches[:20]}", file=sys.stderr)
    sys.exit(1)

print(f"PARITY VERIFIED across {len(g_keys)} APK entries (ignoring signing files & zip metadata).")
for req in required_keys:
    print(f"  {req}: sha256={g[req][0]} ({g[req][2]} bytes)")
res_count = sum(1 for k in g_keys if k.startswith("res/"))
print(f"  res/** entries matched: {res_count}")
`;

execFileSync('python3', ['-c', pyCheck, gradleApk, repackedApk], { stdio: 'inherit' });
