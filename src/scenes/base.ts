import type { Feature, FeatureCollection, Position } from "geojson";
import type { LayerSpecification, StyleSpecification } from "maplibre-gl";

export type Style = StyleSpecification;
export const bold = ["Noto Sans Bold"];
export function collection(features: Feature[] = []): FeatureCollection {
  return { type: "FeatureCollection", features };
}
export function point(
  coordinates: Position,
  properties: Record<string, unknown> = {},
): Feature {
  return {
    type: "Feature",
    geometry: { type: "Point", coordinates },
    properties,
  };
}
export function line(coordinates: Position[]): Feature {
  return {
    type: "Feature",
    geometry: { type: "LineString", coordinates },
    properties: {},
  };
}
export function belowLabels(style: Style, ...layers: LayerSpecification[]) {
  const i = style.layers.findIndex(
    (l) => l.type === "symbol" && l.layout?.["text-field"],
  );
  style.layers.splice(i < 0 ? style.layers.length : i, 0, ...layers);
}
export function palette(
  style: Style,
  paper: string,
  water: string,
  green: string,
  building: string,
) {
  for (const layer of style.layers) {
    if (layer.type === "background")
      layer.paint = { "background-color": paper };
    if (layer.type !== "fill") continue;
    const color =
      layer.id === "water"
        ? water
        : /park|wood|grass/.test(layer.id)
          ? green
          : /building/.test(layer.id)
            ? building
            : null;
    if (color) layer.paint = { ...layer.paint, "fill-color": color };
  }
}
export function night(style: Style) {
  palette(style, "#18283d", "#081a30", "#21443e", "#304662");
  for (const layer of style.layers) {
    if (layer.type === "symbol" && layer.layout?.["text-field"]) {
      const road = /highway|road|street/.test(layer.id);
      layer.paint = {
        ...layer.paint,
        "text-color": road ? "#adbed6" : "#e0eaff",
        "text-halo-width": 1.5,
        "text-halo-color": "#112139",
      };
    }
    if (layer.type === "line") {
      const color = /waterway/.test(layer.id)
        ? "#0a182d"
        : /casing/.test(layer.id)
          ? "#172436"
          : /motorway/.test(layer.id)
            ? "#b69479"
            : /major/.test(layer.id)
              ? "#748ba5"
              : /railway/.test(layer.id)
                ? "#405068"
                : "#485f79";
      layer.paint = { ...layer.paint, "line-color": color };
    }
  }
}
export function observations(style: Style, ...layers: LayerSpecification[]) {
  style.sources.observations = { type: "geojson", data: collection() };
  style.layers.push(...layers);
}
export function aerial(style: Style) {
  // swisstopo's Web Mercator matrix only covers Switzerland.
  style.sources.orthophoto = {
    type: "raster",
    tileSize: 256,
    minzoom: 8,
    maxzoom: 17,
    tiles: [
      "https://wmts.geo.admin.ch/1.0.0/ch.swisstopo.swissimage/default/current/3857/{z}/{x}/{y}.jpeg",
    ],
    attribution: "© swisstopo",
  };
  style.layers = style.layers.filter(
    (l) => l.type === "symbol" && l.layout?.["text-field"],
  );
  for (const l of style.layers)
    if (l.type === "symbol")
      l.paint = {
        ...l.paint,
        "text-color": "#fff",
        "text-halo-color": "#172a37",
        "text-halo-width": 1.4,
      };
  style.layers.unshift({
    id: "ortho",
    type: "raster",
    source: "orthophoto",
    paint: { "raster-saturation": -0.18, "raster-fade-duration": 0 },
  });
}
