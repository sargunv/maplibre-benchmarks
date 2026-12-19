import type { metrics } from "./measure.ts";
import type { Harness } from "./protocol.ts";

type Identity = { name: string; round: number; harness: Harness };
type Result = Identity &
  (
    | { invalid: string }
    | {
        summary: ReturnType<typeof metrics>;
        discarded: string[][];
        tiles: {
          count: number;
          cancelled: number;
          pending: number;
          serveP95Ms: number | null;
        };
        trace: { environment: string };
      }
  );
const ms = (value: number | null | undefined) =>
  value == null ? "—" : value.toFixed(1);

export function markdown(
  rows: Result[],
  network: { delayMs: number; mbps: number },
) {
  const lines = [
    "# MapLibre benchmark",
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
    "| Scenario | Round | SDK | Engine | Surface | First frame | SDK ready | Tiles served / cancelled / pending | Tile serve p95 |",
    "|---|---:|---|---|---|---:|---:|---:|---:|",
  ];
  const startup = [
    "",
    "## Map startup",
    "",
    "Init runs from map creation to style assignment. Style, first frame, full frame and SDK ready are separate timestamps from style assignment. Total to full includes init. A dash means the event was unavailable before the actions. The second map only measures startup.",
    "",
    "| Scenario | Round | Harness | Map | Init | Style | First frame | Full frame | SDK ready | Total to full |",
    "|---|---:|---|---|---:|---:|---:|---:|---:|---:|",
  ];
  const actions = [
    "",
    "## Actions",
    "",
    "| Scenario | Round | Harness | Action | Sent / planned | Next frame | p95 gap | Worst gap | Gaps >50 ms | 60 Hz slots with a frame |",
    "|---|---:|---|---|---:|---:|---:|---:|---:|---:|",
  ];
  const invalid: string[] = [];
  const retries: string[] = [];
  const environments = new Set<string>();
  for (const r of rows) {
    const h = r.harness;
    const id = `| ${r.name} | ${r.round} | ${h.id}`;
    if ("invalid" in r) {
      invalid.push(`- ${r.name} · ${h.id} · round ${r.round} — ${r.invalid}`);
      continue;
    }
    environments.add(`- ${h.id} — ${r.trace.environment}`);
    if (r.discarded.length)
      retries.push(
        `- ${r.name} · ${h.id} · round ${r.round} — discarded ${r.discarded.length} incomplete attempt(s) and captured ${r.discarded.flat().length} extra resources before replay.`,
      );
    lines.push(
      `${id} ${h.version} | ${h.engine} ${h.engineVersion.slice(0, 16)} | ${h.surface} | ${ms(r.summary.firstFrameMs)} | ${ms(r.summary.readyMs)} | ${r.tiles.count} / ${r.tiles.cancelled} / ${r.tiles.pending} | ${ms(r.tiles.serveP95Ms)} |`,
    );
    for (const [label, s] of [
      ["First", r.summary],
      ["Second", r.summary.warm],
    ] as const) {
      if (s)
        startup.push(
          `${id} | ${label} | ${ms(s.initMs)} | ${ms(s.styleMs)} | ${ms(s.firstFrameMs)} | ${ms(s.fullFrameMs)} | ${ms(s.readyMs)} | ${ms(s.createToFullMs)} |`,
        );
    }
    for (const [i, a] of r.summary.actions.entries()) {
      const c = a.cadence;
      actions.push(
        `${id} | ${i + 1}. ${a.op} | ${a.updates} / ${a.planned} | ${ms(a.nextFrameMs)} | ${ms(c?.p95GapMs)} | ${ms(c?.longestGapMs)} | ${c?.over50ms ?? "—"} | ${c ? c.occupiedSlots + " / " + c.slots : "—"} |`,
      );
    }
  }
  return [
    ...lines,
    ...startup,
    ...actions,
    ...(retries.length ? ["", "## Capture retries", "", ...retries] : []),
    "",
    "## Environments",
    "",
    ...environments,
    ...(invalid.length ? ["", "## Invalid trials", "", ...invalid] : []),
    "",
  ].join("\n");
}
