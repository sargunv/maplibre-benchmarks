import { contours } from "d3-contour";
import { decode } from "fast-png";
import type { Feature, FeatureCollection, Position } from "geojson";

import type { Cache } from "../resources.ts";
import {
  aerial,
  belowLabels,
  bold,
  collection,
  line,
  palette,
  point,
  type Style,
} from "./base.ts";

const dem =
  "https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png";
export function skyline(style: Style, advanced: boolean) {
  palette(style, "#f4e9d8", "#83b4c4", "#b6cbaf", "#d8cfbc");
  style.layers = style.layers.filter(
    (l) => l.type !== "fill-extrusion" && l.type !== "symbol",
  );
  style.light = {
    anchor: "map",
    position: [1.4, 235, 55],
    color: "#ffebc0",
    intensity: 0.52,
    ...(advanced
      ? { "ambient-color": "#b4cafe", "ambient-intensity": 0.52 }
      : {}),
  };
  belowLabels(style, {
    id: "towers",
    type: "fill-extrusion",
    source: "openmaptiles",
    "source-layer": "building",
    minzoom: 14,
    filter: ["!", ["has", "hide_3d"]],
    paint: {
      "fill-extrusion-color": [
        "interpolate",
        ["linear"],
        ["coalesce", ["get", "render_height"], 0],
        0,
        "#f1e2c9",
        60,
        "#ffc69c",
        125,
        "#da8773",
        225,
        "#855979",
        360,
        "#404265",
      ],
      "fill-extrusion-height": ["coalesce", ["get", "render_height"], 5],
      "fill-extrusion-base": ["coalesce", ["get", "render_min_height"], 0],
      ...(advanced
        ? {
            "fill-extrusion-ambient-occlusion-wall-intensity": 0.85,
            "fill-extrusion-ambient-occlusion-wall-radius": 12,
          }
        : {}),
    },
  });
  style.sources.landmarks = {
    type: "geojson",
    data: collection([
      point([-73.9857, 40.74844], { name: "Empire State" }),
      point([-73.9754, 40.7516], { name: "Chrysler Building" }),
      point([-73.9787, 40.7527], { name: "Grand Central" }),
      point([-73.9836, 40.7536], { name: "Bryant Park" }),
    ]),
  };
  style.layers.push({
    id: "landmarks",
    type: "symbol",
    source: "landmarks",
    ...(advanced
      ? {
          filter: ["<", ["distance-from-camera"], 1.42] as [
            "<",
            ["distance-from-camera"],
            number,
          ],
        }
      : {}),
    layout: {
      "text-field": ["get", "name"],
      "text-font": bold,
      "text-size": 13,
      "text-letter-spacing": 0.05,
    },
    paint: {
      "text-color": "#422847",
      "text-halo-color": "#fff7e6",
      "text-halo-width": 1.8,
    },
  });
}
export function globe(style: Style) {
  style.projection = { type: "globe" };
  for (const l of style.layers)
    if (l.type === "symbol") l.minzoom = Math.max(l.minzoom ?? 0, 2.5);
  style.sky = {
    "sky-color": "#122a53",
    "horizon-color": "#c6eeff",
    "fog-color": "#bfdce8",
    "sky-horizon-blend": 0.44,
    "horizon-fog-blend": 0.18,
    "fog-ground-blend": 0.85,
    "atmosphere-blend": [
      "interpolate",
      ["linear"],
      ["zoom"],
      0,
      1,
      5,
      0.75,
      9,
      0,
    ],
  };
  palette(style, "#f4e6c6", "#4194ad", "#8fb887", "#e9d4bb");
  style.sources.destination = {
    type: "geojson",
    data: point([-9.1427, 38.7078]),
  };
  style.layers.push({
    id: "landing",
    source: "destination",
    type: "circle",
    paint: {
      "circle-radius": 6,
      "circle-color": "#e9462b",
      "circle-stroke-color": "#fff",
      "circle-stroke-width": 2,
    },
  });
}
export function terrain(style: Style) {
  aerial(style);
  style.layers = style.layers.filter((l) => l.type !== "symbol");
  delete style.sources.openmaptiles;
  style.sources.alps = {
    type: "raster-dem",
    encoding: "terrarium",
    tiles: [dem],
    tileSize: 256,
    maxzoom: 14,
    attribution: "Mapzen terrain tiles",
  };
  style.terrain = { source: "alps", exaggeration: 1.12 };
  style.sky = {
    "sky-color": "#6b9bcc",
    "horizon-color": "#f6e3cf",
    "fog-color": "#cee0ed",
    "fog-ground-blend": 0.7,
    "sky-horizon-blend": 0.65,
  };
  belowLabels(
    style,
    {
      id: "hypsometry",
      type: "color-relief",
      source: "alps",
      paint: {
        "color-relief-opacity": 0.37,
        "color-relief-color": [
          "interpolate",
          ["linear"],
          ["elevation"],
          1000,
          "#466954",
          2200,
          "#a59d68",
          3000,
          "#b7835f",
          3550,
          "#a9c1dc",
          4300,
          "#ffffff",
        ],
      },
    },
    {
      id: "shadow",
      type: "hillshade",
      source: "alps",
      paint: {
        "hillshade-shadow-color": "#1f3058",
        "hillshade-highlight-color": "#ffeac7",
        "hillshade-illumination-direction": 305,
        "hillshade-exaggeration": 0.43,
      },
    },
  );
  style.sources.summit = { type: "geojson", data: point([7.6586, 45.9764]) };
  style.layers.push({
    id: "summit",
    type: "symbol",
    source: "summit",
    layout: {
      "text-font": bold,
      "text-field": "MATTERHORN\n4 478 m",
      "text-letter-spacing": 0.09,
      "text-size": 13,
      "text-offset": [0, -1.2],
      "text-allow-overlap": true,
    },
    paint: {
      "text-color": "#fff",
      "text-halo-color": "#21364a",
      "text-halo-width": 1.5,
    },
  });
}

// Stitch the four tiles around the trail before contouring. d3 closes each
// polygon along the image boundary. Drop those artificial edge segments.
export async function contourLines(cache: Cache, lon: number, lat: number) {
  const n = 4096,
    size = 512;
  const x = Math.round(((lon + 180) / 360) * n) - 1;
  const y =
    Math.round(
      ((1 - Math.asinh(Math.tan((lat * Math.PI) / 180)) / Math.PI) / 2) * n,
    ) - 1;
  const elevations = new Float32Array(size * size);
  await Promise.all(
    [0, 1, 2, 3].map(async (i) => {
      const u = i % 2,
        v = Math.floor(i / 2);
      const url = dem
        .replace("{z}", "12")
        .replace("{x}", String(x + u))
        .replace("{y}", String(y + v));
      const image = decode((await cache.get(url)).body);
      if (
        image.depth !== 8 ||
        image.channels < 3 ||
        image.width !== 256 ||
        image.height !== 256
      )
        throw Error("Invalid elevation tile");
      for (let j = 0; j < 65536; j++) {
        const h =
          image.data[image.channels * j]! * 256 +
          image.data[image.channels * j + 1]! +
          image.data[image.channels * j + 2]! / 256 -
          32768;
        elevations[
          (256 * v + Math.floor(j / 256)) * size + u * 256 + (j % 256)
        ] = h;
      }
    }),
  );
  const features: Feature[] = [];
  const isolines = contours()
    .size([size, size])
    .thresholds(Array.from({ length: 50 }, (_, i) => (i + 1) * 50))(
    Array.from(elevations),
  );
  for (const iso of isolines)
    for (const polygon of iso.coordinates)
      for (const ring of polygon) {
        let run: Position[] = [];
        function flush() {
          if (run.length > 4)
            features.push({
              ...line(run),
              properties: {
                major: iso.value % 200 === 0,
                height: iso.value + " m",
              },
            });
          run = [];
        }
        for (const p of ring) {
          const a = p[0]!,
            b = p[1]!;
          if (a <= 0 || a >= size || b <= 0 || b >= size) {
            flush();
            continue;
          }
          run.push([
            Number((((x + a / 256) / n) * 360 - 180).toFixed(6)),
            Number(
              (
                (Math.atan(Math.sinh(Math.PI * (1 - (2 * (y + b / 256)) / n))) *
                  180) /
                Math.PI
              ).toFixed(6),
            ),
          ]);
        }
        flush();
      }
  if (!features.length) throw Error("No contours in the selected region");
  return collection(features);
}
export function outdoor(
  style: Style,
  trail: FeatureCollection,
  isolines: FeatureCollection,
) {
  palette(style, "#faf1dc", "#8ac6de", "#c8dfb7", "#dbceaf");
  style.sources.contours = { type: "geojson", data: isolines };
  const track = trail.features[0]?.geometry;
  if (track?.type !== "LineString" || track.coordinates.length < 2)
    throw Error("Expected a recorded trail");
  // Smooth GPS jitter over a short, centred window. Keep the endpoints.
  const path = track.coordinates.map((p, i, all) => {
    const radius = Math.min(i, all.length - i - 1, 4);
    const points = all.slice(i - radius, i + radius + 1);
    return [0, 1].map(
      (k) => points.reduce((n, v) => n + v[k]!, 0) / points.length,
    );
  });
  const markers: Feature[] = [point(path[0]!, { km: "Start" })];
  let distance = 0;
  for (let i = 1; i < path.length; i++) {
    const [x, y] = path[i]!,
      prev = path[i - 1]!;
    distance +=
      111.195 *
      Math.hypot(
        (x! - prev[0]!) * Math.cos((y! * Math.PI) / 180),
        y! - prev[1]!,
      );
    if (distance >= markers.length)
      markers.push(point(path[i]!, { km: String(markers.length) }));
  }
  style.sources.trail = { type: "geojson", data: line(path) };
  style.sources.posts = { type: "geojson", data: collection(markers) };
  belowLabels(
    style,
    {
      type: "line",
      source: "contours",
      id: "elevation",
      paint: {
        "line-color": "#895a2c",
        "line-opacity": ["case", ["get", "major"], 0.53, 0.26],
        "line-width": ["case", ["get", "major"], 1.1, 0.7],
      },
    },
    {
      type: "symbol",
      source: "contours",
      id: "heights",
      filter: ["==", ["get", "major"], true],
      layout: {
        "symbol-placement": "line",
        "symbol-spacing": 270,
        "text-field": ["get", "height"],
        "text-font": bold,
        "text-size": 10,
      },
      paint: {
        "text-color": "#62421d",
        "text-halo-color": "#f5edd9",
        "text-halo-width": 1.35,
      },
    },
  );
  style.layers.push(
    {
      type: "line",
      source: "trail",
      id: "path-case",
      layout: { "line-join": "round" },
      paint: { "line-color": "#fff7e9", "line-width": 7 },
    },
    {
      type: "line",
      source: "trail",
      id: "path",
      layout: { "line-join": "round" },
      paint: { "line-color": "#b7371d", "line-width": 4.5 },
    },
    {
      type: "line",
      source: "trail",
      id: "blazes",
      paint: {
        "line-color": "#ffc765",
        "line-width": 2,
        "line-dasharray": [1.5, 4],
      },
    },
    {
      type: "circle",
      source: "posts",
      id: "posts",
      paint: {
        "circle-color": "#873015",
        "circle-stroke-color": "#fff9eb",
        "circle-stroke-width": 2,
        "circle-radius": ["case", ["==", ["get", "km"], "Start"], 17, 10],
      },
    },
    {
      type: "symbol",
      source: "posts",
      id: "kilometres",
      layout: {
        "text-field": ["get", "km"],
        "text-font": bold,
        "text-size": 11,
        "text-allow-overlap": true,
      },
      paint: { "text-color": "#ffffff" },
    },
  );
}
