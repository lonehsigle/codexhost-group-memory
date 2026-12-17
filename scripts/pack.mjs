// Builds dist/group-memory.zip from an explicit file list and checks
// version consistency, static import/safety contracts, and marketplace limits
// (icon <= 128 KiB, <= 4 screenshots <= 512 KiB each, <= 2 MiB total).
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const manifest = JSON.parse(readFileSync(join(root, "manifest.json"), "utf8"));
const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
const fail = (message) => {
  console.error(`pack: ${message}`);
  process.exit(1);
};
if (manifest.manifestVersion !== 2 || manifest.id !== "group-memory" || !manifest.version)
  fail("invalid manifest.json");
if (pkg.version !== manifest.version)
  fail(`version mismatch: package.json (${pkg.version}) !== manifest.json (${manifest.version})`);

const sources = [
  "backend.mjs",
  "engine.mjs",
  "cli.mjs",
  "groups.mjs",
  "locale.mjs",
  "page.mjs",
  "learnings.mjs",
  "learning-import.mjs",
  "query.mjs",
  "secrets.mjs",
  "diff.mjs",
];
const browserSources = new Set([
  "page.mjs",
  "groups.mjs",
  "locale.mjs",
  "learning-import.mjs",
  "query.mjs",
  "secrets.mjs",
  "diff.mjs",
]);
const images = [manifest.icon, ...(manifest.screenshots ?? [])].filter(Boolean);
const files = [
  "manifest.json",
  ...sources,
  manifest.page.style,
  ...images,
  "README.md",
  "LICENSE",
  "COPYING.GPL-3.0.txt",
];
for (const file of files) if (!existsSync(join(root, file))) fail(`missing ${file}`);
for (const entry of [manifest.page.entry, manifest.backend.entry])
  if (!files.includes(entry)) fail(`entry ${entry} not packed`);

const sourceSet = new Set(sources);
for (const file of sources) {
  const code = readFileSync(join(root, file), "utf8");
  if (/\b(?:eval|Function)\s*\(/u.test(code)) fail(`unsafe dynamic evaluation in ${file}`);
  if (/\bimport\s*\(/u.test(code)) fail(`unsupported dynamic import() in ${file}`);
  for (const match of code.matchAll(/^\s*import\s+[\s\S]*?\s+from\s+["']([^"']+)["'];?/gmu)) {
    const specifier = match[1];
    if (specifier.startsWith("node:")) {
      if (browserSources.has(file)) fail(`browser module ${file} imports Node built-in ${specifier}`);
      continue;
    }
    if (!specifier.startsWith("./")) fail(`disallowed bare dependency ${specifier} in ${file}`);
    const target = specifier.slice(2);
    if (!sourceSet.has(target)) fail(`imported module ${target} (from ${file}) is not in pack list`);
  }
}

const css = readFileSync(join(root, manifest.page.style), "utf8");
if (/@import\b/iu.test(css)) fail(`CSS @import disallowed in ${manifest.page.style}`);

const kib = (file) => statSync(join(root, file)).size / 1024;
if (manifest.icon && kib(manifest.icon) > 128) fail("icon exceeds 128 KiB");
const shots = manifest.screenshots ?? [];
if (shots.length > 4) fail("more than 4 screenshots");
for (const shot of shots) if (kib(shot) > 512) fail(`${shot} exceeds 512 KiB`);
if (shots.reduce((sum, shot) => sum + kib(shot), 0) > 2048) fail("screenshots exceed 2 MiB");

const dist = join(root, "dist");
const zip = join(dist, `${manifest.id}.zip`);
rmSync(dist, { recursive: true, force: true });
mkdirSync(dist);
execFileSync("zip", ["-X", "-q", zip, ...files], { cwd: root, stdio: "inherit" });
const sha256 = createHash("sha256").update(readFileSync(zip)).digest("hex");
console.log(
  `Packed ${zip} (v${manifest.version}, ${files.length} files, ${statSync(zip).size} bytes, sha256:${sha256.slice(0, 16)}...)`,
);
