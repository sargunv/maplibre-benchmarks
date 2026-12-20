import { snapshot, metrics, type RequestTiming } from "../measure.ts";
import {
  job,
  trace,
  capabilities,
  type Harness,
  type Scenario,
  type Trace,
} from "../protocol.ts";
import type { Report } from "../report.ts";
import { Cache, link, prepare, profiles } from "../resources.ts";

export type Entry = {
  name: string;
  input: Scenario;
  picture?: string;
  reason?: string;
};
export type Options = {
  scenes: Entry[];
  harnesses: Harness[];
  profile: string;
  mode: string;
  rounds: number;
};
export type Status = {
  scene: Entry;
  harness?: Harness;
  round: number;
  phase: string;
  action?: number;
  pass?: string;
  attempt?: number;
  completed?: number;
  resources?: number;
};
const base = new URL("./", location.href);
function abort(signal: AbortSignal) {
  signal.throwIfAborted();
  if (document.hidden) throw Error("Keep the runner tab visible");
}
async function setup() {
  if (!navigator.serviceWorker)
    throw Error("This browser requires a secure service worker context");
  await navigator.serviceWorker.register(new URL("worker.js", base));
  await navigator.serviceWorker.ready;
  if (!navigator.serviceWorker.controller)
    await new Promise<void>((r) =>
      navigator.serviceWorker.addEventListener("controllerchange", () => r(), {
        once: true,
      }),
    );
  const channel = new MessageChannel();
  return new Promise<string>((resolve) => {
    channel.port1.onmessage = (e) => {
      resolve(e.data);
      channel.port1.close();
    };
    navigator.serviceWorker.controller!.postMessage("identify", [
      channel.port2,
    ]);
  });
}

export async function run(
  options: Options,
  stage: HTMLElement,
  progress: (v: Status) => void,
  signal: AbortSignal,
) {
  const id = await setup();
  const { mode, rounds, harnesses } = options;
  const [delayMs, mbps] = profiles.get(options.profile)!;
  const network = { delayMs: delayMs!, mbps: mbps! };
  const report: Report = {
    mode,
    network,
    source:
      "Browser · fresh iframe · " +
      devicePixelRatio +
      "× · " +
      (crossOriginIsolated ? "isolated" : "unisolated"),
    host: { platform: navigator.platform, release: navigator.userAgent },
    rows: [],
  };
  for (const scene of options.scenes) {
    abort(signal);
    const { name, input } = scene;
    const needed = capabilities(input);
    const active = harnesses.filter((harness) => {
      const skipped = needed.filter((c) => !harness.capabilities.includes(c));
      if (skipped.length)
        report.rows.push({ name, harness, round: 0, skipped });
      return !skipped.length;
    });
    if (!active.length) continue;
    progress({ scene, round: 0, phase: "Preparing data" });
    const cache = new Cache();
    let prepared: Awaited<ReturnType<typeof prepare>>;
    try {
      prepared = await prepare(input, cache);
    } catch (error) {
      for (const harness of active)
        report.rows.push({
          name,
          harness,
          round: 0,
          invalid: "Preparation failed. " + String(error),
        });
      continue;
    }
    const { file, plan } = prepared;
    async function trial(
      harness: Harness,
      round: number,
      discarded: string[][] = [],
    ) {
      abort(signal);
      const token = new URL("_replay/" + id + "/" + crypto.randomUUID(), base)
        .href;
      const request = job({
        ...plan,
        style: token + "/style.json",
        checkpoint: token + "/phase",
        ...(mode === "cold"
          ? {}
          : { warmStyle: token + "/warm/style.json", repeatActions: true }),
      });
      const send = link(round ? network : { delayMs: 0, mbps: 0 });
      const log: RequestTiming[] = [],
        errors: string[] = [];
      const done = Promise.withResolvers<Trace>();
      const primed = new Set<string>();
      const start = performance.now();
      const frame = document.createElement("iframe");
      frame.title = harness.id + " map";
      frame.width = String(plan.width);
      frame.height = String(plan.height);
      const path = harness.id === "gl-js" ? "gl/" : "apps/" + harness.id + "/";
      const url = new URL(path, base);
      url.searchParams.set("job", token + "/job");
      if (harness.webTarget) url.searchParams.set("target", harness.webTarget);
      const update = (phase: string, pass?: string, action?: number) =>
        progress({
          scene,
          harness,
          round,
          phase,
          pass,
          action,
          attempt: discarded.length,
        });
      const timers: number[] = [];
      let pass = 0;
      const messages = (
        event: MessageEvent<{ url: string; body: string | null }>,
      ) => {
        if (!event.data?.url?.startsWith(token + "/")) return;
        const port = event.ports[0]!;
        const path = event.data.url.slice(token.length);
        const respond = (
          body: string | Uint8Array,
          type = "text/plain",
          status = 200,
        ) => port.postMessage({ body, type, status });
        if (path === "/job")
          return respond(JSON.stringify(request), "application/json");
        if (path === "/trace") {
          respond("ok");
          try {
            done.resolve(trace(JSON.parse(event.data.body!)));
          } catch (error) {
            done.reject(error);
          }
          return;
        }
        if (path.startsWith("/phase/")) {
          if (path === "/phase/loaded") {
            const label = pass++ ? mode : "first";
            let offset = 0;
            input.actions.forEach(({ duration }, i) => {
              timers.push(
                window.setTimeout(() => update("Playing", label, i), offset),
              );
              offset += duration;
            });
            timers.push(
              window.setTimeout(() => update("Settling", label), offset),
            );
          }
          return respond("ok");
        }
        const warm = path.startsWith("/warm/");
        const resource = warm ? path.slice(5) : path;
        const at = performance.now();
        const entry: RequestTiming = {
          at: at - start,
          path: resource,
          warm,
          outcome: "pending",
          ms: null,
          bytes: 0,
        };
        log.push(entry);
        port.onmessage = () => {
          if (entry.outcome === "pending") {
            entry.outcome = "cancelled";
            entry.ms = performance.now() - at;
          }
        };
        if (warm && resource === "/style.json") update("Loading", mode);
        void (async () => {
          const a = await file(resource, token + (warm ? "/warm" : ""));
          if (entry.outcome === "cancelled") return;
          if (warm && mode === "cached" && primed.has(resource))
            entry.cached = true;
          else await send(a.body.length);
          if (entry.outcome !== "pending") return;
          entry.outcome = "served";
          entry.ms = performance.now() - at;
          entry.bytes = a.body.length;
          if (!warm) primed.add(resource);
          respond(a.body, a.type, a.status);
        })().catch((err: unknown) => {
          errors.push(String(err));
          respond("Unavailable", "text/plain", 502);
          if (!round) done.reject(err);
        });
      };
      const fail = (e: MessageEvent<{ error?: string }>) => {
        if (e.source === frame.contentWindow && e.data?.error)
          done.reject(Error(e.data.error));
      };
      const hide = () => {
        if (document.hidden)
          done.reject(Error("Background tab invalidated this trial"));
      };
      const stop = () => done.reject(signal.reason);
      timers.push(
        window.setTimeout(
          () => done.reject(Error("Harness timed out")),
          (plan.duration + 90000) * (mode === "cold" ? 1 : 2),
        ),
      );
      navigator.serviceWorker.addEventListener("message", messages);
      window.addEventListener("message", fail);
      document.addEventListener("visibilitychange", hide);
      signal.addEventListener("abort", stop);
      try {
        update("Loading", "first");
        frame.src = url.href;
        stage.replaceChildren(frame);
        const raw = await done.promise;
        if (!round) await cache.settle();
        raw.errors.push(...errors);
        const first = snapshot(log.filter((r) => !r.warm));
        const warmResources =
          mode === "cold" ? undefined : snapshot(log.filter((r) => r.warm));
        if (!first.tiles.count || (warmResources && !warmResources.tiles.count))
          throw Error("No tile responses");
        const summary = metrics(input, request, raw);
        if (round)
          report.rows.push({
            name,
            round,
            harness,
            summary,
            trace: raw,
            discarded,
            resources: cache.size,
            viewport: [plan.width, plan.height],
            ...first,
            warmResources,
          });
      } finally {
        for (const timer of timers) clearTimeout(timer);
        navigator.serviceWorker.removeEventListener("message", messages);
        document.removeEventListener("visibilitychange", hide);
        window.removeEventListener("message", fail);
        signal.removeEventListener("abort", stop);
        frame.remove();
      }
    }
    const ready: Harness[] = [];
    for (const harness of active) {
      try {
        await trial(harness, 0);
        ready.push(harness);
      } catch (error) {
        signal.throwIfAborted();
        report.rows.push({
          name,
          harness,
          round: 0,
          invalid: "Capture failed. " + String(error),
        });
        if (document.hidden) return report;
      }
    }
    await cache.settle().catch(() => {
      /* A failed capture already has an invalid row. */
    });
    cache.frozen = true;
    for (let round = 1; round <= rounds; round++)
      for (let k = 0; k < ready.length; k++) {
        const harness = ready[(round - 1 + k) % ready.length]!;
        try {
          await cache.replay((d) => trial(harness, round, d));
        } catch (error) {
          signal.throwIfAborted();
          report.rows.push({ name, harness, round, invalid: String(error) });
          if (document.hidden) return report;
        }
      }
  }
  return report;
}
