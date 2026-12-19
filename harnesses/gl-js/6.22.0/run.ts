import { drive } from "../../../src/drive.ts";
import { job, type Trace, type Camera } from "../../../src/protocol.ts";
import { openWebPage } from "../../../src/web.ts";

const url = process.argv[2]!;
const plan = job(await (await fetch(url)).json());
const errors: string[] = [];
const { browser, page } = await openWebPage(
  undefined,
  "gl-js",
  plan,
  url,
  (error) => {
    errors.push(error.message);
    console.error(error);
  },
);
try {
  await page.addScriptTag({
    content: "globalThis.drive = " + drive.toString(),
  });
  const trace = await page.evaluate(async (plan) => {
    const modulePath = "/gl/maplibre-gl.mjs";
    const gl: typeof import("maplibre-gl") = await import(modulePath);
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
    const camera = ({ lon, lat, zoom, bearing, pitch }: Camera) => ({
      center: new gl.LngLat(lon, lat),
      zoom,
      bearing,
      pitch,
    });
    const map = new gl.Map({
      container: "map",
      attributionControl: false,
      ...camera(plan.initial),
    });
    const epoch = performance.now();
    const now = () => performance.now() - epoch;
    let styled = false;
    map.on("error", (e) => trace.errors.push(e.error.message));
    map.on("style.load", () => {
      styled = true;
    });
    map.on("render", () => {
      if (styled) trace.frames.push(now());
    });
    const loaded = map.once("load");
    map.setStyle(plan.style);
    await loaded;
    trace.ready = now();
    await drive(plan, trace, now, (s) => {
      if (s.camera) map.jumpTo(camera(s.camera));
      if (s.opacity !== undefined)
        map.setPaintProperty("observations", "circle-opacity", s.opacity);
      if (s.data)
        map
          .getSource<import("maplibre-gl").GeoJSONSource>("observations")!
          .setData(JSON.parse(s.data))
          .catch((error: unknown) => trace.errors.push(String(error)));
    });
    map.remove();
    return trace;
  }, plan);
  trace.errors.push(...errors);
  console.log(JSON.stringify(trace));
} finally {
  await browser.close();
}
