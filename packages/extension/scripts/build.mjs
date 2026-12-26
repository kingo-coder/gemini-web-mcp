import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const pkgDir = path.resolve(__dirname, "..");
const distDir = path.join(pkgDir, "dist");

fs.rmSync(distDir, { recursive: true, force: true });
fs.mkdirSync(distDir, { recursive: true });

await Promise.all([
  build({
    entryPoints: [path.join(pkgDir, "src/background.ts")],
    bundle: true,
    format: "esm",
    platform: "browser",
    target: "chrome120",
    outfile: path.join(distDir, "background.js"),
    sourcemap: true,
  }),
  build({
    entryPoints: [path.join(pkgDir, "src/content/index.ts")],
    bundle: true,
    format: "iife",
    platform: "browser",
    target: "chrome120",
    outfile: path.join(distDir, "content.js"),
    sourcemap: true,
  }),
  build({
    entryPoints: [path.join(pkgDir, "src/popup/popup.ts")],
    bundle: true,
    format: "esm",
    platform: "browser",
    target: "chrome120",
    outfile: path.join(distDir, "popup.js"),
    sourcemap: true,
  }),
]);

for (const file of [
  ["manifest.json", "manifest.json"],
  ["src/popup/popup.html", "popup.html"],
  ["src/popup/popup.css", "popup.css"],
]) {
  fs.copyFileSync(path.join(pkgDir, file[0]), path.join(distDir, file[1]));
}

console.log(`[extension] Built MV3 bundle -> ${distDir}`);
