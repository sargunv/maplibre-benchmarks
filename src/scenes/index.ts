import { setTimeout as delay } from "node:timers/promises";

import type { FeatureCollection } from "geojson";

import type { Playback, Scenario, Scene } from "../protocol.ts";
import type { Cache } from "../resources.ts";
import {
  aerial,
  belowLabels,
  night as darkPalette,
  palette,
  type Style,
} from "./base.ts";
import { population, property } from "./data.ts";
import { contourLines, globe, outdoor, skyline, terrain } from "./landscape.ts";
import { navigation, transit, type Fleet } from "./mobility.ts";

function radar(style: Style, s: Extract<Scene, { kind: "weather" }>) {
  darkPalette(style);
  const [w, south, e, n] = s.bounds;
  if (!(w < e && south < n && Math.abs(n) < 85 && Math.abs(south) < 85))
    throw Error("Invalid weather bounds");
  const x = (v: number) => ((v * Math.PI) / 180) * 6378137;
  const y = (v: number) => Math.asinh(Math.tan((v * Math.PI) / 180)) * 6378137;
  const bbox = [x(w), y(south), x(e), y(n)].join(",");
  for (let i = 0; i < s.frames; i++) {
    const time = new Date(Date.parse(s.start) + i * 300000)
      .toISOString()
      .replace(".000Z", "Z");
    const url =
      "https://mesonet.agron.iastate.edu/cgi-bin/wms/nexrad/n0q-t.cgi?SERVICE=WMS&VERSION=1.1.1&REQUEST=GetMap&LAYERS=nexrad-n0q-wmst&STYLES=&SRS=EPSG:3857&BBOX=" +
      bbox +
      "&WIDTH=768&HEIGHT=1024&FORMAT=image/png&TRANSPARENT=TRUE&TIME=" +
      time;
    const id = "radar-" + i;
    style.sources[id] = {
      type: "image",
      url,
      coordinates: [
        [w, n],
        [e, n],
        [e, south],
        [w, south],
      ],
    };
    belowLabels(style, {
      type: "raster",
      id,
      source: id,
      paint: {
        "raster-opacity": i === 0 ? 0.84 : 0,
        "raster-fade-duration": 0,
      },
    });
  }
  for (const l of style.layers)
    if (l.type === "symbol" && l.layout?.["text-field"])
      l.paint = {
        ...l.paint,
        "text-color": "#fff",
        "text-halo-width": 1.7,
        "text-halo-color": "#182637",
      };
}
export async function design(input: Scenario, style: Style, cache: Cache) {
  const scene = input.scene;
  const variants = new Map<string, Style>();
  let play: Playback | undefined;
  if (scene)
    switch (scene.kind) {
      case "navigation":
        play = navigation(
          style,
          scene,
          input.initial,
          (await cache.get(scene.url)).body,
        );
        break;
      case "transit": {
        // Two GTFS-RT snapshots at discovery time. Never poll during a trial.
        const a = await cache.json<Fleet>(scene.url);
        await delay(11000);
        const b = await cache.json<Fleet>(
          scene.url + "?after=" + a.header.timestamp,
        );
        play = transit(style, a, b);
        break;
      }
      case "weather":
        radar(style, scene);
        break;
      case "property":
        play = property(style, (await cache.get(scene.url)).body);
        break;
      case "choropleth":
        play = population(
          style,
          await cache.json<FeatureCollection>(scene.boundaries),
          (await cache.get(scene.estimates)).body,
        );
        break;
      case "architecture":
      case "skyline":
        skyline(style, scene.kind === "architecture");
        break;
      case "globe":
        globe(style);
        break;
      case "terrain":
        terrain(style);
        break;
      case "outdoor":
        outdoor(
          style,
          await cache.json<FeatureCollection>(scene.url),
          await contourLines(cache, input.initial.lon, input.initial.lat),
        );
        break;
      case "dashboard":
        palette(style, "#f3efe4", "#6ab8ce", "#c2d4b0", "#e5d8bd");
        break;
      case "feed":
        palette(style, "#f8ead1", "#46abb8", "#c3d899", "#edc3a5");
        break;
      case "themes": {
        const night = await cache.json<Style>(scene.dark);
        const ortho = structuredClone(style);
        aerial(ortho);
        darkPalette(night);
        palette(style, "#faf6f0", "#7bbad5", "#c8e1bf", "#ebdeca");
        variants.set("night", night);
        variants.set("aerial", ortho);
      }
    }
  return { variants, play };
}
