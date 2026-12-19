import assert from "node:assert/strict";
import { globSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { test } from "node:test";

import { metrics, p95, snapshot, type RequestTiming } from "../src/measure.ts";
import { compile, scenario, harness, job, trace } from "../src/protocol.ts";
import { markdown } from "../src/report.ts";
import { Cache, prepare, link } from "../src/resources.ts";
import { webFile } from "../src/web.ts";

const read = (path: string): unknown => JSON.parse(readFileSync(path, "utf8"));
const paris = scenario(read("scenarios/legacy/paris.json"));
const plan = compile(paris);
const sampleJob = job({ ...plan, style: "http://localhost/style.json" });
const valid = trace({
  protocol: 1,
  ready: 100,
  start: 600,
  end: 8400,
  frames: [50, 100, 605, 610, 665, 2800, 6205],
  errors: [],
  environment: "test",
  sent: plan.samples.map(({ at }, index) => ({ index, time: 600 + at })),
});

await test("every manifest and scenario conforms to the checked-in contract", () => {
  const ids = globSync("harnesses/*/*/*harness.json").map(
    (file) => harness(read(file)).id,
  );
  assert.equal(new Set(ids).size, ids.length);
  for (const platform of ["android", "ios"]) {
    const apps = new Set<string>();
    for (const sdk of [
      "compose",
      "flutter",
      "flutter-gl",
      "react-native",
      platform,
    ]) {
      const id = sdk === platform ? platform : sdk + "-" + platform;
      assert.ok(ids.includes(id), id);
      const file = globSync("harnesses/" + sdk + "/*/*harness.json").find(
        (path) => harness(read(path)).id === id,
      )!;
      const item = harness(read(file));
      assert.equal(item.platform, platform);
      assert.ok(item.appId && !apps.has(item.appId));
      apps.add(item.appId);
      assert.ok(item.engineVersion);
      assert.equal(item.surface, "view");
    }
  }
  for (const path of globSync("scenarios/**/*.json")) {
    const s = scenario(read(path));
    const compiled = compile(s, [{}, {}], (sample) => {
      sample.camera = s.initial;
    });
    assert.ok(
      compiled.samples.every(
        (s, i) => s.at > (compiled.samples[i - 1]?.at ?? -1),
      ),
    );
    assert.equal(
      compiled.duration,
      s.actions.reduce((total, s) => total + s.duration, 0),
    );
  }
  assert.throws(() => scenario({ ...paris, protocol: 2 }));
  assert.throws(() =>
    scenario({ ...paris, actions: [{ op: "unknown", duration: 100 }] }),
  );
  assert.throws(() => scenario({ ...paris, extra: "typo" }));
  assert.throws(() =>
    compile(scenario(read("scenarios/legacy/earthquakes.json"))),
  );
});

await test("desktop and browser manifests select the correct embedded renderer", () => {
  const catalog = globSync("harnesses/*/*/*harness.json").map((file) =>
    harness(read(file)),
  );
  const get = (id: string) => {
    const spec = catalog.find((h) => h.id === id);
    assert.ok(spec, id);
    return spec;
  };
  for (const [id, reference] of [
    ["compose-desktop", "compose-android"],
    ["compose-macos", "compose-android"],
    ["compose-web-js", "compose-android"],
    ["compose-web-wasm", "compose-android"],
    ["flutter-windows", "flutter-android"],
    ["flutter-macos", "flutter-android"],
    ["flutter-linux", "flutter-android"],
    ["flutter-web", "gl-js"],
    ["flutter-gl-web", "gl-js"],
    ["flutter-web-wasm", "gl-js"],
    ["flutter-gl-web-wasm", "gl-js"],
  ] as const) {
    const spec = get(id);
    assert.equal(spec.engine, get(reference).engine);
    assert.equal(spec.engineVersion, get(reference).engineVersion);
    assert.equal(spec.surface, "view");
    if (id.includes("-web")) {
      assert.ok(spec.webRoot);
      assert.equal(spec.webTarget, id.endsWith("-wasm") ? "wasm" : "js");
    } else assert.ok(spec.launch?.length);
  }
  const app = get("flutter-web");
  assert.throws(() => harness({ ...app, launch: ["also-launch"] }));
  assert.throws(() => harness({ ...app, platform: "windows" }));
});

await test("web app assets stay inside the selected build directory", () => {
  const root = "harnesses/flutter";
  assert.equal(webFile(root, ""), resolve(root, "index.html"));
  assert.throws(() => webFile(root, "%2E%2E%2F%2E%2E%2FREADME.md"));
  assert.throws(() => webFile(root, encodeURIComponent(resolve("README.md"))));
  assert.throws(() => webFile(root, "0.4.1"));
});

await test("map setup, style, first and full frames use separate clocks for both maps", () => {
  const request = job({
    ...sampleJob,
    warmStyle: "http://localhost/warm/style.json",
  });
  const first = { ...valid, init: 125, styled: 25, full: 100 };
  const warm = { ...first, init: 15, sent: [], end: 600, frames: [50, 100] };
  const t = trace({ ...first, warm });
  const summary = metrics(paris, request, t);
  assert.equal(summary.initMs, 125);
  assert.equal(summary.styleMs, 25);
  assert.equal(summary.firstFrameMs, 50);
  assert.equal(summary.fullFrameMs, 100);
  assert.equal(summary.createToFullMs, 225);
  assert.equal(summary.warm?.createToFullMs, 115);
  assert.equal(metrics(paris, sampleJob, valid).fullFrameMs, null);
  assert.equal(
    metrics(paris, sampleJob, { ...first, full: 605 }).fullFrameMs,
    null,
  );
  assert.throws(() => metrics(paris, request, first));
  assert.throws(() =>
    metrics(paris, request, { ...t, warm: { ...warm, full: 60 } }),
  );
  assert.throws(() =>
    metrics(paris, request, { ...t, warm: { ...warm, styled: 75 } }),
  );
  assert.throws(() =>
    metrics(paris, request, {
      ...t,
      warm: { ...warm, errors: ["tile failed"] },
    }),
  );
  assert.throws(() => metrics(paris, request, { ...t, warm: first }));
  assert.throws(() => trace({ ...first, init: -1 }));
});

await test("motion has identical endpoints, a zoom-out arc, and a single jump", () => {
  const flight = plan.samples.filter((s) => s.action === 1);
  assert.equal(flight.length, 204);
  assert.ok(flight[101]!.camera!.zoom < paris.initial.zoom);
  assert.deepEqual(
    flight.at(-1)?.camera,
    JSON.parse(readFileSync("scenarios/legacy/paris.json", "utf8")).actions[1]
      .to,
  );
  assert.equal(plan.samples.filter((s) => s.action === 2).length, 1);
  assert.equal(plan.samples.at(-1)?.at, 5600);
});

await test("measure action boundaries and count at most one callback per 60 Hz slot", () => {
  const result = metrics(paris, sampleJob, valid);
  assert.equal(result.actions[0]?.nextFrameMs, 5);
  assert.equal(result.actions[0]?.cadence?.occupiedSlots, 2);
  assert.equal(result.actions[0]?.cadence?.slots, 132);
  assert.equal(result.actions[0]?.cadence?.longestGapMs, 2135);
  assert.equal(result.actions[2]?.cadence, null);
  assert.equal(p95([0, 3, 1, 2]), 3);
  assert.equal(p95([]), null);
  assert.throws(() => metrics(paris, sampleJob, { ...valid, frames: [42, 3] }));
  assert.throws(() =>
    metrics(paris, sampleJob, { ...valid, sent: valid.sent.slice(0, -1) }),
  );
  assert.throws(() =>
    metrics(paris, sampleJob, { ...valid, errors: ["tile missing"] }),
  );
  assert.match(
    markdown(
      [
        {
          name: "paris",
          round: 1,
          harness: harness(read("harnesses/gl-js/6.23.0/harness.json")),
          summary: result,
          discarded: [],
          tiles: { count: 2, cancelled: 0, pending: 0, serveP95Ms: 8 },
          trace: valid,
        },
      ],
      { delayMs: 0, mbps: 0 },
    ),
    /2 \/ 132/,
  );
});

await test("capture coalesces duplicate requests, rewrites every resource and fails closed", async () => {
  const urls: string[] = [];
  const host = "https://tiles.openfreemap.org";
  const cache = new Cache(async (url) => {
    urls.push(url);
    const body =
      url === paris.style
        ? {
            version: 8,
            sources: { a: { type: "vector", url: host + "/planet" } },
            layers: [],
            sprite: host + "/atlas",
            glyphs: host + "/fonts/{fontstack}/{range}.pbf",
          }
        : { tiles: [host + "/v/{z}/{x}/{y}.pbf"] };
    return {
      body: Buffer.from(JSON.stringify(body)),
      type: "application/json",
      status: 200,
    };
  });
  const { file } = await prepare(paris, cache);
  const base = "http://127.0.0.1:7357/first";
  const style = (await file("/style.json", base)).body.toString();
  assert.ok(!style.includes(host));
  assert.ok(style.includes(base + "/tile/2/{z}/{x}/{y}.pbf"));
  const tile = "/tile/2/5/8/12.pbf";
  await Promise.all([
    file(tile, base),
    file(tile, base),
    file("/sprite/0/atlas@2x.json", base),
    file("/glyph/1/Noto%20Sans/0-255.pbf", base),
  ]);
  assert.deepEqual(urls.slice(2), [
    host + "/v/5/8/12.pbf",
    host + "/atlas@2x.json",
    host + "/fonts/Noto%20Sans/0-255.pbf",
  ]);
  cache.frozen = true;
  await file(tile, "http://localhost/second");
  await assert.rejects(cache.get(host + "/v/5/8/13.pbf"), /Outside capture/);
  assert.equal(urls.length, 5);
});

await test("declarative clients own only the observations overlay", async () => {
  const input = scenario(read("scenarios/legacy/earthquakes.json"));
  const cache = new Cache(async (url) => ({
    body: Buffer.from(
      JSON.stringify(
        url === input.style
          ? {
              version: 8,
              sources: {},
              layers: [{ id: "base", type: "background" }],
              sprite: "https://tiles.openfreemap.org/atlas",
              glyphs:
                "https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf",
            }
          : {
              features: [
                { geometry: { type: "Point", coordinates: [1, 2, 3] } },
              ],
            },
      ),
    ),
    type: "application/json",
    status: 200,
  }));
  const { file, plan } = await prepare(input, cache);
  const style = async (overlay: boolean) =>
    (await file("/style.json", "http://localhost", overlay)).body.toString();
  const native = await style(false);
  assert.match(native, /"circle-radius":4/);
  const wrapper = await style(true);
  assert.doesNotMatch(wrapper, /observations/);
  assert.match(wrapper, /"id":"base"/);
  assert.match(plan.samples[0]!.data!, /"coordinates":\[1,2\]/);
  assert.equal(await style(false), native);
});

await test("latency and a shared transfer budget delay concurrent responses", async () => {
  const send = link({ delayMs: 15, mbps: 8 });
  const start = performance.now();
  await Promise.all([send(25000), send(25000)]);
  assert.ok(performance.now() - start >= 59);
});

await test("pending and cancelled transfers cannot change a finished trial", () => {
  const late: RequestTiming = {
    path: "/tile/0/2/1/1.pbf",
    outcome: "pending",
    bytes: 0,
    ms: null,
  };
  const report = snapshot([
    late,
    { ...late, outcome: "served", bytes: 400, ms: 25 },
    { ...late, outcome: "cancelled", ms: 120 },
    { ...late, path: "/style.json", outcome: "served", bytes: 500, ms: 10 },
  ]);
  late.outcome = "served";
  late.ms = 250;
  assert.equal(report.requests[0]?.outcome, "pending");
  assert.deepEqual(report.tiles, {
    count: 1,
    bytes: 400,
    cancelled: 1,
    pending: 1,
    serveP95Ms: 25,
  });
});

await test("a missed resource downloads only between trials and retries are bounded", async () => {
  let active = false;
  const downloads: string[] = [];
  const cache = new Cache(async (url) => {
    assert.equal(active, false);
    downloads.push(url);
    return {
      body: Buffer.alloc(1),
      type: "application/octet-stream",
      status: 200,
    };
  });
  cache.frozen = true;
  let attempts = 0;
  await cache.replay(async (discarded) => {
    active = true;
    attempts++;
    try {
      await cache.get("glyph");
      assert.deepEqual(discarded, [["glyph"]]);
    } finally {
      active = false;
    }
  });
  assert.equal(attempts, 2);
  assert.deepEqual(downloads, ["glyph"]);
  assert.equal(cache.frozen, true);
  await assert.rejects(
    cache.replay(async (discarded) => {
      await cache.get("tile-" + discarded.length);
    }),
    /Outside capture: tile-2/,
  );
  assert.deepEqual(downloads, ["glyph", "tile-0", "tile-1"]);
  await assert.rejects(
    cache.replay(async () => {
      throw Error("SDK failed");
    }),
    /SDK failed/,
  );
});
