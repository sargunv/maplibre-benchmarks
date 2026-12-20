import { Channel, invoke } from "@tauri-apps/api/core";
import { useState } from "react";
import { createRoot } from "react-dom/client";
import * as v from "valibot";

import type { Harness } from "../protocol.ts";
import {
  App,
  sortCatalog,
  type Catalog,
  type DesktopControls,
} from "../site/app.tsx";
import { setSave } from "../site/export.ts";
import { parseReport } from "../site/read.ts";
import type { run } from "../site/runner.ts";
import {
  command,
  supports,
  type Inventory,
  type Event,
  type Request,
} from "./model.ts";

async function send(request: Request, update: (e: Event) => void = () => {}) {
  const progress = new Channel<string>();
  progress.onmessage = (line) => update(JSON.parse(line));
  return invoke<string>("dispatch", { request, progress });
}
async function discover() {
  const inventory: Inventory = JSON.parse(await send({ op: "discover" }));
  return inventory;
}
function group(h: Harness) {
  return h.webRoot || h.id === "gl-js"
    ? "browser"
    : h.surface === "offscreen"
      ? "offscreen"
      : "windows";
}
function Desktop({
  initial,
  catalog,
}: {
  initial: Inventory;
  catalog: Catalog;
}) {
  const [all, set] = useState(initial);
  const [key, pick] = useState("host");
  const [family, filter] = useState("windows");
  const [visible, show] = useState(true);
  const [memory, profile] = useState(false);
  const [busy, banner] = useState("");
  const [issue, error] = useState("");
  const device = all.devices.find((d) => d.key === key) ?? all.devices[0]!;
  const host = device.kind === "host";
  const harnesses = all.harnesses.filter(
    (h) =>
      supports(h, device, all.os) &&
      (!host || family === "all" || group(h) === family),
  );
  const present = (h: Harness) =>
    h.appId ? device.installed.includes(h.appId) : all.available.includes(h.id);
  const ready = (list: Harness[]) =>
    list.every((h) => present(h) || (!all.workspace && host));
  async function refresh(
    type: "scan" | "local" | "release" | "install",
    selected: Harness[] = [],
  ) {
    if (busy) return;
    error("");
    banner(
      type === "install" ? "Installing harnesses…" : "Looking for devices…",
    );
    try {
      if (type === "local" || type === "release")
        await invoke("workspace", { local: type === "local" });
      const next: Inventory =
        type === "install"
          ? JSON.parse(
              await send(
                {
                  op: "install",
                  ids: selected.map((h) => h.id),
                  target: device.key,
                },
                (e) => {
                  if ("message" in e) banner(e.message);
                },
              ),
            )
          : await discover();
      set(next);
      if (!next.devices.some((d) => d.key === key)) pick("host");
    } catch (e) {
      error(String(e));
    } finally {
      banner("");
    }
  }
  const execute: typeof run = async (o, _stage, update, signal) => {
    const req = v.parse(command, {
      op: "run",
      target: device.key,
      ids: o.harnesses.map((h) => h.id),
      scenes: o.scenes.map((s) => s.name),
      profile: o.profile,
      mode: o.mode,
      rounds: o.rounds,
      visible,
      memory,
    });
    const cancel = () => {
      void invoke("cancel");
      update({ scene: o.scenes[0]!, round: 0, phase: "Stopping…" });
    };
    signal.addEventListener("abort", cancel, { once: true });
    try {
      const body = await send(req, (e) => {
        if (signal.aborted) return;
        if ("message" in e)
          return update({ scene: o.scenes[0]!, round: 0, phase: e.message });
        update({
          ...e,
          scene: o.scenes.find((s) => s.name === e.name)!,
          harness: o.harnesses.find((h) => h.id === e.id),
        });
      });
      const report = parseReport(body);
      if (host && !all.workspace)
        set({
          ...all,
          available: [
            ...new Set([...all.available, ...o.harnesses.map((h) => h.id)]),
          ],
        });
      return report;
    } finally {
      signal.removeEventListener("abort", cancel);
    }
  };
  const controls: DesktopControls = {
    label: device.name,
    busy: !!busy,
    ready,
    state: (h) =>
      present(h)
        ? h.appId
          ? "Installed"
          : "Ready"
        : all.workspace
          ? "Missing"
          : h.appId
            ? "Install"
            : "Download",
    target: (
      <>
        <div className="targetbar">
          <label>
            Run on
            <select
              value={device.key}
              disabled={!!busy}
              onChange={(e) => pick(e.target.value)}
            >
              {all.devices.map((d) => (
                <option key={d.key} value={d.key}>
                  {d.name}
                </option>
              ))}
            </select>
          </label>
          {host && (
            <label>
              Surface
              <select
                value={family}
                disabled={!!busy}
                onChange={(e) => filter(e.target.value)}
              >
                <option value="windows">Desktop windows</option>
                <option value="browser">Chromium</option>
                <option value="offscreen">Offscreen</option>
                <option value="all">All host harnesses</option>
              </select>
            </label>
          )}
          <button
            className="quiet"
            disabled={!!busy}
            onClick={() => refresh("scan")}
          >
            Refresh devices
          </button>
          <button
            className="link"
            disabled={!!busy}
            onClick={() => refresh(all.workspace ? "release" : "local")}
          >
            {all.workspace ? "Use releases" : "Use local builds"}
          </button>
        </div>
        <details className="devicenotes">
          <summary>
            {all.workspace
              ? "Local · " + all.workspace
              : "Harness release " + all.version}{" "}
            · {all.devices.length - 1} connected devices
          </summary>
          <p>
            Connect an authorized Android device with USB debugging, or boot an
            iOS Simulator on a Mac. Refresh to scan again.
          </p>
          {all.notes.map((t) => (
            <p key={t}>{t}</p>
          ))}
          <p>
            Choose a trusted checkout to run its manifests and locally built
            programs. The controller runs the scenarios in that checkout with
            its bundled protocol.
          </p>
        </details>
        {issue && (
          <p className="error" role="alert">
            {issue}
          </p>
        )}
      </>
    ),
    setup: (list) => (
      <>
        {!host && (
          <p className="meta">
            Installed app versions are assumed from the manifest. Install the
            selected release to ensure a match.
          </p>
        )}
        {!all.workspace && (!host || list.some((h) => !present(h))) && (
          <button
            className="quiet install"
            disabled={!!busy || !list.length}
            onClick={() => refresh("install", list)}
          >
            {host ? "Download selected packages" : "Install selected apps"}
          </button>
        )}
        {all.workspace && !ready(list) && (
          <p className="meta">
            Build or install the missing harnesses from this checkout, then
            refresh.
          </p>
        )}
        {busy && (
          <p role="status" className="meta">
            {busy}
          </p>
        )}
      </>
    ),
    options: (
      <>
        {host && harnesses.some((h) => group(h) === "browser") && (
          <label className="option">
            <input
              type="checkbox"
              checked={visible}
              onChange={(e) => show(e.target.checked)}
            />
            Show Chromium windows
          </label>
        )}
        <label className="option">
          <input
            type="checkbox"
            checked={memory}
            onChange={(e) => profile(e.target.checked)}
          />
          Profile memory in a separate pass
        </label>
        {!all.workspace && host && (
          <p className="meta">
            Missing release packages and runtimes download before capture.
          </p>
        )}
      </>
    ),
  };
  return (
    <App
      key={device.key + family + (all.workspace ?? "")}
      scenes={catalog.scenes}
      harnesses={harnesses}
      desktop={controls}
      run={execute}
    />
  );
}
const root = createRoot(document.getElementById("root")!);
async function main() {
  setSave(async (name, content) =>
    invoke<void>("save_report", { html: name.endsWith(".html"), content }),
  );
  root.render(
    <main>
      <small>MapLibre Benchmarks</small>
      <h1>Finding devices…</h1>
    </main>,
  );
  const catalog: Catalog = await (await fetch("catalog.json")).json();
  const initial = await discover();
  sortCatalog(catalog);
  sortCatalog({ scenes: [], harnesses: initial.harnesses });
  root.render(<Desktop initial={initial} catalog={catalog} />);
  await invoke("smoke_ready", { count: initial.harnesses.length });
}
void main().catch((e: unknown) =>
  root.render(
    <main>
      <h1>Controller unavailable</h1>
      <p className="error" role="alert">
        {String(e)}
      </p>
      <button className="quiet" onClick={() => location.reload()}>
        Retry
      </button>
    </main>,
  ),
);
