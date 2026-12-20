import {
  RenderResult,
  RenderMode,
  CameraUpdateMode,
  MapMode,
  RenderDriverKind,
  RuntimeEventFlag as Flag,
  RuntimeEventType as Event,
  RuntimeHandle,
  type MapHandle,
} from "@maplibre/native-ffi";

import { drive } from "../../../src/drive.ts";
import {
  job,
  type Camera,
  type Trace,
  type ViewTiming,
} from "../../../src/protocol.ts";

const plan = job(await (await fetch(process.argv[2]!)).json());
type View = {
  map: MapHandle;
  log: ViewTiming;
  parsed: boolean;
  attached: boolean;
  loaded: boolean;
};
function move(map: MapHandle, c: Camera) {
  map.discarding.updateCamera({
    mode: CameraUpdateMode.jump,
    camera: {
      center: { longitude: c.lon, latitude: c.lat },
      zoom: c.zoom,
      pitch: c.pitch,
      bearing: c.bearing,
    },
  });
}
async function run(style: string, warm: boolean) {
  const created = performance.now();
  const runtime = RuntimeHandle.create();
  const trace: Trace = {
    protocol: 1,
    frames: [],
    sent: [],
    start: 0,
    end: 0,
    ready: -1,
    errors: [],
    environment: process.version + " " + process.platform + " " + process.arch,
  };
  let epoch = Infinity,
    pending: number | undefined;
  const now = () => performance.now() - epoch;
  const ready = Promise.withResolvers<void>();
  const views = new Map<number, View>();
  const handles = new Map<bigint, View>();
  const tasks: Promise<unknown>[] = [];
  const places = plan.views ?? [{ label: "", camera: plan.initial }];
  const width = plan.width / (plan.layout === "dashboard" ? 2 : 1),
    height = plan.height / (plan.layout ? 2 : 1);
  const count = plan.layout === "feed" ? 2 : places.length;
  await runtime.setEventHandler({
    callback(events) {
      for (const e of events) {
        const view = handles.get(e.source);
        if (!view || trace.end || epoch === Infinity) continue;
        const { log } = view;
        if (e.type === Event.mapStyleLoaded) {
          view.parsed = true;
          if (!log.index) trace.styled ??= now();
        }
        if (e.type === Event.mapRenderFrameFinished && view.parsed) {
          const at = now();
          log.frames.push(at);
          log.first ??= at;
          if (!log.index) trace.frames.push(at);
          if (
            e.payload.kind === "renderFrame" &&
            e.payload.value.mode === RenderMode.full
          ) {
            log.full ??= at;
            if (!log.index) {
              trace.full ??= at;
              if (pending !== undefined) {
                (trace.switches ??= []).push({ index: pending, time: at });
                pending = undefined;
              }
            }
          }
        }
        if (e.type === Event.mapLoadingFinished) {
          view.loaded = true;
          if (
            trace.ready < 0 &&
            views.size === count &&
            [...views.values()].every((v) => v.loaded)
          ) {
            trace.ready = now();
            ready.resolve();
          }
        }
        if (
          e.type === Event.mapLoadingFailed ||
          e.type === Event.mapRenderError
        ) {
          trace.errors.push(e.message);
          ready.reject(Error(e.message));
        }
      }
    },
  });
  async function mount(index: number) {
    const log: ViewTiming = {
      index,
      mounted: trace.start ? now() : 0,
      frames: [],
      removed: 0,
    };
    const map = runtime.createMap({
      initialExtent: { width, height, scaleFactor: 1 },
      mapMode: MapMode.continuous,
      eventMask:
        Flag.mapLoadingFinished |
        Flag.mapStyleLoaded |
        Flag.mapRenderFrameFinished |
        Flag.mapLoadingFailed |
        Flag.mapRenderError,
    });
    const v = { map, log, parsed: false, attached: false, loaded: false };
    views.set(index, v);
    handles.set(map.id, v);
    if (plan.layout) (trace.views ??= []).push(log);
    await map.ready;
    await map.attachTarget(
      { kind: "offscreen", value: { logicalSize: { width, height } } },
      undefined,
      { driver: RenderDriverKind.coreWorker },
    );
    if (!views.has(index)) return;
    move(map, places[index]!.camera);
    v.attached = true;
    if (trace.start) map.discarding.setStyle({ kind: "url", value: style });
  }
  function dispose(i: number) {
    const v = views.get(i)!;
    v.log.removed = trace.end || now();
    handles.delete(v.map.id);
    views.delete(i);
    return v.map.release();
  }
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.all(Array.from({ length: count }, (_, i) => mount(i)));
    epoch = performance.now();
    trace.init = epoch - created;
    for (const { map } of views.values())
      map.discarding.setStyle({ kind: "url", value: style });
    let tick = 0;
    function repaint() {
      if (trace.end) return;
      for (const { map, attached } of views.values()) {
        if (!attached) continue;
        if (
          map
            .drainFrameResults()
            .some((r) => r.disposition === RenderResult.failed)
        )
          throw Error("Render failed");
        map.demandFrame({});
      }
      tick = Math.max(tick + 1, Math.floor((now() * 60) / 1000) + 1);
      timer = setTimeout(repaint, (tick * 1000) / 60 - now());
    }
    repaint();
    const timeout = setTimeout(
      () => ready.reject(Error("Loading timed out")),
      60000,
    );
    try {
      await ready.promise;
    } finally {
      clearTimeout(timeout);
    }
    const primary = views.get(0)!;
    let radar = 0;
    if (warm && !plan.repeatActions) {
      await new Promise((r) => setTimeout(r, 500));
      trace.start = trace.end = now();
    } else
      await drive(plan, trace, now, (s, index) => {
        if (s.cameras) s.cameras.forEach((c, i) => move(views.get(i)!.map, c));
        if (s.scroll !== undefined) {
          for (const [i] of places.entries()) {
            const y = i - s.scroll;
            if (y <= -1 || y >= 2) {
              if (views.has(i)) tasks.push(dispose(i));
            } else if (!views.has(i)) tasks.push(mount(i));
          }
        }
        const map = primary.map;
        if (s.camera) move(map, s.camera);
        if (s.opacity !== undefined)
          map.discarding.setStyleLayerProperty(
            "observations",
            "circle-opacity",
            s.opacity,
          );
        if (s.data)
          map.discarding.setGeoJsonSourceData("observations", {
            kind: "text",
            value: JSON.parse(s.data),
          });
        for (const change of s.states ?? [])
          map.discarding.setFeatureState(
            {
              sourceId: "counties",
              featureId: { kind: "uintValue", value: BigInt(change.id) },
            },
            { growth: change.value },
          );
        if (s.radar !== undefined) {
          map.discarding.setStyleLayerProperty(
            "radar-" + radar,
            "raster-opacity",
            0,
          );
          radar = s.radar;
          map.discarding.setStyleLayerProperty(
            "radar-" + radar,
            "raster-opacity",
            0.84,
          );
        }
        if (s.theme) {
          primary.parsed = false;
          pending = index;
          map.discarding.setStyle({
            kind: "url",
            value: new URL(s.theme + ".json", style).href,
          });
        }
      });
    await Promise.all(tasks);
    return trace;
  } finally {
    clearTimeout(timer);
    await Promise.all([...views.keys()].map(dispose));
    await runtime.release();
  }
}
const cold = await run(plan.style, false);
if (plan.warmStyle) cold.warm = await run(plan.warmStyle, true);
if (plan.checkpoint) await fetch(plan.checkpoint + "/disposed");
console.log(JSON.stringify(cold));
