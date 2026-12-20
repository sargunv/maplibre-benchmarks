import { execFileSync } from "node:child_process";
import { cpSync, existsSync, globSync, mkdirSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";

import { harness } from "../protocol.ts";
import { checkSystemLibraries } from "./macos.ts";

const kind = process.argv[2];
const os =
  process.platform === "win32"
    ? "windows"
    : process.platform === "darwin"
      ? "macos"
      : "linux";
const ext = os === "windows" ? ".exe" : "";
const folder =
  ".work/packages/" + (kind === "web" ? "web" : os + "-" + process.arch);
if (kind !== "web" && kind !== "host") throw Error("Expected web or host");
if (existsSync(folder))
  throw Error("Start with a fresh package directory: " + folder);
mkdirSync(folder, { recursive: true });
function copy(from: string, to: string) {
  // Preserve the relative framework links inside Apple app bundles.
  cpSync(from, folder + "/" + to, { recursive: true, verbatimSymlinks: true });
}
for (const file of globSync("harnesses/*/*/*harness.json")) {
  const h = harness(JSON.parse(readFileSync(file, "utf8")));
  const expand = (s: string) =>
    s.replace("$dir", dirname(file)).replace("$arch", process.arch);
  if (kind === "web") {
    if (h.webRoot && !(h.id.startsWith("flutter-") && h.id.endsWith("-wasm")))
      copy(expand(h.webRoot), h.id);
    continue;
  }
  if (h.platform === os && h.launch) {
    const binary = expand(h.launch[0]!);
    const app = binary.split(".app/")[0];
    if (os === "macos") copy(app + ".app", h.id + ".app");
    else copy(dirname(binary), h.id);
  }
  if (h.id === "ffi-kotlin" || h.id === "compose-desktop") {
    const args = h.launch ?? h.command!;
    copy(dirname(expand(args[args.indexOf("-cp") + 1]!)), h.id);
  }
}
if (kind === "host") {
  checkSystemLibraries("target/release/mln-bench" + ext);
  copy("target/release/mln-bench" + ext, "mln-bench" + ext);
  execFileSync(
    "jlink",
    [
      "--add-modules",
      "java.se,jdk.unsupported,jdk.localedata,jdk.crypto.ec",
      "--no-header-files",
      "--no-man-pages",
      "--strip-debug",
      "--output",
      resolve(folder, "jre"),
    ],
    { stdio: "inherit" },
  );
}
execFileSync("tar", ["-czf", folder + ".tar.gz", "-C", folder, "."], {
  stdio: "inherit",
});
