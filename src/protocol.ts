import { Ajv2020 } from "ajv/dist/2020.js";

import harnessSchema from "../schema/Harness.json" with { type: "json" };
import jobSchema from "../schema/Job.json" with { type: "json" };
import scenarioSchema from "../schema/Scenario.json" with { type: "json" };
import traceSchema from "../schema/Trace.json" with { type: "json" };

export type Camera = {
  lon: number;
  lat: number;
  zoom: number;
  bearing: number;
  pitch: number;
};
export type Place = { label: string; camera: Camera };
export type Capability =
  | "camera"
  | "geojson"
  | "cluster"
  | "extrusion"
  | "wall-ao"
  | "ambient-light"
  | "distance-from-camera"
  | "globe"
  | "terrain"
  | "color-relief"
  | "image-sequence"
  | "feature-state"
  | "style-swap"
  | "concurrent"
  | "churn";
export type Scene =
  | {
      kind: "navigation";
      url: string;
      track: number;
      offset: number;
      count: number;
    }
  | { kind: "property" | "outdoor" | "transit"; url: string }
  | { kind: "choropleth"; boundaries: string; estimates: string }
  | {
      kind: "weather";
      start: string;
      frames: number;
      bounds: [number, number, number, number];
    }
  | { kind: "skyline" | "architecture" | "terrain" | "globe" }
  | { kind: "dashboard" | "feed"; views: Place[] }
  | { kind: "themes"; dark: string };
export type Action = { duration: number } & (
  | { op: "pan" | "fly" | "jump"; to: Camera }
  | { op: "opacity"; to: number }
  | {
      op:
        | "follow"
        | "vehicles"
        | "years"
        | "radar"
        | "hold"
        | "scroll"
        | "reveal";
    }
  | { op: "listings"; ceiling: number; select?: boolean }
  | { op: "survey"; to: Camera[] }
  | { op: "switch"; theme: "day" | "night" | "aerial" }
);
export type Scenario = {
  title?: string;
  scene?: Scene;
  protocol: 1;
  style: string;
  points?: string;
  initial: Camera;
  actions: Action[];
};
export type Sample = {
  at: number;
  action: number;
  camera?: Camera;
  opacity?: number;
  data?: string;
  cameras?: Camera[];
  theme?: "day" | "night" | "aerial";
  states?: { id: number; value: number }[];
  radar?: number;
  scroll?: number;
};
export type Job = {
  protocol: 1;
  style: string;
  warmStyle?: string;
  checkpoint?: string;
  repeatActions?: boolean;
  layout?: "dashboard" | "feed";
  views?: Place[];
  overlay?: string;
  width: number;
  height: number;
  initial: Camera;
  duration: number;
  samples: Sample[];
};
export type Trace = Pass & { warm?: Pass };
export type ViewTiming = {
  index: number;
  mounted: number;
  first?: number;
  full?: number;
  removed: number;
  frames: number[];
};
export type Pass = {
  views?: ViewTiming[];
  switches?: { index: number; time: number }[];
  init?: number;
  styled?: number;
  full?: number;
  protocol: 1;
  ready: number;
  start: number;
  end: number;
  frames: number[];
  sent: { index: number; time: number }[];
  errors: string[];
  environment: string;
};
export type Harness = {
  id: string;
  engine: string;
  engineVersion: string;
  sdk: string;
  version: string;
  surface: "view" | "offscreen";
  protocol: 1;
  command?: string[];
  platform?:
    | "android"
    | "ios"
    | "desktop"
    | "windows"
    | "linux"
    | "macos"
    | "web";
  launch?: string[];
  webRoot?: string;
  webTarget?: "js" | "wasm";
  appId?: string;
  sdkOverlay?: boolean;
  capabilities: Capability[];
};

const ajv = new Ajv2020({ formats: { uri: /^https?:\/\// } });
const schemas = {
  Scenario: scenarioSchema,
  Harness: harnessSchema,
  Trace: traceSchema,
  Job: jobSchema,
};
function parser<T>(name: keyof typeof schemas) {
  const check = ajv.compile<T>(schemas[name]);
  return (value: unknown): T => {
    if (!check(value))
      throw new Error(name + " " + ajv.errorsText(check.errors));
    return value;
  };
}
export const scenario = parser<Scenario>("Scenario");
const parseHarness = parser<Harness>("Harness");
export function harness(value: unknown): Harness {
  const spec = parseHarness(value);
  const transports = [spec.command, spec.launch, spec.webRoot, spec.appId];
  if (transports.filter(Boolean).length !== 1)
    throw Error(spec.id + " must declare one transport");
  if (
    (spec.webRoot && spec.platform !== "web") ||
    (spec.webTarget && !spec.webRoot) ||
    (spec.launch &&
      !["desktop", "linux", "macos", "windows"].includes(
        spec.platform ?? "",
      )) ||
    (spec.appId && spec.platform !== "android" && spec.platform !== "ios")
  )
    throw Error(spec.id + " has an incompatible platform");
  return spec;
}
export const job = parser<Job>("Job");
export const trace = parser<Trace>("Trace");

// The requirements follow from the scene so an author cannot forget to
// gate an advanced style or send an unknown command to an older adapter.
const requirements: Record<Scene["kind"], Capability[]> = {
  navigation: ["geojson"],
  transit: ["geojson"],
  property: ["geojson", "cluster"],
  outdoor: ["geojson"],
  choropleth: ["feature-state"],
  weather: ["image-sequence"],
  skyline: ["extrusion"],
  architecture: [
    "extrusion",
    "wall-ao",
    "ambient-light",
    "distance-from-camera",
  ],
  terrain: ["terrain", "color-relief"],
  globe: ["globe"],
  dashboard: ["concurrent"],
  feed: ["churn"],
  themes: ["style-swap"],
};
const exclusive: Partial<Record<Action["op"], Scene["kind"]>> = {
  follow: "navigation",
  vehicles: "transit",
  listings: "property",
  years: "choropleth",
  radar: "weather",
  survey: "dashboard",
  scroll: "feed",
  switch: "themes",
};
export function capabilities(s: Scenario): Capability[] {
  const kind = s.scene?.kind;
  for (const step of s.actions) {
    const expected = exclusive[step.op];
    if (expected && expected !== kind)
      throw Error(step.op + " requires " + expected);
    if ((step.op === "opacity" || step.op === "reveal") && (!s.points || kind))
      throw Error("Expected a legacy point overlay");
    if (
      (kind === "dashboard" || kind === "feed") &&
      step.op !== "hold" &&
      !expected
    )
      throw Error("Invalid multi-map command");
  }
  if (
    kind === "feed" &&
    s.actions.filter((a) => a.op === "scroll").length !== 1
  )
    throw Error("A feed must scroll once");
  if (kind && (!s.title || s.points))
    throw Error("Scenes need a title and own their data");
  if (
    kind &&
    Object.values(exclusive).includes(kind) &&
    !s.actions.some((a) => exclusive[a.op] === kind)
  )
    throw Error("Missing workload for " + kind);
  return [
    "camera",
    ...(kind ? requirements[kind] : s.points ? ["geojson" as const] : []),
  ];
}
export type Playback = (
  sample: Sample,
  step: Action,
  t: number,
  index: number,
) => void;
export function compile(
  input: Scenario,
  features: unknown[] = [],
  play?: Playback,
) {
  capabilities(input);
  const scene = input.scene;
  const multi =
    scene?.kind === "dashboard" || scene?.kind === "feed" ? scene : undefined;
  let views = multi?.views.map((v) => v.camera);

  const samples: Sample[] = [];
  let duration = 0,
    camera = input.initial,
    opacity = 1;
  for (const [action, step] of input.actions.entries()) {
    const count =
      step.op === "years"
        ? 9
        : step.op === "radar" && scene?.kind === "weather"
          ? scene.frames
          : ["jump", "hold", "listings", "switch"].includes(step.op)
            ? 1
            : Math.ceil(
                (step.duration *
                  (step.op === "vehicles"
                    ? 5
                    : step.op === "reveal"
                      ? 10
                      : 60)) /
                  1000,
              );
    for (let i = 1; i <= count; i++) {
      const t = i / count;
      const at =
        duration + (step.op === "jump" ? 0 : (step.duration * (i - 1)) / count);
      const sample: Sample = { at, action };
      const f = step.op === "fly" ? t * t * (3 - 2 * t) : t;
      const mix = (a: number, b: number) => a + (b - a) * f;
      if (step.op === "survey") {
        if (!views) throw Error("Missing views");
        sample.cameras = views.map((c, k) => {
          const end = step.to[k]!;
          return {
            lon: mix(c.lon, end.lon),
            lat: mix(c.lat, end.lat),
            bearing: mix(c.bearing, end.bearing),
            zoom: mix(c.zoom, end.zoom),
            pitch: mix(c.pitch, end.pitch),
          };
        });
      } else if (step.op === "scroll" && views)
        sample.scroll = (views.length - 2) * t;
      else if (step.op === "switch") sample.theme = step.theme;
      else if (step.op === "radar") sample.radar = i - 1;
      else if (step.op === "hold") {
        /* Timed observation window. */
      } else if (
        step.op === "follow" ||
        step.op === "vehicles" ||
        step.op === "years" ||
        step.op === "listings"
      ) {
        if (!play)
          throw Error("Prepare scene data before compiling " + step.op);
        play(sample, step, t, i - 1);
      } else if (step.op === "reveal") {
        if (!features.length)
          throw Error("reveal needs a non-empty point dataset");
        sample.data = JSON.stringify({
          type: "FeatureCollection",
          features: features.slice(0, Math.ceil(features.length * t)),
        });
      } else if (step.op === "opacity") {
        if (!input.points) throw Error("opacity needs a point dataset");
        sample.opacity = mix(opacity, step.to);
      } else if ("to" in step) {
        const b = step.to;
        sample.camera =
          i === count
            ? b
            : {
                lon: mix(camera.lon, b.lon),
                lat: mix(camera.lat, b.lat),
                zoom: Math.max(
                  0,
                  mix(camera.zoom, b.zoom) -
                    (step.op === "fly" ? 1.7 * Math.sin(t * Math.PI) : 0),
                ),
                pitch: mix(camera.pitch, b.pitch),
                bearing: mix(camera.bearing, b.bearing),
              };
      }
      samples.push(sample);
    }
    duration += step.duration;
    if (step.op === "opacity") opacity = step.to;
    else if (step.op === "survey") views = step.to;
    else if ("to" in step) camera = step.to;
    else if (step.op === "follow") camera = samples.at(-1)!.camera!;
  }
  return {
    ...(multi ? { layout: multi.kind, views: multi.views } : {}),
    samples,
    duration,
    initial: input.initial,
    protocol: input.protocol,
    width: 360,
    height: 540,
  };
}
