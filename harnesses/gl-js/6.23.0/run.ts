import type { Map as GLMap, GeoJSONSource } from "maplibre-gl";

import { drive } from "../../../src/drive.ts";
import {
  job,
  type Trace,
  type Camera,
  type ViewTiming,
} from "../../../src/protocol.ts";
import { openWebPage } from "../../../src/web.ts";

const url = process.argv[2]!;
const plan = job(await (await fetch(url)).json());
const errors: string[] = [];
const { browser, page } = await openWebPage(
  undefined,
  "gl-js",
  plan,
  url,
  (e) => {
    errors.push(e.message);
    console.error(e);
  },
);
try {
  const shots: Promise<unknown>[] = [];
  const proof = process.env.BENCH_PROOF;
  if (proof)
    await page.exposeFunction("capture", (action: number) => {
      shots.push(page.screenshot({ path: proof + "-" + action + ".png" }));
    });
  await page.addScriptTag({
    content: "globalThis.drive = " + drive.toString(),
  });
  const trace = await page.evaluate(
    async ({ plan, proof }) => {
      const modulePath = "/gl/maplibre-gl.mjs";
      const gl: typeof import("maplibre-gl") = await import(modulePath);
      const camera = ({ lon, lat, zoom, pitch, bearing }: Camera) => ({
        center: new gl.LngLat(lon, lat),
        zoom,
        pitch,
        bearing,
      });
      const root = document.getElementById("map")!;
      root.style.cssText =
        "height:100vh;position:relative;overflow:hidden;background:#0b1d35";
      async function run(style: string, warm: boolean): Promise<Trace> {
        const trace: Trace = {
          protocol: 1,
          frames: [],
          sent: [],
          errors: [],
          ready: 0,
          start: 0,
          end: 0,
          environment: navigator.userAgent + " GL JS " + gl.getVersion(),
        };
        const grid = plan.layout === "dashboard",
          feed = plan.layout === "feed";
        const places = plan.views ?? [{ label: "", camera: plan.initial }];
        const width = plan.width / (grid ? 2 : 1),
          height = plan.height / (plan.layout ? 2 : 1);
        type View = {
          map: GLMap;
          el: HTMLDivElement;
          log: ViewTiming;
          parsed: boolean;
        };
        const views = new Map<number, View>();
        let epoch = performance.now(),
          pending: number | undefined;
        const now = () => performance.now() - epoch;
        function mount(index: number): View {
          const place = places[index]!;
          const el = document.createElement("div");
          el.style.cssText =
            "position:absolute;width:" +
            width +
            "px;height:" +
            height +
            "px;left:" +
            (grid ? (index % 2) * width : 0) +
            "px;top:" +
            (grid ? Math.floor(index / 2) * height : 0) +
            "px";
          root.appendChild(el);
          const log: ViewTiming = {
            index,
            mounted: trace.start ? now() : 0,
            frames: [],
            removed: 0,
          };
          const map = new gl.Map({
            container: el,
            attributionControl: false,
            ...camera(place.camera),
          });
          if (plan.layout) {
            (trace.views ??= []).push(log);
            const label = document.createElement("span");
            label.style.cssText =
              "position:absolute;top:12px;left:12px;background:#122c3eeb;color:white;border-radius:5px;padding:6px 10px;font:600 12px system-ui;letter-spacing:.3px";
            label.textContent = place.label;
            el.appendChild(label);
            const edge = document.createElement("div");
            edge.style.cssText =
              "position:absolute;inset:0;border:2px solid #faf9f6;pointer-events:none";
            el.appendChild(edge);
          }
          const view = { map, el, log, parsed: false };
          views.set(index, view);
          map.on("error", (e) => {
            trace.errors.push(e.error.message);
            console.error(e.error.message);
          });
          map.on("style.load", () => {
            view.parsed = true;
            if (index === 0) trace.styled ??= now();
          });
          map.on("render", () => {
            if (!view.parsed || trace.end) return;
            const at = now();
            log.first ??= at;
            log.frames.push(at);
            if (!index) trace.frames.push(at);
            if (map.loaded() && map.areTilesLoaded()) {
              log.full ??= at;
              if (!index) {
                trace.full ??= at;
                if (pending !== undefined) {
                  (trace.switches ??= []).push({ index: pending, time: at });
                  pending = undefined;
                }
              }
            }
          });
          return view;
        }
        function dispose(i: number) {
          const v = views.get(i)!;
          v.log.removed = trace.end || now();
          v.map.remove();
          v.el.remove();
          views.delete(i);
        }
        const created = performance.now();
        const initial = places
          .slice(0, feed ? 2 : places.length)
          .map((_, i) => mount(i));
        const loaded = Promise.all(initial.map((v) => v.map.once("load")));
        epoch = performance.now();
        trace.init = epoch - created;
        for (const v of initial) v.map.setStyle(style);
        await loaded;
        trace.ready = now();
        if (warm && !plan.repeatActions) {
          await new Promise((r) => setTimeout(r, 500));
          trace.start = trace.end = now();
        } else {
          const primary = initial[0]!;
          let radar = 0;
          if (proof && !warm) {
            const actions = [...new Set(plan.samples.map((s) => s.action))];
            for (const a of actions) {
              const start = plan.samples.find((s) => s.action === a)!.at;
              const end =
                plan.samples.find((s) => s.action === a + 1)?.at ??
                plan.duration;
              setTimeout(
                () => {
                  void capture(a);
                },
                500 + start + (end - start) * 0.72,
              );
            }
          }
          await drive(plan, trace, now, (s, index) => {
            if (s.cameras)
              s.cameras.forEach((c, i) => views.get(i)!.map.jumpTo(camera(c)));
            if (s.scroll !== undefined) {
              for (const [i] of places.entries()) {
                const y = i - s.scroll;
                if (y <= -1 || y >= 2) {
                  if (views.has(i)) dispose(i);
                  continue;
                }
                if (!views.has(i)) mount(i).map.setStyle(style);
                views.get(i)!.el.style.transform =
                  "translateY(" + y * height + "px)";
              }
            }
            const map = primary.map;
            if (s.camera) map.jumpTo(camera(s.camera));
            if (s.opacity !== undefined)
              map.setPaintProperty("observations", "circle-opacity", s.opacity);
            if (s.data)
              map
                .getSource<GeoJSONSource>("observations")!
                .setData(JSON.parse(s.data))
                .catch((error: unknown) => trace.errors.push(String(error)));
            for (const change of s.states ?? [])
              map.setFeatureState(
                { source: "counties", id: change.id },
                { growth: change.value },
              );
            if (s.radar !== undefined) {
              map.setPaintProperty("radar-" + radar, "raster-opacity", 0);
              radar = s.radar;
              map.setPaintProperty("radar-" + radar, "raster-opacity", 0.84);
            }
            if (s.theme) {
              primary.parsed = false;
              pending = index;
              map.setStyle(new URL(s.theme + ".json", style).href, {
                diff: false,
              });
            }
          });
        }
        for (const i of views.keys()) dispose(i);
        return trace;
      }
      const cold = await run(plan.style, false);
      if (plan.warmStyle) cold.warm = await run(plan.warmStyle, true);
      return cold;
    },
    { plan, proof: !!proof },
  );
  await Promise.all(shots);
  trace.errors.push(...errors);
  console.log(JSON.stringify(trace));
} finally {
  await browser.close();
}
declare function capture(action: number): Promise<void>;
