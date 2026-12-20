import { useRef, useState } from "react";
import { createRoot } from "react-dom/client";

import { capabilities, type Harness } from "../protocol.ts";
import type { Report } from "../report.ts";
import { profiles } from "../resources.ts";
import { run, type Entry, type Status } from "./runner.ts";
import { Brand, Viewer, parseReport, short } from "./viewer.tsx";

type Catalog = { scenes: Entry[]; harnesses: Harness[] };
const order = [
  "navigation",
  "globe",
  "terrain",
  "weather",
  "skyline",
  "architecture",
  "outdoor",
  "dashboard",
  "feed",
  "themes",
  "property",
  "transit",
  "choropleth",
];
const names: Record<string, string> = {
  navigation: "Navigation",
  globe: "Globe",
  terrain: "3D terrain",
  weather: "Weather radar",
  skyline: "City skyline",
  architecture: "Ambient lighting",
  outdoor: "Trail guide",
  dashboard: "Dashboard",
  feed: "Scrolling feed",
  themes: "Style switching",
  property: "Apartment search",
  transit: "Live transit",
  choropleth: "Population growth",
};
const compare = [
  "gl-js",
  "compose-web-wasm",
  "compose-web-js",
  "flutter-web",
  "flutter-web-wasm",
  "flutter-gl-web",
  "flutter-gl-web-wasm",
];
function toggle(values: string[], id: string) {
  return values.includes(id) ? values.filter((k) => k !== id) : [...values, id];
}
function duration(scene: Entry) {
  return scene.input.actions.reduce((n, a) => n + a.duration, 0) / 1000;
}
function App({ scenes, harnesses }: Catalog) {
  const [selected, pick] = useState(["navigation"]);
  const [ids, check] = useState(["gl-js", "compose-web-wasm"]);
  const [profile, setProfile] = useState("local");
  const [mode, setMode] = useState("cold");
  const [rounds, setRounds] = useState(1);
  const [status, setStatus] = useState<Status>();
  const [error, setError] = useState("");
  const [report, setReport] = useState<Report>();
  const controller = useRef<AbortController | null>(null);
  const file = useRef<HTMLInputElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const chosen = scenes.filter((s) => selected.includes(s.name));
  const targets = harnesses.filter((h) => ids.includes(h.id));
  const count = (h: Harness) =>
    chosen.filter((s) =>
      capabilities(s.input).every((c) => h.capabilities.includes(c)),
    ).length;
  const total = targets.reduce((n, h) => n + count(h), 0);
  async function start() {
    if (controller.current || !stage.current || !total) return;
    const stop = new AbortController();
    controller.current = stop;
    setError("");
    setStatus({ scene: chosen[0]!, round: 0, phase: "Connecting" });
    window.scrollTo(0, 0);
    try {
      const output = await run(
        { scenes: chosen, harnesses: targets, rounds, mode, profile },
        stage.current,
        setStatus,
        stop.signal,
      );
      if (!stop.signal.aborted) setReport(output);
    } catch (e) {
      if (!stop.signal.aborted) setError(String(e));
    } finally {
      controller.current = null;
      setStatus(undefined);
      window.scrollTo(0, 0);
    }
  }
  if (report)
    return <Viewer report={report} close={() => setReport(undefined)} />;
  const credits = (
    <footer>
      Maps ©{" "}
      <a href="https://www.openstreetmap.org/copyright">
        OpenStreetMap contributors
      </a>{" "}
      · OpenFreeMap · OpenMapTiles · © swisstopo · Mapzen · IEM · OSRM ·
      MapLibre ·{" "}
      <a href="https://github.com/sargunv/maplibre-benchmarks/blob/main/docs/scenarios.md">
        All sources
      </a>
    </footer>
  );
  return (
    <>
      <Brand>
        {!status && (
          <button className="quiet" onClick={() => file.current?.click()}>
            Open report
          </button>
        )}
      </Brand>
      <input
        ref={file}
        hidden
        type="file"
        accept=".json,application/json"
        onChange={async (e) => {
          const f = e.currentTarget.files?.[0];
          e.currentTarget.value = "";
          if (!f) return;
          try {
            setReport(parseReport(await f.text()));
            setError("");
          } catch {
            setError("Choose a MapLibre Benchmarks report.json file.");
          }
        }}
      />
      <main hidden={!!status}>
        <div className="intro">
          <div>
            <small>Browser suite</small>
            <h1>Run benchmarks</h1>
            <p>Compare map SDKs on this device using the same captured data.</p>
          </div>
        </div>
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
        <div className="columns">
          <section>
            <div className="line">
              <h2>
                Scenarios <em>{selected.length}</em>
              </h2>
              <button
                className="link"
                onClick={() =>
                  pick(
                    selected.length === scenes.filter((s) => !s.reason).length
                      ? []
                      : scenes.filter((s) => !s.reason).map((s) => s.name),
                  )
                }
              >
                {selected.length === scenes.filter((s) => !s.reason).length
                  ? "Clear"
                  : "Select all"}
              </button>
            </div>
            <div className="scenes">
              {scenes
                .filter((s) => !s.reason)
                .map((s) => (
                  <button
                    key={s.name}
                    className="scene"
                    aria-pressed={selected.includes(s.name)}
                    onClick={() => pick(toggle(selected, s.name))}
                  >
                    <div className="thumb">
                      {s.picture && <img src={s.picture} alt="" />}
                      <i>{selected.includes(s.name) ? "✓" : ""}</i>
                    </div>
                    <strong>{names[s.name]}</strong>
                    <span>
                      {s.input.title?.split(" · ")[0]} · {duration(s)} s
                    </span>
                  </button>
                ))}
            </div>
            <details>
              <summary>CLI-only scenarios</summary>
              {scenes
                .filter((s) => s.reason)
                .map((s) => (
                  <p key={s.name}>
                    {names[s.name]} · {s.reason} restricts browser requests.
                  </p>
                ))}
            </details>
          </section>
          <aside className="setup">
            <div className="line">
              <h2>
                Web harnesses <em>{ids.length}</em>
              </h2>
              <button
                className="link"
                onClick={() =>
                  check(ids.length === harnesses.length ? [] : compare)
                }
              >
                {ids.length === harnesses.length ? "Clear" : "All"}
              </button>
            </div>
            {harnesses.map((h) => (
              <label key={h.id} className="option">
                <input
                  type="checkbox"
                  checked={ids.includes(h.id)}
                  onChange={() => check(toggle(ids, h.id))}
                />
                <span>{short(h.id)}</span>
                <span className="meta">
                  {selected.length && count(h) < selected.length
                    ? count(h) + "/" + selected.length + " scenes"
                    : h.version}
                </span>
              </label>
            ))}
            <hr />
            <label className="field">
              Lifecycle
              <select value={mode} onChange={(e) => setMode(e.target.value)}>
                <option value="cold">First map</option>
                <option value="warm">First + warm</option>
                <option value="cached">First + cached</option>
              </select>
            </label>
            <label className="field">
              Network
              <select
                value={profile}
                onChange={(e) => setProfile(e.target.value)}
              >
                {[...profiles.keys()].map((k) => (
                  <option value={k} key={k}>
                    {k === "wifi" ? "Wi-Fi" : k[0]!.toUpperCase() + k.slice(1)}
                  </option>
                ))}
              </select>
            </label>
            <label className="field">
              Rounds
              <select
                value={rounds}
                onChange={(e) => setRounds(Number(e.target.value))}
              >
                {[1, 2, 3, 5, 10].map((i) => (
                  <option key={i}>{i}</option>
                ))}
              </select>
            </label>
            <p className="meta">
              {profile === "local"
                ? "No artificial delay"
                : profiles.get(profile)!.join(" ms · ") + " Mbps shared"}
              {mode === "cached" ? " · Simulated cache hits" : ""}
            </p>
            <button className="primary" disabled={!total} onClick={start}>
              Run {total * rounds} {total * rounds === 1 ? "trial" : "trials"}{" "}
              <span>→</span>
            </button>
            <p className="meta">
              {ids.length * chosen.length - total > 0
                ? ids.length * chosen.length -
                  total +
                  " unsupported combinations will be skipped. "
                : ""}
              Capture runs first. Results stay on this device.
            </p>
          </aside>
        </div>
        {credits}
      </main>
      <main className="live" hidden={!status}>
        <div className="stage" ref={stage} />
        {status && (
          <section>
            <small>
              {chosen.length > 1 &&
                "Scenario " +
                  (chosen.indexOf(status.scene) + 1) +
                  " of " +
                  chosen.length +
                  " · "}
              {status.round
                ? "Round " + status.round + " of " + rounds
                : "Resource capture"}
              {status.attempt ? " · Retry " + status.attempt : ""}
            </small>
            <h1>{names[status.scene.name]}</h1>
            <p>{status.scene.input.title}</p>
            <h2>
              {status.harness ? short(status.harness.id) : "Preparing run"}
            </h2>
            <p role="status">
              {status.phase}
              {status.pass ? " · " + status.pass + " map" : ""}
            </p>
            <ol>
              {status.scene.input.actions.map((a, i) => (
                <li className={i === status.action ? "current" : ""} key={i}>
                  <span>{a.op}</span>
                  <span>{a.duration / 1000} s</span>
                </li>
              ))}
            </ol>
            <p className="meta">
              Keep this tab visible. A fresh frame runs each harness in
              sequence.
            </p>
            <button
              className="quiet"
              onClick={() => controller.current?.abort()}
            >
              Stop run
            </button>
          </section>
        )}
        {credits}
      </main>
    </>
  );
}
const root = createRoot(document.getElementById("root")!);
async function main() {
  const catalog: Catalog = await (await fetch("catalog.json")).json();
  catalog.scenes.sort((a, b) => order.indexOf(a.name) - order.indexOf(b.name));
  catalog.harnesses.sort(
    (a, b) => compare.indexOf(a.id) - compare.indexOf(b.id),
  );
  root.render(<App {...catalog} />);
}
void main().catch((e: unknown) => root.render(<p role="alert">{String(e)}</p>));
