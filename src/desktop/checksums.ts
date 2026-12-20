import { createHash } from "node:crypto";
import { globSync, readFileSync, writeFileSync } from "node:fs";
import { basename } from "node:path";

import { catalog } from "../controller.ts";
import { pack } from "./model.ts";
const version = process.argv[2];
if (!version || !/^\d+\.\d+\.\d+$/.test(version))
  throw Error("Pass a release version");
const expected = new Set([
  "previews",
  "linux-x64",
  "macos-arm64",
  "windows-x64",
]);
for (const { spec } of catalog) {
  const key = pack(spec, "windows-x64");
  if (key) expected.add(key);
}
const sha256: Record<string, string> = {};
for (const file of globSync(".work/published/**/*.tar.gz").sort()) {
  const key = basename(file, ".tar.gz");
  if (!expected.delete(key)) throw Error("Duplicate or unknown package " + key);
  sha256[key] = createHash("sha256").update(readFileSync(file)).digest("hex");
}
if (expected.size) throw Error("Missing packages: " + [...expected].join(", "));
writeFileSync(
  "desktop/packages.json",
  JSON.stringify({ version, sha256 }, null, 2) + "\n",
);
