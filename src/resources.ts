import { Buffer } from "buffer";

import type { FeatureCollection } from "geojson";
import type { StyleSpecification } from "maplibre-gl";

import type { Scenario } from "./protocol.ts";
import { compile } from "./protocol.ts";
import { design } from "./scenes/index.ts";

export function sleep(ms: number) {
  return new Promise<void>((resolve) => setTimeout(resolve, ms));
}

export type Asset = { body: Buffer; type: string; status: number };
export type Network = { delayMs: number; mbps: number };
const ofm = "https://tiles.openfreemap.org";
function check(url: string) {
  const target = new URL(url);
  if (
    ![
      ofm,
      "https://earthquake.usgs.gov",
      "https://www2.census.gov",
      "https://cdn.mbta.com",
      "https://geo-dvf.s3.sbg.io.cloud.ovh.net",
      "https://maplibre.org",
      "https://mesonet.agron.iastate.edu",
      "https://wmts.geo.admin.ch",
      "https://s3.amazonaws.com/elevation-tiles-prod",
      "https://raw.githubusercontent.com/Project-OSRM/osrm-backend",
      "https://raw.githubusercontent.com/plotly/datasets",
    ].some((prefix) => target.href.startsWith(prefix + "/"))
  )
    throw Error("Unknown provider " + url);
}
async function download(url: string, stop?: AbortSignal): Promise<Asset> {
  check(url);
  for (let attempt = 0; ; attempt++) {
    try {
      const res = await fetch(url, {
        redirect: "error",
        signal: stop
          ? AbortSignal.any([stop, AbortSignal.timeout(20000)])
          : AbortSignal.timeout(20000),
        headers:
          typeof window === "undefined"
            ? {
                "user-agent":
                  "maplibre-benchmarks/1 (+https://github.com/sargunv/maplibre-benchmarks)",
              }
            : undefined,
      });
      if (!res.ok) throw Error(`${res.status} ${url}`);
      if (
        url.includes("/wms/") &&
        !res.headers.get("content-type")?.startsWith("image/png")
      )
        throw Error("Radar image unavailable");
      return {
        body: Buffer.from(await res.arrayBuffer()),
        type: res.headers.get("content-type") ?? "application/octet-stream",
        status: res.status,
      };
    } catch (error) {
      stop?.throwIfAborted();
      if (attempt === 2) throw error;
      await sleep(500 * (attempt + 1));
    }
  }
}
export class Cache {
  private files = new Map<string, Promise<Asset>>();
  private misses = new Set<string>();
  frozen = false;
  get size() {
    return this.files.size;
  }
  constructor(privateLoad = download, stop?: AbortSignal) {
    this.load = (url) => privateLoad(url, stop);
  }
  private load: typeof download;
  async get(url: string) {
    let result = this.files.get(url);
    if (!result) {
      if (this.frozen) {
        this.misses.add(url);
        throw Error("Outside capture: " + url);
      }
      result = this.load(url);
      this.files.set(url, result);
    }
    return result;
  }
  async settle() {
    await Promise.all(this.files.values());
  }
  // An SDK can discover a new glyph or tile if a different frame wins
  // a race. Only fetch after the entire failed attempt has shut down.
  async replay(attempt: (discarded: string[][]) => Promise<void>) {
    if (!this.frozen) throw Error("Capture is still active");
    const discarded: string[][] = [];
    for (;;) {
      this.misses.clear();
      try {
        await attempt(discarded);
        return;
      } catch (error) {
        if (!this.misses.size || discarded.length === 2) throw error;
        const missing = [...this.misses];
        discarded.push(missing);
        // Keep the ordinary request path frozen even during repair.
        for (const url of missing) {
          const asset = await this.load(url);
          this.files.set(url, Promise.resolve(asset));
        }
      }
    }
  }
  async json<T>(url: string): Promise<T> {
    return JSON.parse((await this.get(url)).body.toString());
  }
}

export async function prepare(input: Scenario, cache: Cache) {
  const style = await cache.json<StyleSpecification>(input.style);
  if (style.version !== 8 || typeof style.sprite !== "string" || !style.glyphs)
    throw Error("Expected a v8 style with sprite and glyph templates");
  const { variants, play } = await design(input, style, cache);
  const templates: string[] = [];
  function local(url: string, kind: string) {
    check(url);

    const id = templates.push(url) - 1;
    if (kind === "sprite") return "/sprite/" + id + "/atlas";
    if (kind === "glyph") return "/glyph/" + id + "/{fontstack}/{range}.pbf";
    if (kind === "image") return "/image/" + id + ".png";
    return (
      "/tile/" +
      id +
      "/{z}/{x}/{y}" +
      (url.endsWith(".png") ? ".png" : url.endsWith(".jpeg") ? ".jpeg" : ".pbf")
    );
  }
  variants.set("day", style);
  for (const style of variants.values()) {
    if (typeof style.sprite !== "string" || !style.glyphs)
      throw Error("Style requires glyphs and a sprite");
    style.sprite = local(style.sprite, "sprite");
    style.glyphs = local(style.glyphs, "glyph");
    for (const source of Object.values(style.sources)) {
      if (source.type === "geojson" && typeof source.data === "object")
        continue;
      if (source.type === "image" && source.url) {
        source.url = local(source.url, "image");
        continue;
      }
      if (
        source.type !== "vector" &&
        source.type !== "raster" &&
        source.type !== "raster-dem"
      )
        throw Error("Unsupported source " + source.type);
      if (source.url) {
        const meta = await cache.json<{
          tiles: string[];
          minzoom: number;
          maxzoom: number;
          attribution: string;
        }>(source.url);
        delete source.url;
        source.tiles = meta.tiles;
        source.minzoom ??= meta.minzoom;
        source.maxzoom ??= meta.maxzoom;
        source.attribution ??= meta.attribution;
      }
      const url = source.tiles?.[0];
      if (!url || !["{z}", "{x}", "{y}"].every((key) => url.includes(key)))
        throw Error("Expected XYZ template");
      source.tiles = [local(url, "tile")];
    }
    style.transition = { duration: 0, delay: 0 };
  }
  const features: unknown[] = [];
  if (input.points) {
    const data = await cache.json<FeatureCollection>(input.points);
    for (const { geometry } of data.features.toReversed()) {
      if (geometry.type === "Point")
        features.push({
          type: "Feature",
          properties: {},
          geometry: {
            type: "Point",
            coordinates: geometry.coordinates.slice(0, 2),
          },
        });
    }
    if (
      style.sources.observations ||
      style.layers.some((l) => l.id === "observations")
    )
      throw Error("Base style already uses the observations ID");
  }
  const plan = compile(input, features, play);
  const overlay = style.layers.filter(
    (l) => "source" in l && l.source === "observations",
  );
  function file(path: string, base: string, sdkOverlay = false) {
    const theme =
      path === "/style.json"
        ? "day"
        : /^\/(day|aerial|night)\.json$/.exec(path)?.[1];
    if (theme && variants.has(theme)) {
      const copy = structuredClone(variants.get(theme)!);
      if (sdkOverlay && overlay.length) {
        delete copy.sources.observations;
        copy.layers = copy.layers.filter(
          (l) => !("source" in l && l.source === "observations"),
        );
      }
      if (!sdkOverlay && input.points) {
        copy.sources.observations = {
          type: "geojson",
          data: { type: "FeatureCollection", features: [] },
        };
        copy.layers.push({
          type: "circle",
          id: "observations",
          source: "observations",
          paint: {
            "circle-color": "#e64a19",
            "circle-radius": 4,
            "circle-opacity": 1,
          },
        });
      }
      if (typeof copy.sprite !== "string") throw Error("Expected sprite URL");
      copy.sprite = base + copy.sprite;
      copy.glyphs = base + copy.glyphs;
      for (const src of Object.values(copy.sources)) {
        if (src.type === "image") src.url = base + src.url;
        if (
          (src.type === "vector" ||
            src.type === "raster" ||
            src.type === "raster-dem") &&
          src.tiles
        )
          src.tiles = src.tiles.map((tile) => base + tile);
      }
      return {
        body: Buffer.from(JSON.stringify(copy)),
        type: "application/json",
        status: 200,
      };
    }
    const image = /^\/image\/(\d+)\.png$/.exec(path);
    if (
      image &&
      templates[Number(image[1])]?.startsWith(
        "https://mesonet.agron.iastate.edu/",
      )
    )
      return cache.get(templates[Number(image[1])]!);
    const parts = path.split("/");
    const template = templates[Number(parts[2])];
    if (!template) throw Error("Unknown template " + path);
    const tile = /^\/tile\/\d+\/(\d+)\/(\d+)\/(\d+)\.(png|jpeg|pbf)$/.exec(
      path,
    );
    if (tile)
      return cache.get(
        template
          .replace("{z}", tile[1]!)
          .replace("{x}", tile[2]!)
          .replace("{y}", tile[3]!),
      );
    const sprite = /^\/sprite\/\d+\/atlas((?:@\dx)?\.(?:json|png))$/.exec(path);
    if (sprite) return cache.get(template + sprite[1]);
    const glyph = /^\/glyph\/\d+\/([^/]+)\/(\d+-\d+)\.pbf$/.exec(path);
    if (glyph)
      return cache.get(
        template
          .replace(
            "{fontstack}",
            encodeURIComponent(decodeURIComponent(glyph[1]!)),
          )
          .replace("{range}", glyph[2]!),
      );
    throw Error("Unknown resource " + path);
  }
  return {
    plan,
    file,
    overlay: overlay.length
      ? JSON.stringify({
          layers: overlay,
          options: sourceOptions(style.sources.observations),
        })
      : undefined,
  };
}

function sourceOptions(
  source: StyleSpecification["sources"][string] | undefined,
) {
  if (source?.type !== "geojson" || !source.cluster) return {};
  const { cluster, clusterRadius, clusterMaxZoom } = source;
  return { cluster, clusterRadius, clusterMaxZoom };
}

// Serialize transfers on one simulated downlink shared by concurrent requests.
export function link(network: Network) {
  let free = 0;
  return async (bytes: number) => {
    if (network.delayMs) await sleep(network.delayMs);
    if (network.mbps) {
      const now = performance.now();
      free = Math.max(free, now) + (bytes * 8) / (network.mbps * 1000);
      await sleep(free - now);
    }
  };
}

export { profiles } from "./profiles.ts";
