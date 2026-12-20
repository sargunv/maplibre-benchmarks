import assert from "node:assert/strict";
import { test } from "node:test";

import { footprint, pss, sampler } from "../src/memory.ts";
import type { Memory } from "../src/report.ts";
import { standalone } from "../src/site/export.ts";
import { parseReport } from "../src/site/read.ts";

await test("memory probes select the current physical footprint and PSS in bytes", () => {
  assert.equal(pss("TOTAL PSS: 68,123 TOTAL RSS: 99111"), 68123 * 1024);
  assert.equal(pss("  TOTAL   1209  2345  3699"), 1209 * 1024);
  assert.equal(
    footprint("Physical footprint (peak): 1.2G\nPhysical footprint: 74.5M"),
    74.5 * 1024 ** 2,
  );
  assert.throws(() => pss("No process found"));
  assert.throws(() => footprint("Physical footprint (peak): 12.3M"));
});

await test("profiling samples loaded and retained independently of the active peak", async () => {
  const row: Memory = { id: "sdk", name: "test", method: "test" };
  const samples = [100, 200, 300];
  const session = sampler(row, async () => samples.shift()!, 60000);
  try {
    for (const phase of [
      "baseline",
      "baseline",
      "loaded",
      "disposed",
      "disposed",
    ])
      await session.checkpoint(phase);
    assert.deepEqual(row, {
      id: "sdk",
      name: "test",
      method: "test",
      samples: 3,
      baseline: 100,
      loaded: 200,
      peak: 200,
      retained: 300,
    });
  } finally {
    session.cancel();
  }
});

await test("unavailable probes report a failure without inventing measurements", async () => {
  const row: Memory = { id: "sdk", name: "test", method: "test" };
  const session = sampler(row, async () => Number.NaN);
  await session.checkpoint("baseline");
  assert.match(row.error!, /unavailable/);
  assert.equal(row.samples, undefined);
});

const identity = {
  name: "scene",
  round: 1,
  harness: {
    id: "driver",
    surface: "view",
    version: "sdk",
    engine: "renderer",
    engineVersion: "revision",
  },
};
const read = (row: unknown) =>
  parseReport(
    JSON.stringify({ network: { delayMs: 0, mbps: 0 }, rows: [row] }),
  );
await test("an imported report round-trips traces, escapes inline markup and preserves unknown fields", () => {
  const text = "</script><script>alert(1)</script>";
  const row = {
    ...identity,
    summary: { actions: [] },
    trace: { frames: [1], start: 2, end: 3, environment: text },
    tiles: { count: 1, cancelled: 0, pending: 0 },
    extra: text,
  };
  const report = read(row);
  const html = standalone(report, "", "body{}");
  assert.ok(!html.includes(text));
  const json = html.split('id="data">')[1]!.split("</script>")[0]!;
  assert.deepEqual(parseReport(json).rows, [row]);
});

await test("malformed, ambiguous and empty imports fail before rendering", () => {
  assert.throws(() => read({ ...identity, summary: { actions: [] } }));
  assert.throws(() => read({ ...identity, summary: {}, invalid: "failed" }));
  assert.throws(() => read({ ...identity, skipped: [{}] }));
  assert.throws(() =>
    parseReport('{"rows":[],"network":{"delayMs":0,"mbps":0}}'),
  );
  assert.doesNotThrow(() => read({ ...identity, skipped: ["terrain"] }));
  assert.doesNotThrow(() => read({ ...identity, invalid: "missing tile" }));
});
