import { useState, type ReactNode } from "react";
import { createRoot } from "react-dom/client";

import type { Report, Result, Memory } from "../report.ts";
import { download, standalone } from "./export.ts";
import { parseReport } from "./read.ts";
export { parseReport };
export function Brand({ children }: { children?: ReactNode }) {
  return (
    <header>
      <div>
        <strong>
          <svg width="31" height="31" viewBox="0 0 32 32" aria-hidden="true">
            <path
              fill="currentColor"
              d="M1 7l10-5 10 5 10-5v23l-10 5-10-5-10 5z"
            />
            <path
              stroke="#71e6ba"
              strokeWidth="3"
              fill="none"
              d="M1 21l10-8 10 5 10-9"
            />
          </svg>
          MapLibre <span>Benchmarks</span>
        </strong>
        <nav>{children}</nav>
      </div>
    </header>
  );
}
export function short(id: string) {
  return (
    new Map([
      ["gl-js", "GL JS"],
      ["android", "Native Android"],
      ["ios", "Native iOS"],
      ["compose-desktop", "Compose · JVM"],
      ["compose-macos", "Compose · Kotlin/Native"],
      ["ffi-node", "FFI · Node.js"],
      ["ffi-python", "FFI · Python"],
      ["ffi-kotlin", "FFI · Kotlin"],
      ["mln-c", "mln-rs · C"],
      ["mln-rust", "mln-rs · Rust"],
      ["compose-web-wasm", "Compose · Wasm"],
      ["compose-web-js", "Compose · JS"],
      ["flutter-web", "Flutter maplibre · JS"],
      ["flutter-web-wasm", "Flutter maplibre · Wasm"],
      ["flutter-gl-web", "Flutter GL · JS"],
      ["flutter-gl-web-wasm", "Flutter GL · Wasm"],
    ]).get(id) ??
    (id.startsWith("compose-")
      ? "Compose"
      : id.startsWith("react-native-")
        ? "React Native"
        : id.startsWith("flutter-gl-")
          ? "Flutter GL"
          : id.startsWith("flutter-")
            ? "Flutter maplibre"
            : id)
  );
}
type Success = Extract<Result, { summary: unknown }>;
type Num = number | null | undefined;
const fmt = (x: Num, d = 1) => (x == null ? "—" : x.toFixed(d));
const mib = (x: Num) => fmt(x == null ? null : x / 1048576);
const diff = (x: Num, y: Num) =>
  x == null || y == null ? "—" : (x >= y ? "+" : "") + mib(x - y);
const pct = (x: Num, max: number) => (100 * (x ?? 0)) / max + "%";
function median(xs: Num[]) {
  const a = xs.filter((x) => x != null).sort((x, y) => x - y);
  return a.length
    ? (a[Math.floor(a.length / 2)]! + a[Math.floor((a.length - 1) / 2)]!) / 2
    : null;
}
function delta(x: Num, b: Num) {
  if (x == null || !b) return "—";
  const n = (x / b - 1) * 100;
  return (n > 0 ? "+" : "") + fmt(n, 0) + "%";
}
function Archive({ report }: { report: Report }) {
  const [error, setError] = useState(false);
  async function save() {
    try {
      const read = async (path: string) => {
        const r = await fetch(path);
        if (!r.ok) throw Error(path);
        return r.text();
      };
      const [js, css] = await Promise.all([
        read("viewer.js"),
        read("styles.css"),
      ]);
      download("report.html", standalone(report, js, css));
    } catch {
      setError(true);
    }
  }
  return (
    <button onClick={save} className="quiet">
      {error ? "Retry HTML" : "Save HTML"}
    </button>
  );
}
function Table({ cols, children }: { cols: string[]; children: ReactNode }) {
  return (
    <div className="scroll">
      <table>
        <thead>
          <tr>
            {cols.map((c) => (
              <th key={c}>{c}</th>
            ))}
          </tr>
        </thead>
        <tbody>{children}</tbody>
      </table>
    </div>
  );
}
function MemoryProfiles({ items }: { items: Memory[] }) {
  if (!items.length) return null;
  const max = Math.max(
    1,
    ...items.flatMap((r) => [r.peak ?? 0, r.retained ?? 0]),
  );
  return (
    <section className="panel">
      <h2>
        Memory footprint <em>MiB</em>
      </h2>
      <p>
        Separate first-map replay. After teardown is sampled one second after
        disposal. Compare only matching methods.
      </p>
      <Table
        cols={[
          "Harness",
          "Method",
          "Baseline",
          "Loaded",
          "Peak",
          "Peak Δ",
          "After",
          "After Δ",
          "Samples",
        ]}
      >
        {items.map((r) => (
          <tr key={r.id}>
            <td>{short(r.id)}</td>
            <td>{r.method}</td>
            {r.error ? (
              <td colSpan={7}>{r.error}</td>
            ) : (
              <>
                <td>{mib(r.baseline)}</td>
                <td>{mib(r.loaded)}</td>
                <td>
                  <div
                    className="mini"
                    style={{ backgroundSize: pct(r.peak, max) + " 100%" }}
                  >
                    {mib(r.peak)}
                  </div>
                </td>
                <td>{diff(r.peak, r.baseline)}</td>
                <td>{mib(r.retained)}</td>
                <td>{diff(r.retained, r.baseline)}</td>
                <td>{r.samples}</td>
              </>
            )}
          </tr>
        ))}
      </Table>
    </section>
  );
}
function detail(row: Success, warm: boolean) {
  const s = warm ? row.summary.warm! : row.summary;
  const trace = warm ? row.trace.warm! : row.trace;
  return {
    id: row.harness.id,
    s,
    trace,
    tiles: warm ? row.warmResources?.tiles : row.tiles,
    round: row.round,
    cache: warm ? row.warmResources?.cached : undefined,
  };
}
type Detail = ReturnType<typeof detail>;
function gaps({ s, trace }: Detail, index: number) {
  const a = s.actions?.[index];
  if (!a || !a.cadence || !trace) return [];
  const from =
    trace.start +
    s.actions!.slice(0, index).reduce((n, x) => n + x.duration, 0);
  const f = [
    from,
    ...trace.frames.filter((t) => t >= from && t < from + a.duration),
    from + a.duration,
  ];
  const buckets = Array<number>(Math.ceil(a.duration / 100)).fill(0);
  for (let i = 1; i < f.length; i++) {
    const j = Math.floor((f[i - 1]! - from) / 100);
    buckets[j] = Math.max(buckets[j] ?? 0, f[i]! - f[i - 1]!);
  }
  return buckets;
}
function Rounds({ rows }: { rows: Detail[] }) {
  const max = Math.max(1, ...rows.map((r) => r.s.createToFullMs ?? 0));
  const ids = [...new Set(rows.map((r) => r.id))];
  return (
    <section className="panel">
      <h2>Variation across rounds</h2>
      <p>
        Each dot represents one round. Bars show the median time to a complete
        map.
      </p>
      {ids.map((id) => {
        const runs = rows.filter((r) => r.id === id),
          values = runs.map((r) => r.s.createToFullMs),
          mid = median(values);
        return (
          <div className="spread" key={id}>
            <strong>{short(id)}</strong>
            <div className="track">
              <i className="create" style={{ width: pct(mid, max) }} />
              {runs.map(
                (r) =>
                  r.s.createToFullMs != null && (
                    <b
                      key={r.round}
                      style={{ left: pct(r.s.createToFullMs, max) }}
                      title={
                        "Round " +
                        r.round +
                        " · " +
                        fmt(r.s.createToFullMs) +
                        " ms"
                      }
                    />
                  ),
              )}
            </div>
            <strong>{fmt(mid)} ms</strong>
          </div>
        );
      })}
      <details>
        <summary>Individual rounds</summary>
        <Table
          cols={[
            "Harness",
            "Round",
            "Full (ms)",
            "Worst gap (ms)",
            "Gaps >50 ms",
          ]}
        >
          {rows.map((r) => {
            const c =
              r.s.actions?.flatMap((a) => (a.cadence ? [a.cadence] : [])) ?? [];
            return (
              <tr key={r.id + r.round}>
                <td>{short(r.id)}</td>
                <td>{r.round}</td>
                <td>{fmt(r.s.createToFullMs)}</td>
                <td>
                  {c.length
                    ? fmt(Math.max(...c.map((x) => x.longestGapMs)))
                    : "—"}
                </td>
                <td>
                  {c.length ? c.reduce((n, x) => n + x.over50ms, 0) : "—"}
                </td>
              </tr>
            );
          })}
        </Table>
      </details>
    </section>
  );
}
function Motion({ rows, reference }: { rows: Detail[]; reference: string }) {
  const [index, set] = useState(0);
  const steps = rows[0]!.s.actions ?? [];
  const a = steps[index] ?? steps[0];
  if (!a) return null;
  const ticks = rows.map((r) => gaps(r, index));
  const max = Math.max(60, ...ticks.flat());
  const ref = rows.find((r) => r.id === reference)?.s.actions?.[index];
  return (
    <section className="panel">
      <h2>Motion and response</h2>
      <nav className="tabs">
        {steps.map((s, i) => (
          <button key={i} aria-pressed={i === index} onClick={() => set(i)}>
            {i + 1}. {s.op} · {s.duration / 1000}s
          </button>
        ))}
      </nav>
      {a.cadence && (
        <>
          <div className="legend">
            <span>Peak frame gap per 100 ms</span>
            <span className="hot">Over 50 ms</span>
          </div>
          <div className="chart">
            <div className="series motion top">
              <span>Harness</span>
              <div className="axis">
                <span>0 s</span>
                <span>{a.duration / 2000} s</span>
                <span>{a.duration / 1000} s</span>
              </div>
              <span>p95</span>
              <span>Worst</span>
              <span>&gt;50 ms</span>
              <span>p95 Δ</span>
            </div>
            {rows.map(({ id, s }, i) => {
              const c = s.actions?.[index]?.cadence,
                t = ticks[i]!;
              return (
                <div className="series motion" key={id}>
                  <strong>{short(id)}</strong>
                  <svg
                    viewBox={"0 0 " + Math.max(1, t.length) + " 100"}
                    preserveAspectRatio="none"
                    role="img"
                    aria-label={id + " frame gap timeline"}
                  >
                    <path
                      d={"M0 " + (100 - 5000 / max) + " h" + t.length}
                      stroke="var(--muted)"
                      opacity=".55"
                      vectorEffect="non-scaling-stroke"
                      strokeDasharray="3 3"
                    />
                    {t.map((n, j) => (
                      <rect
                        key={j}
                        x={j}
                        width={0.86}
                        y={100 - (100 * n) / max}
                        height={(100 * n) / max}
                        fill={n > 50 ? "var(--red)" : "var(--teal)"}
                      >
                        <title>
                          {fmt(j / 10)} s · {fmt(n)} ms
                        </title>
                      </rect>
                    ))}
                  </svg>
                  <span>{fmt(c?.p95GapMs)}</span>
                  <span>{fmt(c?.longestGapMs)}</span>
                  <strong className={c?.over50ms ? "bad" : ""}>
                    {c?.over50ms}
                  </strong>
                  <span>
                    {id === reference
                      ? "Ref"
                      : delta(c?.p95GapMs, ref?.cadence?.p95GapMs)}
                  </span>
                </div>
              );
            })}
          </div>
        </>
      )}
      <Table
        cols={[
          "Harness",
          "Updates sent",
          "Next frame",
          "Dispatch p95",
          ...(a.op === "switch" ? ["Switch to full"] : []),
          ...(a.cadence ? ["60 Hz slots filled"] : []),
        ]}
      >
        {rows.map(({ id, s }) => {
          const x = s.actions?.[index];
          if (!x) return null;
          return (
            <tr key={id}>
              <td>{short(id)}</td>
              <td>
                {x.updates} / {x.planned}
              </td>
              <td>{fmt(x.nextFrameMs)}</td>
              <td>{fmt(x.dispatchLagP95Ms)}</td>
              {a.op === "switch" && <td>{fmt(x.switchMs)}</td>}
              {a.cadence && (
                <td>
                  {x.cadence?.occupiedSlots} / {x.cadence?.slots}
                </td>
              )}
            </tr>
          );
        })}
      </Table>
      <p>
        Frame callbacks approximate visible updates. Dispatch p95 measures how
        late delivered commands were. Gaps include action boundaries.
      </p>
    </section>
  );
}
function Maps({ rows }: { rows: Detail[] }) {
  if (!rows.some((r) => r.s.views)) return null;
  const max = Math.max(1, ...rows.map((r) => r.trace.end));
  return (
    <section className="panel">
      <h2>Map lifetimes</h2>
      <p>
        Time from mount to first and full frame. The shaded interval shows each
        map’s lifetime. A dash indicates no completion before removal.
      </p>
      <Table
        cols={[
          "Harness / map",
          "Lifetime",
          "First",
          "Full",
          "Worst survey gap",
        ]}
      >
        {rows.flatMap(
          ({ id, s }) =>
            s.views?.map((v, i) => (
              <tr key={id + i}>
                <td>
                  {short(id)} · {v.label}
                </td>
                <td style={{ width: "28%" }}>
                  <div className="track">
                    <i
                      className="create"
                      style={{
                        marginLeft: pct(v.mountedMs, max),
                        width: pct(v.lifetimeMs, max),
                      }}
                    />
                  </div>
                </td>
                <td>{fmt(v.firstMs)}</td>
                <td>{fmt(v.fullMs)}</td>
                <td>
                  {fmt(
                    s.actions?.find((a) => a.perView)?.perView?.[i]
                      ?.longestGapMs,
                  )}
                </td>
              </tr>
            )) ?? [],
        )}
      </Table>
    </section>
  );
}
function Compare({ items, mode }: { items: Success[]; mode: string }) {
  const rounds = [...new Set(items.map((r) => r.round))];
  const [round, setRound] = useState(rounds[0]!);
  const [warm, setWarm] = useState(false);
  const [baseline, choose] = useState(items[0]!.harness.id);
  const all = items
    .filter((r) => !warm || (r.summary.warm && r.trace.warm))
    .map((r) => detail(r, warm));
  const rows = all.filter((r) => r.round === round);
  const ref = rows.find((r) => r.id === baseline) ?? rows[0];
  const max = Math.max(1, ...rows.map((r) => r.s.createToFullMs ?? 0));
  return (
    <>
      <div className="controls">
        {items.some((r) => r.summary.warm) && (
          <nav className="tabs">
            <button aria-pressed={!warm} onClick={() => setWarm(false)}>
              First map
            </button>
            <button aria-pressed={warm} onClick={() => setWarm(true)}>
              {mode === "cached" ? "Cached" : "Warm"}
            </button>
          </nav>
        )}
        {rounds.length > 1 && (
          <label>
            Round{" "}
            <select
              value={round}
              onChange={(e) => setRound(Number(e.target.value))}
            >
              {rounds.map((n) => (
                <option key={n}>{n}</option>
              ))}
            </select>
          </label>
        )}
        {ref && (
          <label>
            Reference{" "}
            <select value={ref.id} onChange={(e) => choose(e.target.value)}>
              {rows.map((r) => (
                <option value={r.id} key={r.id}>
                  {short(r.id)}
                </option>
              ))}
            </select>
          </label>
        )}
      </div>
      {rounds.length > 1 && <Rounds rows={all} />}
      {ref ? (
        <>
          <section className="panel">
            <h2>
              Time to a complete map <em>ms</em>
            </h2>
            <div className="legend">
              <span>Map creation</span>
              <span className="blue">Style to full frame</span>
              <span className="mark">First frame</span>
            </div>
            <div className="chart">
              <div className="series top">
                <span>Harness</span>
                <span />
                <span>First</span>
                <span>Full</span>
                <span>Ready</span>
                <span>Full Δ</span>
              </div>
              {rows.map(({ id, s }) => {
                const first =
                  s.initMs != null && s.firstFrameMs != null
                    ? s.initMs + s.firstFrameMs
                    : null;
                return (
                  <div className="series" key={id}>
                    <strong>{short(id)}</strong>
                    <div
                      className="track"
                      title={
                        "Creation " +
                        fmt(s.initMs) +
                        " ms · Style to full " +
                        fmt(s.fullFrameMs) +
                        " ms"
                      }
                    >
                      <i
                        className="create"
                        style={{ width: pct(s.initMs, max) }}
                      />
                      <i
                        className="full"
                        style={{ width: pct(s.fullFrameMs, max) }}
                      />
                      {first != null && (
                        <i className="tick" style={{ left: pct(first, max) }} />
                      )}
                    </div>
                    <span>{fmt(first, 0)}</span>
                    <strong>{fmt(s.createToFullMs, 0)}</strong>
                    <span>{fmt(s.createToReadyMs, 0)}</span>
                    <span>
                      {id === ref.id
                        ? "Ref"
                        : delta(s.createToFullMs, ref.s.createToFullMs)}
                    </span>
                  </div>
                );
              })}
            </div>
            <p>
              Times start at map creation, after app launch. Full uses the
              renderer’s completeness signal. Ready uses the SDK’s load event.
              Negative deltas mean less time than the reference.
            </p>
          </section>
          <Maps rows={rows} />
          <Motion key={String(warm) + round} rows={rows} reference={ref.id} />
          <section className="panel">
            <h2>Resource delivery</h2>
            <Table
              cols={[
                "Harness",
                "Tiles served",
                "Cancelled",
                "Pending",
                "Tile p95 (ms)",
                "Cached requests",
              ]}
            >
              {rows.map((r) => (
                <tr key={r.id}>
                  <td>{short(r.id)}</td>
                  <td>{r.tiles?.count}</td>
                  <td>{r.tiles?.cancelled}</td>
                  <td>{r.tiles?.pending}</td>
                  <td>{fmt(r.tiles?.serveP95Ms)}</td>
                  <td>{r.cache ?? "—"}</td>
                </tr>
              ))}
            </Table>
          </section>
        </>
      ) : (
        <p>No completed trials for this selection.</p>
      )}
      <details>
        <summary>Versions, environments and retries</summary>
        {items
          .filter((r) => r.round === round)
          .map((r) => (
            <p key={r.harness.id}>
              <strong>
                {short(r.harness.id)} {r.harness.version}
              </strong>{" "}
              · {r.harness.engine} {r.harness.engineVersion} ·{" "}
              {r.trace.environment} · {r.discarded?.length ?? 0} retries
            </p>
          ))}
      </details>
    </>
  );
}
export function Viewer({
  report,
  close,
}: {
  report: Report;
  close?: () => void;
}) {
  const [name, pick] = useState(report.rows[0]?.name);
  const rows = report.rows.filter((r) => r.name === name);
  const good = rows.filter((r): r is Success => "summary" in r);
  const issues = report.rows.filter((r) => "invalid" in r || "skipped" in r);
  const groups = Map.groupBy(
    good,
    (r) =>
      r.harness.surface +
      " · " +
      (r.harness.platform ?? (r.harness.id === "gl-js" ? "web" : "host")),
  );
  return (
    <>
      <Brand>
        {close && (
          <button className="quiet" onClick={close}>
            New run
          </button>
        )}
        <button
          className="quiet"
          onClick={() =>
            download("report.json", JSON.stringify(report, null, 2))
          }
        >
          Save JSON
        </button>
        {close && <Archive report={report} />}
      </Brand>
      <main className="report">
        <small>Benchmark report</small>
        <div className="line">
          <h1>{name}</h1>
          {new Set(report.rows.map((r) => r.name)).size > 1 && (
            <select
              aria-label="Scenario"
              value={name}
              onChange={(e) => pick(e.target.value)}
            >
              {[...new Set(report.rows.map((r) => r.name))].map((n) => (
                <option key={n}>{n}</option>
              ))}
            </select>
          )}
        </div>
        <p>
          {report.source ?? "CLI"} · {report.host?.platform} ·{" "}
          {report.network.delayMs} ms delay ·{" "}
          {report.network.mbps ? report.network.mbps + " Mbps" : "uncapped"} ·{" "}
          {good.length} completed trials
        </p>
        {issues.length > 0 && (
          <details open={!good.length}>
            <summary>
              {issues.filter((r) => "invalid" in r).length} invalid ·{" "}
              {issues.filter((r) => "skipped" in r).length} unsupported across
              this run
            </summary>
            {issues.map((r, i) => (
              <p key={i}>
                {r.name} / {r.harness.id} ·{" "}
                {"invalid" in r
                  ? r.invalid
                  : "skipped" in r
                    ? "Requires " + r.skipped.join(", ")
                    : ""}
              </p>
            ))}
          </details>
        )}
        {[...groups].map(([label, items]) => (
          <div key={label + name}>
            <h3>{label}</h3>
            <Compare items={items} mode={report.mode ?? "cold"} />
          </div>
        ))}
        <MemoryProfiles
          items={report.memory?.filter((r) => r.name === name) ?? []}
        />
        <footer>
          Each trial uses a fresh map. Browser runs can share a browser process.
          Keep comparisons within a device and surface. All times in
          milliseconds unless labelled.
        </footer>
      </main>
    </>
  );
}
const data = document.getElementById("data");
if (data)
  createRoot(document.getElementById("root")!).render(
    <Viewer report={parseReport(data.textContent!)} />,
  );
