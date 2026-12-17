// Bundles each extension entry point with esbuild and copies static files into dist/.
import { build, context } from "esbuild";
import { cp, mkdir, rm } from "node:fs/promises";

const watch = process.argv.includes("--watch");
const outdir = "dist";

const options = {
  entryPoints: {
    "background/service-worker": "src/background/service-worker.ts",
    "sidepanel/main": "src/sidepanel/main.ts",
  },
  outdir,
  bundle: true,
  format: "esm",
  target: "chrome116",
  sourcemap: watch ? "inline" : false,
  logLevel: "info",
};

await rm(outdir, { recursive: true, force: true });
await mkdir(outdir, { recursive: true });
await cp("static", outdir, { recursive: true });
await cp("src/sidepanel/index.html", `${outdir}/sidepanel/index.html`);
await cp("src/sidepanel/styles.css", `${outdir}/sidepanel/styles.css`);

// Content scripts cannot be ES modules, so that entry is built as an IIFE.
const contentOptions = {
  ...options,
  entryPoints: { "content/designer": "src/content/designer.ts" },
  format: "iife",
};

if (watch) {
  for (const o of [options, contentOptions]) await (await context(o)).watch();
  console.log("Watching for changes...");
} else {
  await Promise.all([build(options), build(contentOptions)]);
}
