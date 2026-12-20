import { execFileSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import { resolve } from "node:path";

import { checkSystemLibraries } from "./macos.ts";
import { platform } from "./model.ts";

const os = platform(process.platform);
const folder = ".work/distribution/";
mkdirSync(folder, { recursive: true });
const name = "MapLibre-Benchmarks-" + os + "-" + process.arch;
const release = "desktop/target/release";
const app = "MapLibre Benchmarks.app";
const mac = os === "macos",
  win = os === "windows";
const binary = "maplibre-benchmarks" + (win ? ".exe" : "");
if (mac)
  execFileSync(
    process.execPath,
    [
      resolve("node_modules/@tauri-apps/cli/tauri.js"),
      "bundle",
      "--bundles",
      "app",
    ],
    { cwd: "desktop", stdio: "inherit" },
  );
const file = mac
  ? release + "/bundle/macos/" + app + "/Contents/MacOS/maplibre-benchmarks"
  : release + "/" + binary;
checkSystemLibraries(file);
execFileSync(resolve(file), ["--smoke-test"], {
  timeout: 60000,
  stdio: "inherit",
  windowsHide: true,
});
const archive = resolve(folder, name + (win ? ".zip" : ".tar.gz"));
execFileSync(
  "tar",
  [
    win ? "-acf" : "-czf",
    archive,
    "-C",
    mac ? release + "/bundle/macos" : release,
    ...(mac ? [app] : [binary, "runtime"]),
  ],
  { stdio: "inherit" },
);
console.log(archive);
