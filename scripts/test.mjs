// Bundles the tests with esbuild and runs them with Node's built-in test runner.
import { build } from "esbuild";
import { readdir, rm } from "node:fs/promises";
import { spawnSync } from "node:child_process";

const outdir = ".test-dist";
const files = (await readdir("test")).filter((f) => f.endsWith(".test.ts")).map((f) => `test/${f}`);
await rm(outdir, { recursive: true, force: true });
await build({ entryPoints: files, outdir, bundle: true, platform: "node", format: "esm", mainFields: ["module", "main"], outExtension: { ".js": ".mjs" }, logLevel: "warning" });
const out = files.map((f) => `${outdir}/${f.slice(5).replace(/\.ts$/, ".mjs")}`);
const run = spawnSync(process.execPath, ["--test", ...out], { stdio: "inherit" });
process.exit(run.status ?? 1);
