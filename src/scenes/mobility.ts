import { parse } from "csv-parse/sync";
import { gunzipSync } from "fflate";
import type { Position } from "geojson";

import type { Camera, Playback, Scene } from "../protocol.ts";
import {
  bold,
  collection,
  line,
  observations,
  night,
  palette,
  point,
  type Style,
} from "./base.ts";

export function unpack(bytes: Buffer) {
  return new TextDecoder().decode(
    bytes[0] === 31 && bytes[1] === 139 ? gunzipSync(bytes) : bytes,
  );
}
// Arc-length sampling keeps the follow camera moving at a steady pace even
// where the recorded track spent multiple fixes waiting at the same point.
export function navigation(
  style: Style,
  scene: Extract<Scene, { kind: "navigation" }>,
  initial: Camera,
  bytes: Buffer,
): Playback {
  const rows: string[][] = parse(unpack(bytes), {
    from_line: 2,
    skip_empty_lines: true,
  });
  const track = rows
    .filter((r) => Number(r[0]) === scene.track)
    .slice(scene.offset, scene.offset + scene.count)
    .map((r) => [Number(r[2]), Number(r[1])]);
  const path = track.filter(
    (p, i) =>
      i === 0 || Math.hypot(...delta(track[i - 1]!, p, 0.65)) > 0.000009,
  );
  const scale = Math.cos((initial.lat * Math.PI) / 180);
  const distances = [0];
  for (let i = 1; i < path.length; i++) {
    const [x, y] = delta(path[i - 1]!, path[i]!, scale);
    distances.push(distances[i - 1]! + Math.hypot(x, y));
  }
  const length = distances.at(-1)!;
  if (track.length !== scene.count || !(length > 0))
    throw Error("Missing GPS track");
  const position = (distance: number) => {
    const d = Math.min(length, Math.max(0, distance));
    const i = Math.max(
      1,
      distances.findIndex((v) => v >= d),
    );
    const f =
      (d - distances[i - 1]!) / (distances[i]! - distances[i - 1]! || 1);
    return {
      i,
      xy: path[i]!.map((v, j) => path[i - 1]![j]! * (1 - f) + v * f),
    };
  };
  palette(style, "#f7f5f0", "#a3d5ec", "#d1e5cb", "#ede7dd");
  style.sources.itinerary = { type: "geojson", data: line(path) };
  const strokes = [
    ["casing", "#ffffff", 13],
    ["edge", "#163790", 10],
    ["route", "#4076fb", 6],
  ] as const;
  for (const [id, color, width] of strokes)
    style.layers.push({
      id,
      type: "line",
      source: "itinerary",
      layout: { "line-cap": "round", "line-join": "round" },
      paint: { "line-width": width, "line-color": color },
    });
  observations(
    style,
    {
      id: "travelled",
      type: "line",
      source: "observations",
      filter: ["==", "$type", "LineString"],
      paint: { "line-width": 9, "line-color": "#9ca9ba" },
    },
    {
      id: "accuracy",
      type: "circle",
      source: "observations",
      filter: ["==", "$type", "Point"],
      paint: {
        "circle-color": "#315efb",
        "circle-radius": 24,
        "circle-opacity": 0.17,
      },
    },
    {
      id: "location",
      type: "circle",
      source: "observations",
      filter: ["==", "$type", "Point"],
      paint: {
        "circle-color": "#1a50da",
        "circle-radius": 12,
        "circle-stroke-width": 3,
        "circle-stroke-color": "#ffffff",
      },
    },
    {
      id: "heading",
      type: "symbol",
      source: "observations",
      filter: ["==", "$type", "Point"],
      layout: {
        "text-field": "▲",
        "text-font": bold,
        "text-size": 15,
        "text-allow-overlap": true,
        "text-ignore-placement": true,
        "text-rotation-alignment": "map",
        "text-rotate": ["get", "bearing"],
      },
      paint: { "text-color": "#fff" },
    },
  );
  return (s, _, t) => {
    const d = t * length,
      { xy, i } = position(d);
    const [x, y] = delta(
      position(d - 0.00022).xy,
      position(d + 0.00022).xy,
      scale,
    );
    const bearing = (Math.atan2(x, y) * 180) / Math.PI;
    const ahead = position(d + 0.00032).xy;
    s.camera = { ...initial, lon: ahead[0]!, lat: ahead[1]!, bearing };
    s.data = JSON.stringify(
      collection([line([...path.slice(0, i), xy]), point(xy, { bearing })]),
    );
  };
}
function delta(a: Position, b: Position, scale: number): [number, number] {
  return [(b[0]! - a[0]!) * scale, b[1]! - a[1]!];
}

export type Fleet = {
  header: { timestamp: number };
  entity: {
    id: string;
    vehicle: {
      position?: { longitude: number; latitude: number; bearing?: number };
      trip?: { route_id: string };
    };
  }[];
};
export function transit(style: Style, start: Fleet, end: Fleet): Playback {
  if (!(end.header.timestamp > start.header.timestamp))
    throw Error("GTFS feed did not advance");
  const first = new Map(start.entity.map((e) => [e.id, e.vehicle]));
  const tracks = end.entity
    .flatMap((e) => {
      const previous = first.get(e.id),
        a = previous?.position,
        b = e.vehicle.position;
      const route = e.vehicle.trip?.route_id;
      if (
        !a ||
        !b ||
        !route ||
        route !== previous.trip?.route_id ||
        Math.abs(b.latitude - 42.355) > 0.24 ||
        Math.abs(b.longitude + 71.07) > 0.3
      )
        return [];
      if (
        Math.hypot(a.longitude - b.longitude, a.latitude - b.latitude) > 0.015
      )
        return [];
      return [{ a, b, route }];
    })
    .slice(0, 350);
  if (
    !tracks.some(
      ({ a, b }) => a.longitude !== b.longitude || a.latitude !== b.latitude,
    )
  )
    throw Error("No moving MBTA vehicles. Run during Boston service hours.");
  night(style);
  observations(
    style,
    {
      id: "vehicles",
      type: "circle",
      source: "observations",
      paint: {
        "circle-radius": ["interpolate", ["linear"], ["zoom"], 10, 4.5, 14, 9],
        "circle-color": [
          "match",
          ["get", "route"],
          "Red",
          "#ff685f",
          "Blue",
          "#52aaff",
          "Orange",
          "#ff9747",
          ["Green-B", "Green-C", "Green-D", "Green-E"],
          "#50d699",
          "#ffdb72",
        ],
        "circle-stroke-color": "#121e33",
        "circle-stroke-width": 1.3,
      },
    },
    {
      id: "heading",
      type: "symbol",
      source: "observations",
      layout: {
        "text-field": "▲",
        "text-rotate": ["get", "bearing"],
        "text-rotation-alignment": "map",
        "text-size": 9,
        "text-font": bold,
        "text-allow-overlap": true,
        "text-ignore-placement": true,
      },
      paint: { "text-color": "#172436" },
    },
    {
      id: "lines",
      type: "symbol",
      source: "observations",
      minzoom: 12.4,
      layout: {
        "text-field": ["get", "route"],
        "text-font": bold,
        "text-size": 11,
        "text-offset": [0, 1.65],
      },
      paint: {
        "text-color": "#fafcff",
        "text-halo-color": "#101b2a",
        "text-halo-width": 1.6,
      },
    },
  );
  return (s, _, t) => {
    s.data = JSON.stringify(
      collection(
        tracks.map(({ a, b, route }) => {
          const h = a.bearing ?? b.bearing ?? 0;
          return point(
            [
              a.longitude + (b.longitude - a.longitude) * t,
              a.latitude + (b.latitude - a.latitude) * t,
            ],
            {
              route,
              bearing: h + ((((b.bearing ?? h) - h + 540) % 360) - 180) * t,
            },
          );
        }),
      ),
    );
  };
}
