// Checks that dist/ is a loadable Manifest V3 extension: the manifest parses, every file it
// names exists, and nothing a packed build shouldn't carry is in there.
import { readFile, stat, readdir } from "node:fs/promises";
import { join, posix } from "node:path";

const dist = "dist";
const problems = [];
const checked = new Set();

const exists = async (rel) => {
  checked.add(rel);
  try {
    await stat(join(dist, rel));
    return true;
  } catch {
    return false;
  }
};
const need = async (rel, where) => {
  if (!(await exists(rel))) problems.push(`${where}: ${rel} is missing from dist/`);
};

const walk = async (dir, base = "") => {
  const out = [];
  for (const e of await readdir(join(dist, dir), { withFileTypes: true })) {
    const rel = posix.join(base, e.name);
    if (e.isDirectory()) out.push(...(await walk(join(dir, e.name), rel)));
    else out.push(rel);
  }
  return out;
};

const manifest = JSON.parse(await readFile(join(dist, "manifest.json"), "utf8"));
if (manifest.manifest_version !== 3) problems.push(`manifest_version is ${manifest.manifest_version}, expected 3`);
for (const [size, path] of Object.entries(manifest.icons ?? {})) await need(path, `icons.${size}`);
for (const [size, path] of Object.entries(manifest.action?.default_icon ?? {})) await need(path, `action.default_icon.${size}`);
if (manifest.side_panel?.default_path) await need(manifest.side_panel.default_path, "side_panel");
if (manifest.background?.service_worker) await need(manifest.background.service_worker, "background");
for (const cs of manifest.content_scripts ?? []) for (const js of cs.js ?? []) await need(js, "content_scripts");

const all = await walk(".");
for (const war of manifest.web_accessible_resources ?? [])
  for (const res of war.resources ?? []) {
    if (res.endsWith("/*")) {
      const prefix = res.slice(0, -1);
      const hit = all.filter((f) => f.startsWith(prefix));
      if (!hit.length) problems.push(`web_accessible_resources: nothing matches ${res}`);
      hit.forEach((f) => checked.add(f));
    } else await need(res, "web_accessible_resources");
  }

// Things the side panel and editor pages load by URL rather than through the manifest.
for (const rel of ["sidepanel/index.html", "sidepanel/main.js", "sidepanel/styles.css", "editor/index.html", "editor/page.js", "editor/flow-editor.js", "editor/flow-editor.css", "editor/editor.worker.js", "editor/json.worker.js"])
  await need(rel, "runtime load");

const stray = all.filter((f) => f.endsWith(".map") || f.endsWith(".ts"));
if (stray.length) problems.push(`dist/ carries build leftovers: ${stray.join(", ")}`);

const html = await readFile(join(dist, "sidepanel/index.html"), "utf8");
for (const src of [...html.matchAll(/(?:src|href)="([^"]+)"/g)].map((m) => m[1]))
  if (!src.startsWith("http") && !src.startsWith("//")) await need(posix.normalize(posix.join("sidepanel", src)), "sidepanel/index.html");

const total = all.length;
const bytes = (await Promise.all(all.map(async (f) => (await stat(join(dist, f))).size))).reduce((a, b) => a + b, 0);
console.log(`dist/: ${total} files, ${(bytes / 1024 / 1024).toFixed(2)} MiB, ${checked.size} referenced paths checked`);
if (problems.length) {
  console.error(`\n${problems.length} problem(s):`);
  for (const p of problems) console.error(`  - ${p}`);
  process.exit(1);
}
console.log("dist/ looks loadable.");
