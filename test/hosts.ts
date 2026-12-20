// Exercise real renderer callbacks without live data or benchmark output.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { globSync, readFileSync } from "node:fs";
import { createServer } from "node:http";
import { dirname } from "node:path";

import { folder, install } from "../src/desktop/packages.ts";
import { compile, harness, trace, type Trace } from "../src/protocol.ts";
import { openWebPage } from "../src/web.ts";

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
const target = process.argv[2];
assert.ok(target === "web" || target === "linux");
const apps = globSync("harnesses/*/*/*harness.json")
  .map((path) => ({
    path,
    spec: harness(JSON.parse(readFileSync(path, "utf8"))),
  }))
  .filter(
    ({ spec }) =>
      spec.platform === target ||
      (target === "linux" && spec.platform === "desktop"),
  );
assert.ok(apps.length > 0);
const packaged = target === "linux" && process.env.TEST_HOST_PACKAGE;
const key = "linux-" + process.arch;
if (packaged) await install(key, new AbortController().signal, console.log);
for (const { path, spec } of apps) {
  const { id } = spec;
  const expand = (p: string) =>
    p.replace("$dir", dirname(path)).replace("$arch", process.arch);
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
      res.end(
        JSON.stringify({
          ...plan,
          style: origin + "/style.json",
          repeatActions: true,
          warmStyle: origin + "/warm/style.json",
        }),
      );
    else if (req.url === "/style.json" || req.url === "/warm/style.json")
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
  const web = spec.webRoot
    ? openWebPage(
        expand(spec.webRoot),
        id,
        { ...plan, style: origin + "/style.json" },
        url,
        result.reject,
        spec.webTarget,
      ).catch((error: unknown) => result.reject(error))
    : undefined;
  const cmd = spec.launch?.map(expand);
  if (cmd && packaged) {
    if (id === "compose-desktop") {
      cmd[0] = folder(key) + "/jre/bin/java";
      cmd[cmd.indexOf("-cp") + 1] = folder(key) + "/" + id + "/*";
    } else cmd[0] = folder(key) + "/" + id + "/benchmodern";
  }
  const child =
    cmd &&
    spawn(cmd[0]!, [...cmd.slice(1), url], {
      stdio: "inherit",
      env: {
        ...process.env,
        ...(id === "compose-desktop" && { EGL_PLATFORM: "surfaceless" }),
        BENCH_JOB: url,
      },
    });
  child?.on("error", result.reject);
  child?.on("exit", (code) =>
    result.reject(Error(id + " exited with " + code)),
  );
  const timer = setTimeout(
    () => result.reject(Error(id + " timed out")),
    60000,
  );
  try {
    const t = await result.promise;
    assert.ok(t.warm);
    for (const pass of [t, t.warm]) {
      assert.deepEqual(pass.errors, []);
      assert.ok(pass.init !== undefined && pass.init >= 0);
      assert.ok(pass.styled !== undefined && pass.styled <= pass.frames[0]!);
      assert.ok(pass.full !== undefined && pass.frames.includes(pass.full));
    }
    assert.equal(t.warm.sent.at(-1)?.index, plan.samples.length - 1);
    assert.equal(t.sent.at(-1)?.index, plan.samples.length - 1);
    assert.ok(t.frames.some((ms) => ms >= t.start));
    if (spec.webTarget && id.startsWith("flutter"))
      assert.ok(
        t.environment.startsWith(
          spec.webTarget === "wasm" ? "web Wasm" : "web JS",
        ),
        t.environment,
      );
    console.log(id, "rendered the offline job", t.environment);
  } finally {
    clearTimeout(timer);
    child?.kill();
    await (await web)?.browser.close();
    server.close();
    server.closeAllConnections();
  }
}
