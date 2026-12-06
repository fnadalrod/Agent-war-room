// Turns the bundles into GitHub release assets plus the updater manifest (latest.json) that the app
// reads from https://github.com/<repo>/releases/latest/download/latest.json.
//
//   node scripts/release_assets.mjs collect <out-dir>
//     After `npm run package` with the updater artifacts on (CI does it on each OS): copies the
//     installers and their .sig files into <out-dir> with release-friendly names (no spaces) and
//     writes <out-dir>/platforms-<os>-<arch>.json for this OS.
//   node scripts/release_assets.mjs manifest <dir> <base-url>
//     Merges every platforms-*.json under <dir> into <dir>/latest.json; <base-url> is where the
//     assets are downloaded from (https://github.com/<repo>/releases/download/<tag>).
import { copyFileSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const config = JSON.parse(readFileSync(join(root, "src-tauri/tauri.conf.json"), "utf8"));
const version = config.version;
const slug = config.productName.replaceAll(" ", "-");

const files = (dir) =>
  readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? files(path) : [path];
  });

const os = { linux: "linux", darwin: "darwin", win32: "windows" }[process.platform];
const arch = { x64: "x86_64", arm64: "aarch64" }[process.arch];

/** Updater kinds (`{os}-{arch}-{kind}` in latest.json), how to spot their bundle, and the default per OS. */
const KINDS = [
  { kind: "appimage", test: (f) => f.endsWith(".AppImage"), fallback: true },
  { kind: "deb", test: (f) => f.endsWith(".deb") },
  { kind: "rpm", test: (f) => f.endsWith(".rpm") },
  // The .app is shipped as a tarball for the updater; the .dmg is for people.
  { kind: "app", test: (f) => f.endsWith(".app.tar.gz"), rename: `${slug}_${version}_${arch}.app.tar.gz`, fallback: true },
  { kind: "nsis", test: (f) => f.endsWith("-setup.exe"), fallback: true },
  { kind: "msi", test: (f) => f.endsWith(".msi") },
];
const HUMANS_ONLY = (f) => f.endsWith(".dmg");

function collect(out) {
  mkdirSync(out, { recursive: true });
  // Older versions may linger in a local target/; the .app tarball carries no version in its name.
  const bundles = files(join(root, "target/release/bundle")).filter(
    (f) => basename(f).includes(`_${version}`) || basename(f).includes(`-${version}`) || f.includes(".app.tar.gz"),
  );
  const assetName = (file) => basename(file).replaceAll(" ", "-");
  const platforms = {};
  for (const file of bundles) {
    if (HUMANS_ONLY(file)) copyFileSync(file, join(out, assetName(file)));
    const found = KINDS.find((k) => k.test(file));
    if (!found) continue;
    const sig = `${file}.sig`;
    if (!bundles.includes(sig)) throw new Error(`${file} has no signature: was createUpdaterArtifacts on?`);
    const name = found.rename ?? assetName(file);
    copyFileSync(file, join(out, name));
    const platform = { name, signature: readFileSync(sig, "utf8").trim() };
    platforms[`${os}-${arch}-${found.kind}`] = platform;
    if (found.fallback) platforms[`${os}-${arch}`] = platform;
  }
  if (Object.keys(platforms).length === 0) throw new Error("no bundles found: run npm run package first");
  writeFileSync(join(out, `platforms-${os}-${arch}.json`), `${JSON.stringify(platforms, null, 2)}\n`);
  console.log(`collected ${Object.keys(platforms).join(", ")} into ${out}`);
}

function manifest(dir, baseUrl) {
  const platforms = {};
  for (const file of files(dir).filter((f) => /platforms-.*\.json$/.test(basename(f)))) {
    for (const [key, { name, signature }] of Object.entries(JSON.parse(readFileSync(file, "utf8")))) {
      platforms[key] = { signature, url: `${baseUrl.replace(/\/$/, "")}/${encodeURIComponent(name)}` };
    }
  }
  if (Object.keys(platforms).length === 0) throw new Error(`no platforms-*.json under ${dir}`);
  const latest = { version, notes: `Agent War Room ${version}`, pub_date: new Date().toISOString(), platforms };
  writeFileSync(join(dir, "latest.json"), `${JSON.stringify(latest, null, 2)}\n`);
  console.log(`latest.json: ${version} for ${Object.keys(platforms).join(", ")}`);
}

const [command, dir, baseUrl] = process.argv.slice(2);
if (command === "collect" && dir) collect(dir);
else if (command === "manifest" && dir && baseUrl) manifest(dir, baseUrl);
else {
  console.error("usage: release_assets.mjs collect <out-dir> | manifest <dir> <base-url>");
  process.exit(2);
}
