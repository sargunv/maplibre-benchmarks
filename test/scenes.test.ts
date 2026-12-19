import assert from "node:assert/strict";
import { globSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { gzipSync } from "node:zlib";

import { gallery } from "../src/gallery.ts";
import { metrics, snapshot } from "../src/measure.ts";
import {
  capabilities,
  compile,
  harness,
  job,
  scenario,
  trace,
  type Scenario,
} from "../src/protocol.ts";
import { markdown } from "../src/report.ts";
import { Cache, prepare } from "../src/resources.ts";
import { collection, point, type Style } from "../src/scenes/base.ts";
import { population } from "../src/scenes/data.ts";
import { navigation, transit } from "../src/scenes/mobility.ts";

const read = (p: string): unknown => JSON.parse(readFileSync(p, "utf8"));
const scene = (name: string) => scenario(read("scenarios/" + name + ".json"));
const host = "https://tiles.openfreemap.org";
const local = "http://localhost/capture";
function base(): Style {
  return {
    version: 8,
    sources: {
      openmaptiles: { type: "vector", tiles: [host + "/{z}/{x}/{y}.pbf"] },
    },
    layers: [],
    glyphs: host + "/fonts/{fontstack}/{range}.pbf",
    sprite: host + "/atlas",
  };
}
const gl = harness(read("harnesses/gl-js/6.23.0/harness.json"));

await test("every scene has an implementation and capabilities follow from the authoring contract", () => {
  for (const path of globSync("scenarios/*.json")) {
    const input = scenario(read(path));
    assert.ok(input.scene);
    assert.ok(
      capabilities(input).every((flag) => gl.capabilities.includes(flag)),
      path,
    );
  }
  const city = scene("skyline"),
    advanced = scene("architecture");
  assert.deepEqual(city.actions, advanced.actions);
  assert.ok(!capabilities(city).includes("wall-ao"));
  assert.ok(capabilities(advanced).includes("wall-ao"));
  assert.throws(
    () => capabilities({ ...city, actions: scene("navigation").actions }),
    /requires navigation/,
  );
  assert.throws(
    () => capabilities({ ...scene("feed"), actions: city.actions }),
    /Invalid multi-map/,
  );
  assert.throws(() => harness({ ...gl, capabilities: ["imaginary"] }));
  assert.match(
    markdown(
      [{ name: "architecture", round: 0, harness: gl, skipped: ["wall-ao"] }],
      { delayMs: 0, mbps: 0 },
    ),
    /requires wall-ao/,
  );
});

await test("recorded fixes drive camera, travelled line and heading in a single sample", () => {
  const input = scene("navigation");
  assert.ok(input.scene?.kind === "navigation");
  const track = { ...input.scene, track: 1, count: 3, offset: 0 };
  const data = gzipSync("track,lat,lon\n1,50,20\n1,50,20.001\n1,50.001,20.001");
  const play = navigation(base(), track, input.initial, data);
  const plan = compile(input, [], play);
  const follow = plan.samples.filter((s) => s.action === 0);
  assert.equal(follow.length, 720);
  assert.ok(follow.every((s) => s.camera && s.data));
  const last = follow.at(-1)!;
  assert.equal(last.camera?.bearing, 0);
  assert.deepEqual(
    JSON.parse(last.data!).features[1].geometry.coordinates,
    [20.001, 50.001],
  );
  assert.throws(
    () => navigation(base(), { ...track, count: 4 }, input.initial, data),
    /GPS/,
  );
});

await test("transit pairs real positions by vehicle and route and uses the short heading arc", () => {
  const fleet = (timestamp: number, longitude: number, bearing: number) => ({
    header: { timestamp },
    entity: [
      {
        id: "tram",
        vehicle: {
          trip: { route_id: "Green-B" },
          position: { latitude: 42.35, longitude, bearing },
        },
      },
    ],
  });
  const old = fleet(5, -71.08, 350),
    next = fleet(16, -71.07, 10);
  assert.throws(() => transit(base(), old, old), /advance/);
  assert.throws(() => transit(base(), old, fleet(16, -71.08, 350)), /moving/);
  const plan = compile(scene("transit"), [], transit(base(), old, next));
  const midway = JSON.parse(plan.samples[19]!.data!).features[0];
  assert.equal(midway.properties.bearing % 360, 0);
  assert.ok(Math.abs(midway.geometry.coordinates[0] + 71.075) < 1e-7);
});

await test("weather, terrain and alternate styles have only local fetch targets", async () => {
  const seen: string[] = [];
  const cache = new Cache(async (url) => {
    seen.push(url);
    return {
      body: Buffer.from(JSON.stringify(base())),
      type: "application/json",
      status: 200,
    };
  });
  for (const name of ["weather", "terrain", "themes", "architecture"]) {
    const { file, plan } = await prepare(scene(name), cache);
    const content = async (fileName: string) =>
      (await file("/" + fileName + ".json", local)).body.toString();
    const style = await content("style");
    assert.doesNotMatch(style, /https:\/\//);
    if (name === "weather") {
      const urls = Object.values(
        JSON.parse(style).sources as Record<string, { url?: string }>,
      ).flatMap((s) => (s.url ? [s.url] : []));
      assert.equal(urls.length, 10);
      assert.equal(
        plan.samples.filter((s) => s.radar !== undefined).length,
        20,
      );
      for (const url of urls) await file(url.slice(local.length), local);
      assert.equal(seen.filter((s) => s.includes("TIME=")).length, 10);
    }
    if (name === "terrain") assert.match(style, /color-relief/);
    if (name === "architecture") assert.match(style, /distance-from-camera/);
    if (name === "themes") {
      assert.match(await content("aerial"), /localhost.*jpeg/);
      assert.doesNotMatch(await content("night"), /https:\/\//);
    }
  }
});

await test("cluster and symbol settings survive the declarative SDK overlay split", async () => {
  const input = scene("property");
  const cache = new Cache(async (url) => ({
    body:
      url === input.style
        ? Buffer.from(JSON.stringify(base()))
        : gzipSync(
            "id_mutation,nature_mutation,type_local,valeur_fonciere,latitude,longitude\n1,Vente,Appartement,375000,48.858,2.372\n1,Vente,Appartement,300000,48.859,2.373",
          ),
    type: "application/octet-stream",
    status: 200,
  }));
  const { plan, file, overlay } = await prepare(input, cache);
  const native = JSON.parse((await file("/style.json", local)).body.toString());
  const sdk = JSON.parse(overlay!);
  assert.equal(
    sdk.options.clusterRadius,
    native.sources.observations.clusterRadius,
  );
  assert.deepEqual(sdk.layers, native.layers);
  assert.doesNotMatch(
    (await file("/style.json", local, true)).body.toString(),
    /observations/,
  );
  const selected = JSON.parse(plan.samples.at(-1)!.data!).features;
  assert.equal(selected.length, 1);
  assert.equal(selected[0].properties.selected, true);
});

await test("county states measure change against the same 2010 baseline", () => {
  const years = Array.from(
    { length: 10 },
    (_, i) => "POPESTIMATE" + (2010 + i),
  );
  const ids = Array.from({ length: 254 }, (_, i) => i * 2 + 1);
  const csv = Buffer.from(
    [
      "STATE,COUNTY,STNAME," + years.join(","),
      ...ids.map(
        (i) => "48," + i + ",Texas,100,101,102,103,104,105,106,107,108,109",
      ),
    ].join("\n"),
  );
  const counties = collection(
    ids.map((i) => ({ ...point([0, 0]), id: 48000 + i })),
  );
  const plan = compile(
    scene("choropleth"),
    [],
    population(base(), counties, csv),
  );
  assert.equal(plan.samples[8]?.states?.length, 254);
  assert.ok(Math.abs(plan.samples[8]!.states![0]!.value - 9) < 1e-6);
  assert.throws(() => population(base(), collection(), csv), /254/);
});

function trial(input: Scenario) {
  const plan = job({ ...compile(input), style: local + "/style.json" });
  const start = 600,
    end = start + plan.duration + 1000;
  const frames = [10, 20, 2200, 2700];
  const pass = trace({
    protocol: 1,
    ready: 20,
    init: 4,
    styled: 5,
    full: 20,
    start,
    end,
    frames,
    errors: [],
    environment: "test",
    sent: plan.samples.map(({ at }, index) => ({ index, time: start + at })),
    views: plan.views?.map((_, index) => ({
      index,
      mounted: 0,
      first: 10,
      full: 20,
      removed: end,
      frames,
    })),
  });
  return { plan, pass };
}

await test("dashboard cadence and feed lifetimes are per map, including the second pass", () => {
  const input = scene("dashboard"),
    { plan, pass } = trial(input);
  const pair = {
    ...plan,
    warmStyle: local + "/warm/style.json",
    repeatActions: true,
  };
  const result = metrics(input, pair, { ...pass, warm: pass });
  assert.equal(result.warm?.actions?.[1]?.perView?.length, 4);
  assert.equal(result.views?.[2]?.firstMs, 10);
  assert.throws(
    () => metrics(input, pair, { ...pass, warm: { ...pass, sent: [] } }),
    /endpoint/,
  );
  assert.throws(
    () => metrics(input, plan, { ...pass, views: pass.views!.slice(1) }),
    /count/,
  );
  const feed = scene("feed"),
    churn = trial(feed);
  assert.throws(() => metrics(feed, churn.plan, churn.pass), /lifetime/);
  const views = churn.pass.views!.map((v, i) => {
    const mounted = i < 2 ? 0 : 600 + (i - 2) * 1700;
    return {
      ...v,
      mounted,
      first: mounted + 10,
      full: i === 3 ? undefined : mounted + 20,
      frames: [mounted + 10, mounted + 20],
      removed: i < 5 ? 600 + (i + 1) * 1700 : churn.pass.end,
    };
  });
  assert.equal(
    metrics(feed, churn.plan, { ...churn.pass, views }).views?.[3]?.fullMs,
    null,
  );
});

await test("a theme switch requires a full frame from that action", () => {
  const input = scene("themes");
  input.actions = [{ op: "switch", theme: "night", duration: 2000 }];
  const { plan, pass } = trial(input);
  assert.throws(() => metrics(input, plan, pass), /switch/);
  const switched = (time: number) =>
    metrics(input, plan, { ...pass, switches: [{ index: 0, time }] });
  assert.equal(switched(2200).actions[0]?.switchMs, 1600);
  assert.throws(() => switched(20), /complete frame/);
  assert.throws(() => switched(2300), /complete frame/);
});

await test("only completed simulated hits count and proofs escape author text", () => {
  const req = { path: "/style.json", cached: true, ms: 2, bytes: 10 };
  assert.equal(
    snapshot([
      { ...req, outcome: "served" },
      { ...req, outcome: "cancelled" },
    ]).cached,
    1,
  );
  const html = gallery([
    { name: "navigation", input: { ...scene("navigation"), title: "<title>" } },
  ]);
  assert.match(html, /&lt;title&gt;/);
  assert.match(html, /navigation-1.png/);
});
