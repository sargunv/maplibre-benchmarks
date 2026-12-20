import { readFileSync } from "node:fs";

import { build } from "esbuild";

import type { Report } from "./report.ts";
import { standalone } from "./site/export.ts";

export async function bundleViewer() {
  const result = await build({
    entryPoints: ["src/site/viewer.tsx"],
    bundle: true,
    write: false,
    minify: true,
    target: "es2022",
    define: { "process.env.NODE_ENV": '"production"' },
  });
  return result.outputFiles[0]!.text;
}
export async function htmlReport(report: Report) {
  return standalone(
    report,
    await bundleViewer(),
    readFileSync("src/site/styles.css", "utf8"),
  );
}
