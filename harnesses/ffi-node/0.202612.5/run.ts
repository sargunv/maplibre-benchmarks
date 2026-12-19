import {
  RenderResult,
  RenderMode,
  CameraUpdateMode,
  MapMode,
  RenderDriverKind,
  RuntimeEventFlag as Flag,
  RuntimeEventType as Event,
  RuntimeHandle,
} from "@maplibre/native-ffi";

import { drive } from "../../../src/drive.ts";
import { job, type Camera, type Trace } from "../../../src/protocol.ts";

const plan = job(await (await fetch(process.argv[2]!)).json());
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
  let epoch = Infinity;
  const now = () => performance.now() - epoch;
  const ready = Promise.withResolvers<void>();
  await runtime.setEventHandler({
    callback(events) {
      for (const e of events) {
        if (e.type === Event.mapStyleLoaded) trace.styled ??= now();
        if (
          e.type === Event.mapRenderFrameFinished &&
          trace.styled !== undefined &&
          !trace.end
        ) {
          const at = now();
          trace.frames.push(at);
          if (
            e.payload.kind === "renderFrame" &&
            e.payload.value.mode === RenderMode.full
          )
            trace.full ??= at;
        }
        if (e.type === Event.mapLoadingFinished && trace.ready < 0) {
          trace.ready = now();
          ready.resolve();
        }
        if (e.type === Event.mapLoadingFailed) {
          trace.errors.push(e.message);
          ready.reject(Error(e.message));
        }
      }
    },
  });
  const { width, height } = plan;
  const map = runtime.createMap({
    initialExtent: { width, height, scaleFactor: 1 },
    mapMode: MapMode.continuous,
    eventMask:
      Flag.mapLoadingFinished |
      Flag.mapStyleLoaded |
      Flag.mapRenderFrameFinished |
      Flag.mapLoadingFailed,
  });
  await map.ready;
  await map.attachTarget(
    { kind: "offscreen", value: { logicalSize: { width, height } } },
    undefined,
    { driver: RenderDriverKind.coreWorker },
  );
  function move({ lon, lat, zoom, pitch, bearing }: Camera) {
    map.discarding.updateCamera({
      mode: CameraUpdateMode.jump,
      camera: {
        center: { longitude: lon, latitude: lat },
        zoom,
        pitch,
        bearing,
      },
    });
  }
  move(plan.initial);
  epoch = performance.now();
  trace.init = epoch - created;
  map.discarding.setStyle({ kind: "url", value: style });
  let tick = 0;
  function repaint() {
    if (trace.end) return;
    if (
      map.drainFrameResults().some((r) => r.disposition === RenderResult.failed)
    )
      throw Error("Render failed");
    map.demandFrame({});
    tick = Math.max(tick + 1, Math.floor((now() * 60) / 1000) + 1);
    setTimeout(repaint, (tick * 1000) / 60 - now());
  }
  repaint();
  const timeout = setTimeout(
    () => ready.reject(Error("Loading timed out")),
    60000,
  );
  await ready.promise;
  clearTimeout(timeout);
  if (warm) {
    await new Promise((resolve) => setTimeout(resolve, 500));
    trace.start = trace.end = now();
  } else
    await drive(plan, trace, now, (s) => {
      if (s.camera) move(s.camera);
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
    });
  await map.release();
  await runtime.release();
  return trace;
}
const cold = await run(plan.style, false);
if (plan.warmStyle) cold.warm = await run(plan.warmStyle, true);
console.log(JSON.stringify(cold));
