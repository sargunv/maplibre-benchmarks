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
      const camera = ({ lon, lat, zoom, bearing, pitch }: Camera) => ({
        center: new gl.LngLat(lon, lat),
        zoom,
        bearing,
        pitch,
      });
      const created = performance.now();
      const map = new gl.Map({
        container: "map",
        attributionControl: false,
        ...camera(plan.initial),
      });
      let epoch = performance.now();
      const now = () => performance.now() - epoch;
      let styled = false;
      map.on("error", (e) => trace.errors.push(e.error.message));
      map.on("style.load", () => {
        trace.styled ??= now();
        styled = true;
      });
      map.on("render", () => {
        if (!styled) return;
        const at = now();
        trace.frames.push(at);
        if (trace.full === undefined && map.loaded() && map.areTilesLoaded())
          trace.full = at;
      });
      const loaded = map.once("load");
      epoch = performance.now();
      trace.init = epoch - created;
      map.setStyle(style);
      await loaded;
      trace.ready = now();
      if (warm) {
        await new Promise((resolve) => setTimeout(resolve, 500));
        trace.start = trace.end = now();
      } else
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
    }
    const cold = await run(plan.style, false);
    if (plan.warmStyle) cold.warm = await run(plan.warmStyle, true);
    return cold;
  }, plan);
  trace.errors.push(...errors);
  console.log(JSON.stringify(trace));
} finally {
  await browser.close();
}
