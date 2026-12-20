import { existsSync } from "node:fs";
import { homedir, hostname } from "node:os";
import { delimiter, join } from "node:path";
import { createInterface } from "node:readline";

import { chromium } from "playwright";
import * as v from "valibot";

import { catalog, execute } from "../controller.ts";
import {
  command,
  androidDevices,
  simulators,
  platform,
  pack,
  supports,
  type Device,
  type Event,
  type Inventory,
} from "./model.ts";
import { exec, folder, index, install } from "./packages.ts";

const local = process.env.BENCH_LOCAL === "1";
const os = platform(process.platform),
  host = os + "-" + process.arch,
  ext = os === "windows" ? ".exe" : "";
const android =
  process.env.ANDROID_HOME ??
  process.env.ANDROID_SDK_ROOT ??
  join(
    homedir(),
    os === "windows"
      ? "AppData/Local/Android/Sdk"
      : os === "macos"
        ? "Library/Android/sdk"
        : "Android/Sdk",
  );
process.env.PATH = [
  import.meta.dirname,
  process.env.PATH,
  join(android, "platform-tools"),
  "/opt/homebrew/bin",
  "/usr/local/bin",
].join(delimiter);
if (!local) process.env.UV_PROJECT_ENVIRONMENT = folder("python");
const input = createInterface({ input: process.stdin });
const controller = new AbortController();
const { signal } = controller;
const event = (value: Event) =>
  process.stdout.write("event " + JSON.stringify(value) + "\n");
const notify = (message: string) => event({ message });
console.log = console.error;
const tool = async (cmd: string, ...args: string[]) =>
  (
    await exec(cmd, args, {
      timeout: 12000,
      windowsHide: true,
      maxBuffer: 16e6,
      signal,
    })
  ).stdout;
async function discover(): Promise<Inventory> {
  const devices: Device[] = [
    {
      key: "host",
      kind: "host",
      name: "This computer · " + hostname(),
      installed: [],
    },
  ];
  const notes: string[] = [];
  try {
    const listing = await tool("adb", "devices", "-l");
    if (/unauthorized|offline/.test(listing))
      notes.push("Unlock and authorize disconnected Android devices.");
    for (const device of androidDevices(listing)) {
      const apps = await tool(
        "adb",
        "-s",
        device.serial!,
        "shell",
        "pm",
        "list",
        "packages",
        "dev.sargunv.mapbench",
      );
      device.installed = apps
        .trim()
        .split(/\s+/)
        .map((p) => p.replace(/^package:/, ""));
      devices.push(device);
    }
  } catch {
    notes.push(
      "Android unavailable. Install SDK Platform Tools and authorize USB debugging.",
    );
  }
  if (os === "macos") {
    try {
      for (const device of simulators(
        await tool("xcrun", "simctl", "list", "devices", "available", "--json"),
      )) {
        const apps = await tool("xcrun", "simctl", "listapps", device.serial!);
        device.installed = catalog.flatMap(({ spec }) =>
          spec.platform === "ios" &&
          spec.appId &&
          apps.includes('"' + spec.appId + '"')
            ? [spec.appId]
            : [],
        );
        devices.push(device);
      }
    } catch {
      notes.push("Select an Xcode developer directory to use iOS Simulator.");
    }
  }
  const harnesses = catalog.map((c) => c.spec);
  const available = catalog
    .filter(({ spec, dir }) => {
      if (spec.appId) return false;
      const key = pack(spec, host);
      if (local) {
        const expand = (p: string) =>
          p.replace("$dir", dir).replace("$arch", process.arch);
        if (spec.webRoot)
          return existsSync(join(expand(spec.webRoot), "index.html"));
        const args = spec.launch ?? spec.command!;
        if (args[0] === "java")
          return existsSync(
            expand(args[args.indexOf("-cp") + 1]!).slice(0, -1),
          );
        if (["node", "uv"].includes(args[0]!)) return true;
        return existsSync(expand(args[0]!) + (spec.command ? ext : ""));
      }
      return !key || existsSync(folder(key));
    })
    .map((h) => h.spec.id);
  return {
    os,
    devices,
    notes,
    harnesses,
    available,
    version: index.version,
    ...(local && { workspace: process.cwd() }),
  };
}
type Entry = (typeof catalog)[number];
function resolveHarness({ dir, spec }: Entry): Entry {
  const h = structuredClone(spec);
  const args = h.command ?? h.launch;
  if (args?.[0] === "node") args[0] = process.execPath;
  if (local || h.appId) return { dir, spec: h };
  const key = pack(h, host);
  if (h.webRoot)
    h.webRoot = join(
      folder("web"),
      h.id.startsWith("flutter-") ? h.id.replace(/-wasm$/, "") : h.id,
    );
  else if (key && args) {
    const root = folder(key);
    if (args[0] === "java") {
      args[0] = join(root, "jre/bin/java" + ext);
      args[args.indexOf("-cp") + 1] = join(root, h.id, "*");
    } else if (h.command) args[0] = join(root, "mln-bench" + ext);
    else if (os === "macos")
      args[0] = join(
        root,
        h.id + ".app/Contents/MacOS",
        h.id === "compose-macos" ? "MapBench" : "benchmodern",
      );
    else args[0] = join(root, h.id, "benchmodern" + ext);
  } else if (args?.[0] === process.execPath) args[1] = h.id + ".mjs";
  else if (h.id === "ffi-python") h.command = [pythonPath(), "$dir/run.py"];
  return { dir, spec: h };
}
function pythonPath() {
  return join(
    folder("python"),
    os === "windows" ? "Scripts/python.exe" : "bin/python",
  );
}
async function run(line: string) {
  const req = v.parse(command, JSON.parse(line));
  const inventory = await discover();
  if (req.op === "discover") return inventory;
  const d = inventory.devices.find((x) => x.key === req.target);
  if (!d) throw Error("Device is no longer connected. Refresh devices.");
  const selected = req.ids.map((id) => {
    const h = inventory.harnesses.find((x) => x.id === id);
    if (!h || !supports(h, d, os)) throw Error("Unavailable harness " + id);
    return h;
  });
  if (new Set(req.ids).size !== req.ids.length) throw Error("Repeated harness");
  for (const h of selected) {
    const key = pack(h, host);
    if (h.appId && req.op === "run" && !d.installed.includes(h.appId))
      throw Error("Install " + h.id + " on the selected device first.");
    if (local) {
      if (req.op === "install")
        throw Error("Use mise run mobile to install local builds");
      if (!h.appId && !inventory.available.includes(h.id))
        throw Error("Missing local build for " + h.id);
    } else if (key) {
      if (!h.appId || req.op === "install") {
        notify("Preparing " + key);
        await install(key, signal, notify);
      }
      if (h.appId && req.op === "install") {
        notify("Installing " + h.id + " on " + d.name);
        if (d.kind === "android")
          await exec(
            "adb",
            ["-s", d.serial!, "install", "-r", join(folder(key), "bench.apk")],
            { signal, timeout: 180000, windowsHide: true },
          );
        else
          await exec(
            "xcrun",
            ["simctl", "install", d.serial!, join(folder(key), "Bench.app")],
            { signal, timeout: 180000 },
          );
      }
    }
  }
  if (req.op === "install") return discover();
  if (
    selected.some((h) => h.id === "gl-js" || h.webRoot) &&
    !existsSync(chromium.executablePath())
  ) {
    notify("Installing Chromium");
    await exec(
      process.execPath,
      [
        join(import.meta.dirname, "node_modules/playwright-core/cli.js"),
        "install",
        "chromium",
        "--no-shell",
      ],
      { signal, timeout: 600000, windowsHide: true, maxBuffer: 8e6 },
    );
  }
  if (
    !local &&
    d.kind === "host" &&
    (req.memory || req.ids.includes("ffi-python"))
  ) {
    notify("Preparing Python runtime");
    await exec(
      "uv",
      ["sync", "--locked", "--no-dev", "--managed-python", "--python", "3.15"],
      { timeout: 600000, windowsHide: true, signal },
    );
    process.env.BENCH_PYTHON = pythonPath();
  }
  if (req.visible) process.env.HEADED = "1";
  else delete process.env.HEADED;
  const flags = [
    "--harness",
    req.ids.join(","),
    "--scenario",
    req.scenes.join(","),
    "--mode",
    req.mode,
    "--network",
    req.profile,
    "--repeat",
    String(req.rounds),
  ];
  if (req.memory) flags.push("--memory");
  if (d.serial) flags.push("--" + d.kind, d.serial);
  return execute(flags, {
    signal,
    label: "Desktop · " + d.name + (local ? " · local builds" : ""),
    progress: event,
    resolve: resolveHarness,
  });
}
input.once("line", (line) => {
  input.once("line", () => controller.abort());
  input.once("close", () => controller.abort());
  void run(line).then(
    (result) => finish("result " + JSON.stringify(result)),
    (error: unknown) =>
      finish(
        "error " +
          String(error)
            .replace(/[\r\n]+/g, " ")
            .slice(0, 1400),
      ),
  );
});
function finish(text: string) {
  process.stdout.write(text + "\n", () => process.exit(0));
}
