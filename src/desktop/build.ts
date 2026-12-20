import { execFileSync } from "node:child_process";
import { cpSync, globSync, mkdirSync, realpathSync } from "node:fs";
import { join, dirname, resolve } from "node:path";

import { build } from "esbuild";

import { install, index, folder } from "./packages.ts";

const runtime = "desktop/runtime/";
const bin = process.platform === "win32" ? ".exe" : "";
const copy = (file: string, name = file) =>
  cpSync(file, runtime + name, { recursive: true, dereference: true });
mkdirSync(runtime, { recursive: true });
copy(process.execPath, "node" + bin);
copy(
  join(
    execFileSync("mise", ["where", "node"], { encoding: "utf8" }).trim(),
    "LICENSE",
  ),
  "NODE-LICENSE",
);
copy("node_modules/maplibre-gl/LICENSE.txt", "MAPLIBRE-LICENSE");
copy(
  execFileSync("mise", ["which", "uv"], { encoding: "utf8" }).trim(),
  "uv" + bin,
);
for (const file of [
  "pyproject.toml",
  "uv.lock",
  "src/private_memory.py",
  "scenarios",
  "LICENSE",
  ...globSync("harnesses/*/*/*harness.json"),
  ...globSync("harnesses/ffi-python/*/run.py"),
])
  copy(file);
copy("desktop/packages.json", "packages.json");
for (const file of [
  "maplibre-gl.mjs",
  "maplibre-gl-shared.mjs",
  "maplibre-gl-worker.mjs",
  "maplibre-gl.css",
])
  copy("node_modules/maplibre-gl/dist/" + file);
for (const pkg of [
  "playwright",
  "@maplibre/native-ffi",
  "@maplibre/native-ffi-runtime",
])
  copy("node_modules/" + pkg);
copy(
  join(dirname(realpathSync("node_modules/playwright")), "playwright-core"),
  "node_modules/playwright-core",
);
const addon =
  "native-ffi-runtime-" +
  process.platform +
  "-" +
  process.arch +
  (process.platform === "linux" ? "-gnu" : "");
copy(
  join(
    dirname(realpathSync("node_modules/@maplibre/native-ffi-runtime")),
    addon,
  ),
  "node_modules/@maplibre/" + addon,
);
const driver = (dir: string) => globSync("harnesses/" + dir + "/*/run.ts")[0]!;
await build({
  entryPoints: {
    sidecar: "src/desktop/sidecar.ts",
    "gl-js": driver("gl-js"),
    "ffi-node": driver("ffi-node"),
  },
  outdir: resolve(runtime),
  outExtension: { ".js": ".mjs" },
  bundle: true,
  format: "esm",
  platform: "node",
  target: "node26",
  banner: {
    js: 'import {createRequire as makeRequire} from "node:module";const require=makeRequire(import.meta.url);',
  },
  external: ["playwright", "@maplibre/native-ffi", "esbuild"],
});
if (!process.env.PROOF_DIR && index.sha256.previews) {
  await install("previews", new AbortController().signal, console.log);
  process.env.PROOF_DIR = folder("previews");
}
execFileSync(process.execPath, ["src/site/build.ts", "desktop"], {
  stdio: "inherit",
});
