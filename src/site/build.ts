import {
  cpSync,
  copyFileSync,
  existsSync,
  globSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { dirname, basename } from "node:path";

import { build } from "esbuild";

import { harness, scenario } from "../protocol.ts";
import { bundleViewer } from "../standalone.ts";

const desktop = process.argv[2] === "desktop";
const root = desktop ? "desktop/ui/" : "dist/";
const read = (file: string) => readFileSync(file, "utf8");
const write = (name: string, text: string) => writeFileSync(root + name, text);
mkdirSync(root + "gl", { recursive: true });
const guards =
  "<meta http-equiv=\"Content-Security-Policy\" content=\"connect-src 'self' data: blob:; img-src 'self' data: blob:; worker-src 'self' blob:;\">";
const handoff = '<script src="../../bridge.js"></script>';
const harnesses = [];
for (const file of globSync("harnesses/*/*/*harness.json")) {
  const h = harness(JSON.parse(read(file)));
  if (desktop) {
    harnesses.push(h);
    continue;
  }
  if (h.id !== "gl-js" && !h.webRoot) continue;
  harnesses.push(h);
  if (!h.webRoot) continue;
  const dir = "apps/" + h.id + "/";
  const from = h.webRoot.replace("$dir", dirname(file));
  cpSync(from, root + dir, { recursive: true });
  const index = dir + "index.html";
  write(
    index,
    read(root + index)
      .replaceAll('"/gl/', '"../../gl/')
      .replace("<head>", "<head>" + guards + handoff),
  );
}
const reasons: Record<string, string> = desktop
  ? {}
  : {
      transit: "MBTA",
      choropleth: "US Census",
      property: "DVF",
    };
const scenes = globSync("scenarios/*.json").map((file) => {
  const name = basename(file, ".json");
  const input = scenario(JSON.parse(read(file)));
  const screenshot =
    name +
    "-" +
    (name === "dashboard" || name === "architecture"
      ? 1
      : name === "property"
        ? 4
        : 0) +
    ".png";
  const proof = process.env.PROOF_DIR;
  let picture;
  if (!reasons[name] && proof && existsSync(proof + "/" + screenshot)) {
    picture = screenshot;
    copyFileSync(proof + "/" + screenshot, root + picture);
  }
  return { name, input, picture, reason: reasons[name] };
});
write("catalog.json", JSON.stringify({ harnesses, scenes }));
if (!desktop) {
  for (const name of [
    "maplibre-gl.mjs",
    "maplibre-gl-shared.mjs",
    "maplibre-gl-worker.mjs",
    "maplibre-gl.css",
  ])
    copyFileSync("node_modules/maplibre-gl/dist/" + name, root + "gl/" + name);
  write(
    "gl/index.html",
    "<html><head>" +
      guards +
      '<link rel="stylesheet" href="maplibre-gl.css"><script src="../bridge.js"></script></head><body style="margin:0"><div id="map"></div><script src="run.js"></script></body></html>',
  );
  write(
    "bridge.js",
    'for (const kind of ["error","unhandledrejection"]) addEventListener(kind,e=>parent.postMessage({error:String(e.message||e.reason)},location.origin));',
  );
  write("worker.js", read("src/site/worker.js"));
}
write("index.html", read("src/site/index.html"));
write("styles.css", read("src/site/styles.css"));
write("viewer.js", await bundleViewer());
await build({
  entryPoints: desktop
    ? { app: "src/desktop/main.tsx" }
    : { "gl/run": "src/site/gl.ts", app: "src/site/main.tsx" },
  outdir: root,
  bundle: true,
  minify: true,
  format: "iife",
  target: "es2022",
  alias: { "csv-parse/sync": "csv-parse/browser/esm/sync" },
  define: { "process.env.NODE_ENV": '"production"' },
});
console.log(
  "Built",
  harnesses.length,
  "harnesses and",
  scenes.filter((x) => x.picture).length,
  "previews",
);
