import { execFile, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { globSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import {
  createServer,
  type IncomingMessage,
  type ServerResponse,
} from "node:http";
import { platform, arch, release, cpus } from "node:os";
import { dirname } from "node:path";
import { parseArgs, promisify } from "node:util";

import { reverse } from "./desktop/android.ts";
import { gallery } from "./gallery.ts";
import { metrics, snapshot, type RequestTiming } from "./measure.ts";
import { probe, sampler } from "./memory.ts";
import {
  capabilities,
  harness,
  job,
  scenario,
  trace,
  type Trace,
} from "./protocol.ts";
import { markdown, type Memory, type Report } from "./report.ts";
import { Cache, link, prepare, profiles } from "./resources.ts";
import { openWebPage } from "./web.ts";

const read = (file: string): unknown => JSON.parse(readFileSync(file, "utf8"));
export const catalog = globSync("harnesses/*/*/*harness.json").map((file) => ({
  dir: dirname(file),
  spec: harness(read(file)),
}));
const ids = catalog.map((x) => x.spec.id);
if (new Set(ids).size !== ids.length) throw Error("Duplicate harness id");
const scenarios = globSync("scenarios/*.json").map((path) =>
  path.split(/[\\/]/).at(-1)!.slice(0, -5),
);
const legacy = globSync("scenarios/legacy/*.json").map((path) =>
  path.split(/[\\/]/).at(-1)!.slice(0, -5),
);
function readScene(name: string) {
  if (!scenarios.includes(name) && !legacy.includes(name))
    throw Error("Unknown scenario " + name);
  return scenario(
    read(
      "scenarios/" + (legacy.includes(name) ? "legacy/" : "") + name + ".json",
    ),
  );
}
export type Progress = {
  name: string;
  id?: string;
  round: number;
  phase: string;
  attempt?: number;
  action?: number;
  pass?: string;
  resources?: number;
  completed: number;
};
export async function execute(
  argv: string[],
  desktop?: {
    signal: AbortSignal;
    label: string;
    progress: (event: Progress) => void;
    resolve: (h: (typeof catalog)[number]) => (typeof catalog)[number];
  },
) {
  const { values: args } = parseArgs({
    args: argv,
    options: {
      list: { type: "boolean" },
      warm: { type: "boolean" },
      mode: { type: "string" },
      network: { type: "string", default: "local" },
      memory: { type: "boolean" },
      proof: { type: "boolean" },
      scenario: { type: "string", default: "navigation" },
      harness: { type: "string", default: "gl-js" },
      repeat: { type: "string", default: "1" },
      delay: { type: "string" },
      mbps: { type: "string" },
      port: { type: "string", default: "7357" },
      host: { type: "string", default: "127.0.0.1" },
      android: { type: "string" },
      ios: { type: "string" },
    },
  });
  if (args.list) {
    console.table(
      catalog.map(({ spec: h }) => ({
        id: h.id,
        sdk: h.sdk,
        version: h.version,
        engine: h.engine,
        renderer: h.engineVersion.slice(0, 16),
        surface: h.surface,
        capabilities: h.capabilities.join(", "),
      })),
    );
    console.table(
      scenarios.map((name) => {
        const scene = readScene(name);
        return {
          name,
          title: scene.title,
          requires: capabilities(scene).join(", "),
        };
      }),
    );
    console.log("Optional legacy scenarios", legacy);
    process.exit(0);
  }
  const selected = args.harness.split(",").map((id) => {
    const item = catalog.find((h) => h.spec.id === id);
    if (!item) throw Error("Unknown harness " + id);
    const os =
      platform() === "win32"
        ? "windows"
        : platform() === "darwin"
          ? "macos"
          : platform();
    if (
      item.spec.launch &&
      item.spec.platform !== "desktop" &&
      item.spec.platform !== os
    )
      throw Error(id + " requires " + item.spec.platform);
    return item;
  });
  const mode = args.mode ?? (args.warm ? "warm" : "cold");
  if (!["cold", "warm", "cached"].includes(mode) || (args.warm && args.mode))
    throw Error("Choose --mode cold, warm or cached");
  if (
    args.proof &&
    (args.memory ||
      args.harness !== "gl-js" ||
      mode !== "cold" ||
      args.repeat !== "1")
  )
    throw Error("Use --proof with a single cold GL JS run");
  const limits = profiles.get(args.network);
  if (!limits) throw Error("Unknown network profile " + args.network);
  const network = {
    delayMs: Number(args.delay ?? limits[0]),
    mbps: Number(args.mbps ?? limits[1]),
  };
  const repeat = Number(args.repeat);
  if (
    !Number.isSafeInteger(repeat) ||
    repeat <= 0 ||
    Object.values(network).some((v) => !Number.isFinite(v) || v < 0)
  )
    throw Error("Invalid repeat or network settings");
  const output = "results/" + new Date().toISOString().replaceAll(":", "-");
  if (!desktop) mkdirSync(output, { recursive: true });
  const proofs: { name: string; input: ReturnType<typeof scenario> }[] = [];
  const memory: Memory[] = [];
  const rows: Parameters<typeof markdown>[0] = [];
  let handle:
    | ((req: IncomingMessage, res: ServerResponse) => Promise<void>)
    | undefined;
  const server = createServer((req, res) => {
    res.setHeader("Cache-Control", "no-store");
    if (!handle) {
      res.writeHead(204).end();
      return;
    }
    handle(req, res).catch((e: unknown) => {
      console.error(e);
      res.writeHead(500).end();
    });
  });
  const host = args.host;
  const origin = "http://" + host + ":" + args.port;
  server.listen(Number(args.port), host);
  await once(server, "listening");
  console.log(origin, output);
  const signal = desktop?.signal;
  let completed = 0;
  let resultReport: Report | undefined;
  let disconnect: (() => Promise<void>) | undefined;
  try {
    if (args.android && host === "127.0.0.1")
      disconnect = await reverse(args.android, args.port);
    for (const name of args.scenario === "all"
      ? scenarios
      : args.scenario.split(",")) {
      const input = readScene(name);
      signal?.throwIfAborted();
      desktop?.progress({ name, phase: "Preparing data", round: 0, completed });
      const required = capabilities(input);
      const supported = selected.filter(({ spec }) => {
        const missing = required.filter((c) => !spec.capabilities.includes(c));
        if (!missing.length) return true;
        rows.push({ name, round: 0, harness: spec, skipped: missing });
        console.log("Skipping", name, spec.id, missing.join(", "));
        return false;
      });
      if (!supported.length) continue;
      const cache = new Cache(undefined, signal);
      let prepared: Awaited<ReturnType<typeof prepare>>;
      try {
        prepared = await prepare(input, cache);
      } catch (error) {
        for (const h of supported)
          rows.push({
            name,
            round: 0,
            harness: h.spec,
            invalid: "Preparation failed. " + String(error),
          });
        console.error(name, error);
        process.exitCode = 1;
        continue;
      }
      const { plan, file, overlay } = prepared;
      async function trial(
        original: (typeof selected)[number],
        round: number,
        discarded: string[][] = [],
        profile?: Memory,
      ) {
        const { spec, dir } = desktop?.resolve(original) ?? original;
        signal?.throwIfAborted();
        const timers: ReturnType<typeof setTimeout>[] = [];
        const update = (phase: string, action?: number, pass?: string) =>
          desktop?.progress({
            name,
            id: spec.id,
            round,
            phase,
            action,
            pass,
            completed,
            attempt: discarded.length,
            resources: cache.size,
          });
        update(profile ? "Profiling memory" : "Launching");
        let passes = 0;
        const label = [
          name,
          spec.id,
          profile ? "memory" : round || "capture",
        ].join("/");
        console.log(
          label + (discarded.length ? " retry " + discarded.length : ""),
        );
        let pid: number | undefined;
        const source = profile
          ? probe(spec, () => pid, args.android)
          : undefined;
        if (profile && source) profile.method = source.method;
        const sampling =
          profile && source ? sampler(profile, source.read) : undefined;
        const paired = mode !== "cold" && !profile;
        const token = "/" + randomUUID();
        // Start before publishing the job so a previous instance can't claim it.
        if (spec.appId && spec.platform === "android" && args.android) {
          await promisify(execFile)(
            "adb",
            [
              "-s",
              args.android,
              "shell",
              "am",
              "start",
              "-S",
              "-W",
              "-n",
              spec.appId + "/.MainActivity",
            ],
            { timeout: 30000 },
          );
        }
        if (spec.appId && spec.platform === "ios" && args.ios) {
          const launched = await promisify(execFile)(
            "xcrun",
            [
              "simctl",
              "launch",
              "--terminate-running-process",
              args.ios,
              spec.appId,
            ],
            { timeout: 30000 },
          );
          pid = Number(launched.stdout.trim().split(":").at(-1));
        }
        const done = Promise.withResolvers<Trace>();
        const timeout = setTimeout(
          () => done.reject(Error(label + " timeout")),
          (plan.duration + 90000) * (mode === "cold" ? 1 : 2),
        );
        const send = link(round ? network : { delayMs: 0, mbps: 0 });
        const log: RequestTiming[] = [];
        const primed = new Set<string>();
        const trialStart = performance.now();
        const errors: string[] = [];
        let claimed = false;
        const makeJob = (url: string) =>
          job({
            ...plan,
            style: url + token + "/style.json",
            ...((profile || desktop) && { checkpoint: url + token + "/phase" }),
            ...(paired && {
              warmStyle: url + token + "/warm/style.json",
              repeatActions: true,
            }),
            ...(spec.sdkOverlay && overlay ? { overlay } : {}),
          });
        handle = async (req, res) => {
          const path = new URL(req.url!, origin).pathname;
          if (path.startsWith("/next/")) {
            if (
              spec.command ||
              spec.launch ||
              spec.webRoot ||
              path !== "/next/" + spec.id ||
              claimed
            ) {
              res.writeHead(204).end();
              return;
            }
            claimed = true;
            await sampling?.checkpoint("baseline");
            console.log("Claimed", spec.id);
            res.end(JSON.stringify(makeJob("http://" + req.headers.host)));
            return;
          }
          if (!path.startsWith(token + "/")) {
            res.writeHead(404).end();
            return;
          }
          const warm = mode !== "cold" && path.startsWith(token + "/warm/");
          const base = token + (warm ? "/warm" : "");
          const resource = path.slice(base.length);
          if (resource.startsWith("/phase/") && (desktop || sampling)) {
            await sampling?.checkpoint(resource.slice(7));
            if (desktop && resource === "/phase/loaded") {
              const pass = passes++ ? mode : "first";
              let offset = 0;
              input.actions.forEach((a, i) => {
                timers.push(
                  setTimeout(
                    () =>
                      update(profile ? "Profiling memory" : "Playing", i, pass),
                    offset,
                  ),
                );
                offset += a.duration;
              });
              timers.push(
                setTimeout(
                  () =>
                    update(
                      profile ? "Sampling after disposal" : "Finishing",
                      undefined,
                      pass,
                    ),
                  offset,
                ),
              );
            }
            res.end("ok");
            return;
          }
          if (resource === "/job") {
            if (spec.id !== "gl-js") await sampling?.checkpoint("baseline");
            res.end(JSON.stringify(makeJob(origin)));
            return;
          }
          if (resource === "/trace" && req.method === "POST") {
            try {
              let body = "";
              req.setEncoding("utf8");
              for await (const part of req) body += part;
              await sampling?.checkpoint("disposed");
              done.resolve(trace(JSON.parse(body)));
              res.end("ok");
            } catch (error) {
              done.reject(error);
              res.writeHead(400).end();
            }
            return;
          }
          const start = performance.now();
          const entry: RequestTiming = {
            path: resource,
            ...(warm && { warm: true }),
            at: start - trialStart,
            outcome: "pending",
            bytes: 0,
            ms: null,
          };
          log.push(entry);
          res.once("close", () => {
            if (!res.writableFinished) {
              entry.outcome = "cancelled";
              entry.ms = performance.now() - start;
            }
          });
          try {
            const asset = await file(
              resource,
              "http://" + req.headers.host + base,
              spec.sdkOverlay,
            );
            if (res.destroyed) return;
            if (warm && mode === "cached" && primed.has(resource))
              entry.cached = true;
            else await send(asset.body.length);
            if (res.destroyed) return;
            entry.bytes = asset.body.length;
            entry.outcome = "served";
            if (!warm) primed.add(resource);
            entry.ms = performance.now() - start;
            res
              .writeHead(asset.status, { "Content-Type": asset.type })
              .end(asset.body);
          } catch (e) {
            errors.push(String(e));
            console.error(resource, String(e));
            res.writeHead(502).end();
          }
        };
        const stop = () => done.reject(signal?.reason);
        signal?.addEventListener("abort", stop, { once: true });
        if (signal?.aborted) stop();
        const url = origin + token + "/job";
        const expand = (p: string) =>
          p.replace("$dir", dir).replace("$arch", arch());
        const cmd = (spec.command ?? spec.launch)?.map(expand);
        const child =
          cmd &&
          spawn(cmd[0]!, [...cmd.slice(1), url], {
            env: {
              ...process.env,
              ...(spec.launch ? { BENCH_JOB: url } : {}),
              BENCH_PROOF:
                args.proof && round ? output + "/" + name : undefined,
            },
            stdio: ["ignore", "pipe", "inherit"],
          });
        if (child) {
          pid = child.pid;
          child.on("error", done.reject);
          if (spec.launch) {
            child.stdout.pipe(process.stderr, { end: false });
            child.on("close", (code) =>
              done.reject(
                Error(label + " exited before sending a trace (" + code + ")"),
              ),
            );
          } else {
            let stdout = "";
            child.stdout.setEncoding("utf8").on("data", (chunk: string) => {
              stdout += chunk;
            });
            child.on("close", (code) => {
              try {
                if (code !== 0) throw Error(label + " exited " + code);
                done.resolve(
                  trace(JSON.parse(stdout.trim().split("\n").at(-1)!)),
                );
              } catch (e) {
                done.reject(e);
              }
            });
          }
        }
        const web = spec.webRoot
          ? openWebPage(
              expand(spec.webRoot),
              spec.id,
              makeJob(origin),
              url,
              done.reject,
              spec.webTarget,
              sampling
                ? (id) => {
                    pid = id;
                  }
                : undefined,
            ).catch((error: unknown) => {
              done.reject(error);
            })
          : undefined;
        try {
          const raw = await done.promise;
          if (!round) await cache.settle();
          raw.errors.push(...errors);
          const { requests, tiles } = snapshot(log.filter((r) => !r.warm));
          const warmResources = paired
            ? snapshot(log.filter((r) => r.warm))
            : undefined;
          if (warmResources && !warmResources.tiles.count)
            raw.errors.push("No warm tile responses");
          if (!tiles.count) raw.errors.push("No tile responses");
          const summary = metrics(input, makeJob(origin), raw);
          if (profile) return;
          if (round) {
            if (args.proof) {
              proofs.push({ name, input });
              console.log("Rendered", name);
              return;
            }
            const result = {
              name,
              round,
              harness: original.spec,
              discarded,
              network,
              viewport: [plan.width, plan.height],
              resources: cache.size,
              summary,
              tiles,
              trace: raw,
              requests,
              warmResources,
            };
            rows.push(result);
            completed++;
            update("Completed");
            console.log(JSON.stringify(summary));
          }
        } finally {
          signal?.removeEventListener("abort", stop);
          for (const timer of timers) clearTimeout(timer);
          sampling?.cancel();
          clearTimeout(timeout);
          child?.kill();
          handle = undefined;
          await (await web)?.browser.close();
          if (signal?.aborted && spec.appId) {
            if (args.android)
              await promisify(execFile)("adb", [
                "-s",
                args.android,
                "shell",
                "am",
                "force-stop",
                spec.appId,
              ]).catch(() => {});
            if (args.ios)
              await promisify(execFile)("xcrun", [
                "simctl",
                "terminate",
                args.ios,
                spec.appId,
              ]).catch(() => {});
          }
        }
      }
      const ready: typeof selected = [];
      for (const h of supported) {
        try {
          await trial(h, 0);
          ready.push(h);
        } catch (e) {
          signal?.throwIfAborted();
          rows.push({
            name,
            round: 0,
            harness: h.spec,
            invalid: "Capture failed. " + String(e),
          });
          console.error(e);
          process.exitCode = 1;
        }
      }
      cache.frozen = true;
      console.log("Frozen resources", cache.size);
      for (let round = 1; round <= repeat; round++) {
        for (let i = 0; i < ready.length; i++) {
          const h = ready[(round - 1 + i) % ready.length]!;
          try {
            await cache.replay((discarded) => trial(h, round, discarded));
          } catch (error) {
            signal?.throwIfAborted();
            rows.push({ name, round, harness: h.spec, invalid: String(error) });
            console.error(error);
            process.exitCode = 1;
          }
        }
      }
      if (args.memory)
        for (const h of ready) {
          const mem: Memory = { name, id: h.spec.id, method: "Unavailable" };
          try {
            await cache.replay(async (discarded) => {
              const row: Memory = {
                name,
                id: h.spec.id,
                method: "Unavailable",
              };
              await trial(h, 1, discarded, row);
              Object.assign(mem, row);
            });
            if (!mem.error && (!mem.loaded || !mem.retained || !mem.baseline))
              mem.error = "Missing lifecycle checkpoint. Rebuild this harness.";
          } catch (e) {
            signal?.throwIfAborted();
            mem.error = String(e);
          }
          memory.push(mem);
          console.log("Memory", mem);
          if (mem.error) process.exitCode = 1;
        }
    }
  } finally {
    server.close();
    await disconnect?.();
    if (args.proof) writeFileSync(output + "/index.html", gallery(proofs));
    server.closeAllConnections();
    const report: Report & { proof: boolean } = {
      mode,
      network,
      proof: args.proof ?? false,
      source: desktop?.label ?? "CLI",
      host: {
        platform: platform(),
        arch: arch(),
        release: release(),
        cpu: cpus()[0]?.model,
      },
      rows,
      ...(args.memory && { memory }),
    };
    resultReport = report;
    if (!desktop) {
      writeFileSync(output + "/report.json", JSON.stringify(report, null, 2));
      writeFileSync(
        output + "/report.md",
        markdown(rows, network, mode, memory),
      );
      if (!args.proof)
        writeFileSync(
          output + "/report.html",
          await (await import("./standalone.ts")).htmlReport(report),
        );
    }
  }
  signal?.throwIfAborted();
  return resultReport;
}
