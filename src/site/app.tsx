import { useRef, useState } from "react";
import type { ReactNode } from "react";

import { capabilities } from "../capabilities.ts";
import { profiles } from "../profiles.ts";
import type { Harness } from "../protocol.ts";
import type { Report } from "../report.ts";
import type { Entry, Status } from "./runner.ts";
import { Brand, Viewer, parseReport, short } from "./viewer.tsx";

export type Catalog = { scenes: Entry[]; harnesses: Harness[] };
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
export function sortCatalog(catalog: Catalog) {
  catalog.scenes.sort((a, b) => order.indexOf(a.name) - order.indexOf(b.name));
  catalog.harnesses.sort(
    (a, b) => compare.indexOf(a.id) - compare.indexOf(b.id),
  );
}
export type DesktopControls = {
  target: ReactNode;
  options: ReactNode;
  label: string;
  busy: boolean;
  state: (h: Harness) => string;
  setup: (targets: Harness[]) => ReactNode;
  ready: (targets: Harness[]) => boolean;
};
export function App({
  scenes,
  harnesses,
  run,
  desktop,
}: Catalog & {
  run: typeof import("./runner.ts").run;
  desktop?: DesktopControls;
}) {
  const [selected, pick] = useState(["navigation"]);
  const [ids, check] = useState(
    desktop
      ? harnesses.slice(0, 2).map((h) => h.id)
      : ["gl-js", "compose-web-wasm"],
  );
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
            <small>{desktop ? "Desktop suite" : "Browser suite"}</small>
            <h1>Run benchmarks</h1>
            <p>
              {desktop
                ? "Compare isolated SDKs on your computer or a connected device."
                : "Compare map SDKs on this device using the same captured data."}
            </p>
          </div>
        </div>
        {desktop?.target}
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
            {!desktop && (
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
            )}
          </section>
          <aside className={desktop ? "setup native" : "setup"}>
            <div className="line">
              <h2>
                {desktop ? "Harnesses" : "Web harnesses"} <em>{ids.length}</em>
              </h2>
              <button
                className="link"
                onClick={() =>
                  check(
                    ids.length === harnesses.length
                      ? []
                      : harnesses.map((h) => h.id),
                  )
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
                <span>
                  {short(h.id)}
                  {desktop && (
                    <small className="sdk">
                      {h.version} · {h.engine} {h.engineVersion.slice(0, 10)}
                    </small>
                  )}
                </span>
                <span className="meta">
                  {selected.length && count(h) < selected.length
                    ? count(h) + "/" + selected.length + " scenes"
                    : desktop
                      ? desktop.state(h)
                      : h.version}
                </span>
              </label>
            ))}
            {desktop?.setup(targets)}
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
            {desktop?.options}
            <button
              className="primary"
              disabled={
                !total || desktop?.busy || (desktop && !desktop.ready(targets))
              }
              onClick={start}
            >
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
        <div className={desktop ? "queue" : "stage"} ref={stage}>
          {desktop && status && (
            <>
              <div className="workmap">
                {status.scene.picture && (
                  <img alt="" src={status.scene.picture} />
                )}
                <span>Scenario preview</span>
              </div>
              <section>
                <small>{desktop.label}</small>
                <h2>
                  {status.completed ?? 0} / {total * rounds} trials complete
                </h2>
                <progress
                  max={total * rounds || 1}
                  value={status.completed ?? 0}
                />
                {targets.map((h) => (
                  <p
                    className={h.id === status.harness?.id ? "running" : ""}
                    key={h.id}
                  >
                    {short(h.id)}{" "}
                    <span>
                      {h.id === status.harness?.id
                        ? "Active"
                        : count(h) === 0
                          ? "Skipped"
                          : h.version}
                    </span>
                  </p>
                ))}
                <p className="meta">
                  {status.resources ?? 0} captured resources
                </p>
              </section>
            </>
          )}
        </div>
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
              {desktop
                ? "Maps run in separate windows or on the selected device. Keep them visible. Offscreen harnesses have no window."
                : "Keep this tab visible. A fresh frame runs each harness in sequence."}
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
