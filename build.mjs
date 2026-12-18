// Bundles each extension entry point with esbuild and copies static files into dist/.
import { build, context } from "esbuild";
import { cp, mkdir, rm } from "node:fs/promises";

const watch = process.argv.includes("--watch");
const outdir = "dist";

const options = {
  entryPoints: {
    "background/service-worker": "src/background/service-worker.ts",
    "sidepanel/main": "src/sidepanel/main.ts",
    // Monaco: one bundle for the editor UI (+ its CSS), loaded on demand by the side panel
    // and directly by the full-width editor tab.
    "editor/flow-editor": "src/editor/flow-editor.ts",
    "editor/page": "src/editor/page.ts",
  },
  // The side panel loads editor/flow-editor.js at runtime by URL; don't bundle it in.
  external: ["chrome-extension://*"],
  loader: { ".ttf": "file" },
  outdir,
  bundle: true,
  format: "esm",
  target: "chrome116",
  sourcemap: watch ? "inline" : false,
  minify: !watch,
  assetNames: "assets/[name]-[hash]",
  logLevel: "info",
};

await rm(outdir, { recursive: true, force: true });
await mkdir(outdir, { recursive: true });
await cp("static", outdir, { recursive: true });
await cp("src/sidepanel/index.html", `${outdir}/sidepanel/index.html`);
await cp("src/sidepanel/styles.css", `${outdir}/sidepanel/styles.css`);
await mkdir(`${outdir}/editor`, { recursive: true });
await cp("src/editor/index.html", `${outdir}/editor/index.html`);

// Content scripts cannot be ES modules, so that entry is built as an IIFE.
const contentOptions = {
  ...options,
  entryPoints: { "content/designer": "src/content/designer.ts", "content/env-capture": "src/content/env-capture.ts" },
  format: "iife",
};

// Monaco's web workers, as classic scripts.
const workerOptions = {
  ...options,
  entryPoints: {
    "editor/editor.worker": "node_modules/monaco-editor/esm/vs/editor/editor.worker.js",
    "editor/json.worker": "node_modules/monaco-editor/esm/vs/language/json/json.worker.js",
  },
  format: "iife",
};

if (watch) {
  for (const o of [options, contentOptions, workerOptions]) await (await context(o)).watch();
  console.log("Watching for changes...");
} else {
  await Promise.all([build(options), build(contentOptions), build(workerOptions)]);
}
