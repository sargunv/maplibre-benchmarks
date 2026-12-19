import { parse } from "csv-parse/sync";
import type { Feature, FeatureCollection } from "geojson";

import type { Playback } from "../protocol.ts";
import {
  belowLabels,
  bold,
  collection,
  observations,
  palette,
  point,
  type Style,
} from "./base.ts";
import { unpack } from "./mobility.ts";

export function property(style: Style, bytes: Buffer): Playback {
  // One record per transaction, no addresses, lot numbers or owner details.
  const rows: Record<string, string>[] = parse(unpack(bytes), {
    columns: true,
    skip_empty_lines: true,
  });
  const used = new Set<string>();
  const sales = rows.flatMap((r) => {
    const price = Number(r.valeur_fonciere),
      x = Number(r.longitude),
      y = Number(r.latitude);
    if (
      !r.id_mutation ||
      used.has(r.id_mutation) ||
      r.type_local !== "Appartement" ||
      r.nature_mutation !== "Vente" ||
      !(
        x > 2.343 &&
        x < 2.403 &&
        y > 48.84 &&
        y < 48.879 &&
        price > 50000 &&
        price < 2000000
      )
    )
      return [];
    used.add(r.id_mutation);
    return [{ price, x, y }];
  });
  if (!sales.length) throw Error("No DVF apartment transactions");
  palette(style, "#f9f6f0", "#b7d8e4", "#dcebd8", "#ebe6e1");
  observations(
    style,
    {
      id: "clusters",
      source: "observations",
      type: "circle",
      filter: ["has", "point_count"],
      paint: {
        "circle-color": [
          "step",
          ["get", "point_count"],
          "#196a6d",
          20,
          "#125363",
          80,
          "#123448",
        ],
        "circle-radius": ["step", ["get", "point_count"], 13, 20, 17, 80, 21],
        "circle-stroke-color": "#fff",
        "circle-stroke-width": 2,
      },
    },
    {
      id: "counts",
      source: "observations",
      type: "symbol",
      filter: ["has", "point_count"],
      layout: {
        "text-field": ["to-string", ["get", "point_count_abbreviated"]],
        "text-size": 12,
        "text-font": bold,
        "text-allow-overlap": true,
      },
      paint: { "text-color": "#ffffff" },
    },
    {
      id: "sales",
      source: "observations",
      type: "circle",
      filter: ["!", ["has", "point_count"]],
      paint: {
        "circle-color": ["case", ["get", "selected"], "#db452c", "#07837c"],
        "circle-radius": ["case", ["get", "selected"], 10, 5],
        "circle-stroke-color": "#fff",
        "circle-stroke-width": 2,
      },
    },
    {
      id: "price",
      source: "observations",
      type: "symbol",
      minzoom: 14,
      filter: ["!", ["has", "point_count"]],
      layout: {
        "text-font": bold,
        "text-field": ["get", "label"],
        "symbol-sort-key": ["case", ["get", "selected"], 0, 1],
        "text-size": ["case", ["get", "selected"], 17, 11],
        "text-offset": [0, -1.25],
      },
      paint: {
        "text-color": ["case", ["get", "selected"], "#ae321e", "#123448"],
        "text-halo-color": "#fff",
        "text-halo-width": 2,
      },
    },
  );
  style.sources.observations = {
    type: "geojson",
    cluster: true,
    clusterRadius: 41,
    clusterMaxZoom: 14,
    data: collection(),
  };
  return (s, a) => {
    if (a.op !== "listings") throw Error("Expected sale filter");
    const filtered = sales.filter((p) => p.price <= a.ceiling);
    if (!filtered.length) throw Error("No sales under price ceiling");
    const selected = a.select
      ? filtered.reduce((a, b) => (distance(a) < distance(b) ? a : b))
      : undefined;
    s.data = JSON.stringify(
      collection(
        filtered.map((p) =>
          point([p.x, p.y], {
            label: "€" + Math.round(p.price / 1000) + "k",
            selected: p === selected,
          }),
        ),
      ),
    );
  };
}
function distance({ x, y }: { x: number; y: number }) {
  return Math.hypot((x - 2.372) * 0.66, y - 48.858);
}

export function population(
  style: Style,
  boundaries: FeatureCollection,
  bytes: Buffer,
): Playback {
  const rows: Record<string, string>[] = parse(bytes.toString("latin1"), {
    columns: true,
  });
  const counties = new Map(
    rows
      .filter((r) => r.COUNTY !== "000")
      .map((r) => [Number(r.STATE) * 1000 + Number(r.COUNTY), r]),
  );
  const features: Feature[] = [],
    years = Array.from(
      { length: 9 },
      () => new Array<{ id: number; value: number }>(),
    );
  for (const feature of boundaries.features) {
    const id = Number(feature.id),
      r = counties.get(id);
    if (!r || r.STNAME !== "Texas") continue;
    const base = Number(r.POPESTIMATE2010);
    features.push({ ...feature, id, properties: {} });
    years.forEach((frame, i) => {
      const value = 100 * (Number(r["POPESTIMATE" + (2011 + i)]) / base - 1);
      if (!Number.isFinite(value)) throw Error("Invalid census estimate");
      frame.push({ id, value });
    });
  }
  if (features.length !== 254) throw Error("Expected all 254 Texas counties");
  palette(style, "#faf7f0", "#d6e5eb", "#ebefdf", "#eeece9");
  style.sources.counties = { type: "geojson", data: collection(features) };
  style.layers = style.layers.filter(
    (l) =>
      l.type !== "symbol" || l.id.includes("city") || l.id.includes("town"),
  );
  belowLabels(
    style,
    {
      type: "fill",
      id: "change",
      source: "counties",
      paint: {
        "fill-opacity": 0.93,
        "fill-color": [
          "interpolate",
          ["linear"],
          ["coalesce", ["feature-state", "growth"], 0],
          -15,
          "#882d21",
          -6,
          "#d88558",
          0,
          "#fff0cc",
          7,
          "#75bfb1",
          18,
          "#237d87",
          36,
          "#15395e",
        ],
      },
    },
    {
      type: "line",
      id: "county-lines",
      source: "counties",
      paint: {
        "line-width": 0.65,
        "line-color": "#fffdf5",
        "line-opacity": 0.85,
      },
    },
  );
  return (s, _, __, i) => {
    s.states = years[i]!;
  };
}
