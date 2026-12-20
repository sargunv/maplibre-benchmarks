import * as v from "valibot";

import type { Report } from "../report.ts";

// The portable JVM harness runs on the same host as OS-specific windows.
export function comparisonGroup(
  h: { id: string; surface: string; platform?: string },
  host?: string,
) {
  const platform =
    h.platform === "desktop"
      ? host === "win32"
        ? "windows"
        : host === "darwin"
          ? "macos"
          : (host ?? "desktop")
      : (h.platform ?? (h.id === "gl-js" ? "web" : "host"));
  return h.surface + " · " + platform;
}

// Validate every field the viewer reads. Keep the original document (including
// raw traces and fields from other protocol revisions) for re-export.
const n = v.number(),
  s = v.string(),
  maybe = v.nullish(n);
const cadence = v.object({
  p95GapMs: maybe,
  longestGapMs: n,
  over50ms: n,
  slots: n,
  occupiedSlots: n,
});
const action = v.object({
  op: s,
  duration: v.pipe(n, v.minValue(1), v.maxValue(60000)),
  updates: n,
  planned: n,
  nextFrameMs: maybe,
  dispatchLagP95Ms: maybe,
  switchMs: maybe,
  cadence: v.nullish(cadence),
  perView: v.optional(v.array(v.object({ p95GapMs: maybe, longestGapMs: n }))),
});
const view = v.object({
  label: s,
  mountedMs: maybe,
  lifetimeMs: maybe,
  firstMs: maybe,
  fullMs: maybe,
});
const pass = {
  initMs: maybe,
  styleMs: maybe,
  firstFrameMs: maybe,
  fullFrameMs: maybe,
  readyMs: maybe,
  createToFullMs: maybe,
  createToReadyMs: maybe,
  actions: v.optional(v.array(action)),
  views: v.optional(v.array(view)),
};
const events = { frames: v.array(n), start: n, end: n };
const tiles = v.object({
  count: n,
  cancelled: n,
  pending: n,
  serveP95Ms: maybe,
});
const valid = v.object({
  summary: v.object({
    ...pass,
    actions: v.array(action),
    warm: v.optional(v.object(pass)),
  }),
  trace: v.object({
    ...events,
    environment: s,
    warm: v.optional(v.object(events)),
  }),
  tiles,
  warmResources: v.optional(v.object({ tiles, cached: maybe })),
  discarded: v.optional(v.array(v.array(s))),
});
const schema = v.object({
  mode: v.optional(s),
  source: v.optional(s),
  host: v.optional(
    v.object({ platform: s, release: v.optional(s), cpu: v.optional(s) }),
  ),
  network: v.object({ delayMs: n, mbps: n }),
  rows: v.array(
    v.object({
      name: s,
      round: n,
      harness: v.object({
        id: s,
        surface: s,
        platform: v.optional(s),
        version: s,
        engine: s,
        engineVersion: s,
      }),
    }),
  ),
  memory: v.optional(
    v.array(
      v.object({
        name: s,
        id: s,
        method: s,
        baseline: maybe,
        loaded: maybe,
        peak: maybe,
        retained: maybe,
        samples: maybe,
        error: v.optional(s),
      }),
    ),
  ),
});
export function parseReport(content: string): Report {
  const input: unknown = JSON.parse(content);
  if (!v.is(schema, input) || input.rows.length === 0)
    throw Error("No benchmark rows");
  for (const row of input.rows) {
    if ("summary" in row && ("invalid" in row || "skipped" in row))
      throw Error("Ambiguous trial");
    if ("invalid" in row) {
      if (typeof row.invalid !== "string") throw Error("Bad trial");
    } else if ("skipped" in row) {
      if (!v.is(v.array(s), row.skipped)) throw Error("Bad capability list");
    } else if (!v.is(valid, row)) throw Error("Invalid measurements");
  }
  return input as Report;
}
