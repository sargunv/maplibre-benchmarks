import { execFile } from "node:child_process";
import { setTimeout as sleep } from "node:timers/promises";
import { promisify } from "node:util";

import type { Harness } from "./protocol.ts";
import type { Memory } from "./report.ts";

const output = async (cmd: string, ...args: string[]) =>
  (await promisify(execFile)(cmd, args, { timeout: 6000, maxBuffer: 4e6 }))
    .stdout;
export function pss(text: string) {
  const match =
    /TOTAL PSS:\s*([\d,]+)/.exec(text) ?? /^\s*TOTAL\s+([\d,]+)/m.exec(text);
  if (!match) throw Error("Missing Android PSS");
  return Number(match[1]!.replaceAll(",", "")) * 1024;
}
export function footprint(text: string) {
  const match = /Physical footprint:\s*([\d.]+)\s*([BKMGT])/i.exec(text);
  if (!match) throw Error("Missing Simulator footprint");
  return Math.round(
    Number(match[1]) * 1024 ** "BKMGT".indexOf(match[2]!.toUpperCase()),
  );
}
export function probe(
  h: Harness,
  pid: () => number | undefined,
  device?: string,
) {
  if (h.platform === "android") {
    if (!device) throw Error("Memory requires --android SERIAL");
    return {
      method: "Android · PSS",
      read: async () =>
        pss(
          await output(
            "adb",
            "-s",
            device,
            "shell",
            "dumpsys",
            "meminfo",
            h.appId!,
          ),
        ),
    };
  }
  function processId() {
    const id = pid();
    if (!id) throw Error("Missing harness process ID");
    return String(id);
  }
  if (h.platform === "ios")
    return {
      method: "iOS Simulator · physical footprint",
      read: async () =>
        footprint(await output("vmmap", "-summary", processId())),
    };
  const gl = h.id === "gl-js";
  return {
    method:
      (gl || h.webRoot ? "Chromium" : "Harness") +
      " process tree · " +
      (process.platform === "darwin" ? "physical footprint" : "USS"),
    read: async () =>
      Number(
        await output(
          process.env.BENCH_PYTHON ?? "uv",
          ...(process.env.BENCH_PYTHON
            ? []
            : ["run", "--locked", "--no-sync", "python"]),
          "src/private_memory.py",
          processId(),
          ...(gl ? ["--browser-child"] : []),
        ),
      ),
  };
}

// These checkpoints run only in an independent replay. Never feed the
// artificially blocked dispatch times back into the timing report.
export function sampler(
  row: Memory,
  read: () => Promise<number>,
  interval = 300,
) {
  let active = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let pending: Promise<void> | undefined;
  async function sample() {
    const n = await read();
    if (!Number.isFinite(n) || n <= 0) throw Error("Memory sample unavailable");
    row.samples = (row.samples ?? 0) + 1;
    return n;
  }
  function cancel() {
    active = false;
    clearTimeout(timer);
  }
  function schedule() {
    if (!active) return;
    timer = setTimeout(() => {
      pending = sample()
        .then((n) => {
          row.peak = Math.max(row.peak!, n);
        })
        .catch((e: unknown) => {
          row.error = String(e);
          cancel();
        })
        .finally(schedule);
    }, interval);
  }
  async function checkpoint(name: string) {
    if (row.error) return;
    try {
      if (name === "baseline" && !row.baseline) {
        row.baseline = await sample();
        row.peak = row.baseline;
        active = true;
        schedule();
      } else if (name === "loaded" && row.baseline) {
        row.loaded = await sample();
        row.peak = Math.max(row.peak!, row.loaded);
      } else if (name === "disposed" && !row.retained) {
        cancel();
        await pending;
        await sleep(1000);
        row.retained = await sample();
      }
    } catch (e) {
      row.error = String(e);
      cancel();
    }
  }
  return { checkpoint, cancel };
}
