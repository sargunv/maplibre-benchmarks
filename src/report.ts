import type { metrics, snapshot } from "./measure.ts";
import type { Harness } from "./protocol.ts";

type Identity = { name: string; round: number; harness: Harness };
export type Report = {
  mode?: string;
  network: { delayMs: number; mbps: number };
  rows: Result[];
  host?: { platform: string; arch?: string; release?: string; cpu?: string };
  source?: string;
  memory?: Memory[];
};
export type Memory = {
  name: string;
  id: string;
  method: string;
  baseline?: number;
  loaded?: number;
  peak?: number;
  retained?: number;
  samples?: number;
  error?: string;
};
export type Result = Identity &
  (
    | { invalid: string }
    | { skipped: string[] }
    | {
        summary: ReturnType<typeof metrics>;
        discarded: string[][];
        tiles: {
          count: number;
          cancelled: number;
          pending: number;
          serveP95Ms: number | null;
        };
        warmResources?: ReturnType<typeof snapshot>;
        trace: import("./protocol.ts").Trace;
        requests?: import("./measure.ts").RequestTiming[];
        resources?: number;
        viewport?: number[];
      }
  );
const ms = (value: number | null | undefined) =>
  value == null ? "—" : value.toFixed(1);

export function markdown(
  rows: Result[],
  network: { delayMs: number; mbps: number },
  mode = "cold",
  memory: Memory[] = [],
) {
  const lines = [
    "# MapLibre benchmark",
    "",
    "Mode · " + mode,
    "",
    `360 × 540 logical pixels · ${network.delayMs} ms added delay · ${network.mbps ? network.mbps + " Mbps shared" : "uncapped"}`,
    "",
    "Times are in milliseconds. Compare matching devices and surfaces. Frame callbacks are a proxy for what appeared on screen. The JSON report includes raw timestamps and resource timings.",
    "",
    ...(rows.some(
      (r) => "trace" in r && r.trace.environment.includes("Flutter debug"),
    )
      ? [
          "**Flutter debug builds are for functional checks only.** Compare release builds for performance.",
          "",
        ]
      : []),
    "| Scenario | Round | SDK | Engine | Surface | Pass | Simulated hits | Tiles served / cancelled / pending | Tile serve p95 |",
    "|---|---:|---|---|---|---:|---:|---:|---:|",
  ];
  const startup = [
    "",
    "## Map startup",
    "",
    "Init runs from map creation to style assignment. Style, first frame, full frame and SDK ready are separate timestamps from style assignment. Total to full includes init. A dash means the event was unavailable before the actions. A second map repeats the workload. In multi-map scenes, startup and action frame times use the first view. Ready waits for the initial set.",
    "",
    "| Scenario | Round | Harness | Map | Init | Style | First frame | Full frame | SDK ready | Total to full |",
    "|---|---:|---|---|---:|---:|---:|---:|---:|---:|",
  ];
  const actions = [
    "",
    "## Actions",
    "",
    "| Scenario | Round | Harness | Pass | Action | Sent / planned | Next frame | Switch to full | p95 gap | Worst gap | Gaps >50 ms | 60 Hz slots with a frame |",
    "|---|---:|---|---|---|---:|---:|---:|---:|---:|---:|---:|",
  ];
  const views: string[] = [];
  const invalid: string[] = [],
    skipped: string[] = [];
  const retries: string[] = [];
  const environments = new Set<string>();
  for (const r of rows) {
    const h = r.harness;
    const id = `| ${r.name} | ${r.round} | ${h.id}`;
    if ("skipped" in r) {
      skipped.push(
        "- " + r.name + " · " + h.id + " requires " + r.skipped.join(", "),
      );
      continue;
    }
    if ("invalid" in r) {
      invalid.push(`- ${r.name} · ${h.id} · round ${r.round} — ${r.invalid}`);
      continue;
    }
    environments.add(`- ${h.id} — ${r.trace.environment}`);
    if (r.discarded.length)
      retries.push(
        `- ${r.name} · ${h.id} · round ${r.round} — discarded ${r.discarded.length} incomplete attempt(s) and captured ${r.discarded.flat().length} extra resources before replay.`,
      );
    for (const [label, s, resources] of [
      ["Cold", r.summary, r],
      [mode === "cached" ? "Cached" : "Warm", r.summary.warm, r.warmResources],
    ] as const) {
      if (!s) continue;
      const t = resources?.tiles;
      if (t)
        lines.push(
          `${id} ${h.version} | ${h.engine} ${h.engineVersion.slice(0, 16)} | ${h.surface} | ${label} | ${label === "Cached" ? r.warmResources?.cached : "—"} | ${t.count} / ${t.cancelled} / ${t.pending} | ${ms(t.serveP95Ms)} |`,
        );
      const pass = `${id} | ${label}`;
      startup.push(
        `${pass} | ${ms(s.initMs)} | ${ms(s.styleMs)} | ${ms(s.firstFrameMs)} | ${ms(s.fullFrameMs)} | ${ms(s.readyMs)} | ${ms(s.createToFullMs)} |`,
      );
      for (const [j, v] of s.views?.entries() ?? []) {
        const surveys =
          s.actions?.flatMap((a) => (a.perView?.[j] ? [a.perView[j]] : [])) ??
          [];
        views.push(
          `${pass} | ${v.label} | ${ms(v.mountedMs)} | ${ms(v.lifetimeMs)} | ${ms(v.firstMs)} | ${ms(v.fullMs)} | ${v.frames} | ${surveys.map((g) => ms(g.p95GapMs) + " / " + ms(g.longestGapMs)).join(", ") || "—"} |`,
        );
      }
      for (const [i, a] of s.actions?.entries() ?? []) {
        const c = a.cadence;
        actions.push(
          `${pass} | ${i + 1}. ${a.op} | ${a.updates} / ${a.planned} | ${ms(a.nextFrameMs)} | ${ms(a.switchMs)} | ${ms(c?.p95GapMs)} | ${ms(c?.longestGapMs)} | ${c?.over50ms ?? "—"} | ${c ? c.occupiedSlots + " / " + c.slots : "—"} |`,
        );
      }
    }
  }
  return [
    ...lines,
    ...startup,
    ...actions,
    ...(memory.length
      ? [
          "",
          "## Memory · separate first-map replay",
          "",
          "MiB at baseline, after loading, sampled peak and one second after teardown.",
          "",
          "| Scenario | Harness | Method | Baseline | Loaded | Peak | After teardown |",
          "|---|---|---|---:|---:|---:|---:|",
          ...memory.map((r) =>
            r.error
              ? "| " +
                r.name +
                " | " +
                r.id +
                " | " +
                r.error +
                " | — | — | — | — |"
              : "| " +
                [
                  r.name,
                  r.id,
                  r.method,
                  ...[r.baseline, r.loaded, r.peak, r.retained].map((v) =>
                    ms(v! / 1048576),
                  ),
                ].join(" | ") +
                " |",
          ),
        ]
      : []),
    ...(views.length
      ? [
          "",
          "## Map lifetimes",
          "",
          "First and full are relative to mount. A missing full frame means the view was removed before it completed.",
          "",
          "| Scenario | Round | Harness | Pass | View | Mounted | Lifetime | First | Full | Frames | Survey p95 / worst gap |",
          "|---|---:|---|---|---|---:|---:|---:|---:|---:|---|",
          ...views,
        ]
      : []),
    ...(retries.length ? ["", "## Capture retries", "", ...retries] : []),
    "",
    "## Environments",
    "",
    ...environments,
    ...(skipped.length
      ? ["", "## Unsupported combinations", "", ...skipped]
      : []),
    ...(invalid.length ? ["", "## Invalid trials", "", ...invalid] : []),
    "",
  ].join("\n");
}
