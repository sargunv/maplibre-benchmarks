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

import { metrics, snapshot, type RequestTiming } from "./measure.ts";
import { harness, job, scenario, trace, type Trace } from "./protocol.ts";
import { markdown } from "./report.ts";
import { Cache, link, prepare } from "./resources.ts";
import { openWebApp } from "./web.ts";

const { values: args } = parseArgs({
  options: {
    list: { type: "boolean" },
    scenario: { type: "string", default: "paris" },
    harness: { type: "string", default: "gl-js" },
    repeat: { type: "string", default: "1" },
    delay: { type: "string", default: "0" },
    mbps: { type: "string", default: "0" },
    port: { type: "string", default: "7357" },
    host: { type: "string", default: "127.0.0.1" },
    android: { type: "string" },
    ios: { type: "string" },
  },
});
const read = (file: string): unknown => JSON.parse(readFileSync(file, "utf8"));
const catalog = globSync("harnesses/*/*/*harness.json").map((file) => ({
  dir: dirname(file),
  spec: harness(read(file)),
}));
const ids = catalog.map((x) => x.spec.id);
if (new Set(ids).size !== ids.length) throw Error("Duplicate harness id");
const scenarios = globSync("scenarios/*.json").map((path) =>
  path.split(/[\\/]/).at(-1)!.slice(0, -5),
);
if (args.list) {
  console.table(
    catalog.map(({ spec: { command: _command, ...rest } }) => rest),
  );
  console.log(scenarios);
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
const network = { delayMs: Number(args.delay), mbps: Number(args.mbps) };
const repeat = Number(args.repeat);
if (
  !Number.isSafeInteger(repeat) ||
  repeat <= 0 ||
  Object.values(network).some((v) => !Number.isFinite(v) || v < 0)
)
  throw Error("Invalid repeat or network settings");
const output = "results/" + new Date().toISOString().replaceAll(":", "-");
mkdirSync(output, { recursive: true });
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
try {
  for (const name of args.scenario === "all"
    ? scenarios
    : args.scenario.split(",")) {
    if (!scenarios.includes(name)) throw Error("Unknown scenario " + name);
    const input = scenario(read("scenarios/" + name + ".json"));
    const cache = new Cache();
    const { plan, file } = await prepare(input, cache);
    async function trial(
      { spec, dir }: (typeof selected)[number],
      round: number,
      discarded: string[][] = [],
    ) {
      const label = [name, spec.id, round || "capture"].join("/");
      console.log(
        label + (discarded.length ? " retry " + discarded.length : ""),
      );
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
        await promisify(execFile)(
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
      }
      const done = Promise.withResolvers<Trace>();
      const timeout = setTimeout(
        () => done.reject(Error(label + " timeout")),
        plan.duration + 90000,
      );
      const send = link(round ? network : { delayMs: 0, mbps: 0 });
      const log: RequestTiming[] = [];
      const errors: string[] = [];
      let claimed = false;
      const makeJob = (url: string) =>
        job({ ...plan, style: url + token + "/style.json" });
      handle = async (req, res) => {
        const path = new URL(req.url!, origin).pathname;
        if (path.startsWith("/gl/")) {
          if (path === "/gl/") {
            res.setHeader("Content-Type", "text/html");
            res.end(
              '<!DOCTYPE html><link rel="stylesheet" href="maplibre-gl.css"><body style="margin:0"><div id="map" style="height:100vh"></div>',
            );
            return;
          }
          if (/^\/gl\/maplibre-gl[\w-]*\.(mjs|css)$/.test(path)) {
            res.setHeader(
              "Content-Type",
              path.endsWith(".css") ? "text/css" : "text/javascript",
            );
            res.end(
              readFileSync("node_modules/maplibre-gl/dist/" + path.slice(4)),
            );
            return;
          }
        }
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
          console.log("Claimed", spec.id);
          res.end(JSON.stringify(makeJob("http://" + req.headers.host)));
          return;
        }
        if (!path.startsWith(token + "/")) {
          res.writeHead(404).end();
          return;
        }
        const resource = path.slice(token.length);
        if (resource === "/job") {
          res.end(JSON.stringify(makeJob(origin)));
          return;
        }
        if (resource === "/trace" && req.method === "POST") {
          try {
            let body = "";
            req.setEncoding("utf8");
            for await (const part of req) body += part;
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
            "http://" + req.headers.host + token,
            spec.sdkOverlay,
          );
          if (res.destroyed) return;
          await send(asset.body.length);
          if (res.destroyed) return;
          entry.bytes = asset.body.length;
          entry.outcome = "served";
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
      const url = origin + token + "/job";
      const expand = (p: string) =>
        p.replace("$dir", dir).replace("$arch", arch());
      const cmd = (spec.command ?? spec.launch)?.map(expand);
      const child =
        cmd &&
        spawn(cmd[0]!, [...cmd.slice(1), url], {
          env: spec.launch ? { ...process.env, BENCH_JOB: url } : process.env,
          stdio: ["ignore", "pipe", "inherit"],
        });
      if (child) {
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
      const browser = spec.webRoot
        ? openWebApp(
            expand(spec.webRoot),
            spec.id,
            makeJob(origin),
            url,
            done.reject,
          ).catch((error: unknown) => {
            done.reject(error);
          })
        : undefined;
      try {
        const raw = await done.promise;
        if (!round) await cache.settle();
        raw.errors.push(...errors);
        const { requests, tiles } = snapshot(log);
        if (!tiles.count) raw.errors.push("No tile responses");
        const summary = metrics(input, makeJob(origin), raw);
        if (round) {
          const result = {
            name,
            round,
            harness: spec,
            discarded,
            network,
            viewport: [plan.width, plan.height],
            resources: cache.size,
            summary,
            tiles,
            trace: raw,
            requests,
          };
          rows.push(result);
          console.log(JSON.stringify(summary));
        }
      } finally {
        clearTimeout(timeout);
        child?.kill();
        handle = undefined;
        await (await browser)?.close();
      }
    }
    for (const h of selected) await trial(h, 0);
    cache.frozen = true;
    console.log("Frozen resources", cache.size);
    for (let round = 1; round <= repeat; round++) {
      for (let i = 0; i < selected.length; i++) {
        const h = selected[(round - 1 + i) % selected.length]!;
        try {
          await cache.replay((discarded) => trial(h, round, discarded));
        } catch (error) {
          rows.push({ name, round, harness: h.spec, invalid: String(error) });
          console.error(error);
          process.exitCode = 1;
        }
      }
    }
  }
} finally {
  server.close();
  server.closeAllConnections();
  writeFileSync(output + "/report.md", markdown(rows, network));
  writeFileSync(
    output + "/report.json",
    JSON.stringify(
      {
        host: {
          platform: platform(),
          arch: arch(),
          release: release(),
          cpu: cpus()[0]?.model,
        },
        rows,
      },
      null,
      2,
    ),
  );
}
