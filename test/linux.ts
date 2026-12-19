// Exercise real renderer callbacks under Xvfb without live data or benchmark output.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { globSync, readFileSync } from "node:fs";
import { createServer } from "node:http";
import { dirname } from "node:path";

import { compile, harness, trace, type Trace } from "../src/protocol.ts";

const initial = { lon: 2.35, lat: 48.85, bearing: 0, pitch: 0, zoom: 10 };
const plan = compile({
  protocol: 1,
  style: "http://localhost/style.json",
  initial,
  actions: [{ op: "pan", duration: 500, to: { ...initial, lon: 2.38 } }],
});
const style = {
  version: 8,
  sources: {
    point: {
      type: "geojson",
      data: { type: "Point", coordinates: [initial.lon, initial.lat] },
    },
  },
  layers: [
    {
      id: "dot",
      type: "circle",
      source: "point",
      paint: { "circle-radius": 8 },
    },
  ],
};
for (const id of ["compose-desktop", "flutter-linux"]) {
  const [path] = globSync("harnesses/*/*/" + id + ".harness.json");
  const spec = harness(JSON.parse(readFileSync(path!, "utf8")));
  const [cmd, ...args] = spec.launch!.map((p) =>
    p.replace("$dir", dirname(path!)).replace("$arch", process.arch),
  );
  const result = Promise.withResolvers<Trace>();
  const server = createServer((req, res) => {
    if (req.url === "/trace" && req.method === "POST") {
      let body = "";
      req.setEncoding("utf8");
      req.on("data", (part: string) => {
        body += part;
      });
      req.on("end", () => {
        res.end("ok");
        try {
          result.resolve(trace(JSON.parse(body)));
        } catch (e) {
          result.reject(e);
        }
      });
    } else if (req.url === "/job")
      res.end(JSON.stringify({ ...plan, style: origin + "/style.json" }));
    else if (req.url === "/style.json")
      res
        .writeHead(200, { "Content-Type": "application/json" })
        .end(JSON.stringify(style));
    else res.writeHead(404).end();
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const origin = "http://127.0.0.1:" + address.port;
  const url = origin + "/job";
  const child = spawn(cmd!, [...args, url], {
    stdio: "inherit",
    env: {
      ...process.env,
      ...(id === "compose-desktop" && { EGL_PLATFORM: "surfaceless" }),
      BENCH_JOB: url,
    },
  });
  child.on("error", result.reject);
  child.on("exit", (code) => result.reject(Error(id + " exited with " + code)));
  const timer = setTimeout(
    () => result.reject(Error(id + " timed out")),
    60000,
  );
  try {
    const t = await result.promise;
    assert.deepEqual(t.errors, []);
    assert.equal(t.sent.at(-1)?.index, plan.samples.length - 1);
    assert.ok(t.frames.some((ms) => ms >= t.start));
    console.log(id, "rendered the offline job");
  } finally {
    clearTimeout(timer);
    child.kill();
    server.close();
    server.closeAllConnections();
  }
}
