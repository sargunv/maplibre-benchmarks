import { readFileSync } from "node:fs";

import { Ajv2020 } from "ajv/dist/2020.js";

export type Camera = {
  lon: number;
  lat: number;
  zoom: number;
  bearing: number;
  pitch: number;
};
type Action = { duration: number } & (
  | { op: "pan" | "fly" | "jump"; to: Camera }
  | { op: "opacity"; to: number }
  | { op: "reveal" }
);
export type Scenario = {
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
};
export type Job = {
  protocol: 1;
  style: string;
  warmStyle?: string;
  width: number;
  height: number;
  initial: Camera;
  duration: number;
  samples: Sample[];
};
export type Trace = Pass & { warm?: Pass };
export type Pass = {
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
};

const ajv = new Ajv2020({ formats: { uri: /^https?:\/\// } });
function parser<T>(name: string) {
  const check = ajv.compile<T>(
    JSON.parse(readFileSync(`schema/${name}.json`, "utf8")),
  );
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

export function compile(input: Scenario, features: unknown[] = []) {
  const samples: Sample[] = [];
  let duration = 0,
    camera = input.initial,
    opacity = 1;
  for (const [action, step] of input.actions.entries()) {
    const count =
      step.op === "jump"
        ? 1
        : Math.ceil((step.duration * (step.op === "reveal" ? 10 : 60)) / 1000);
    for (let i = 1; i <= count; i++) {
      const t = i / count;
      const at =
        duration + (step.op === "jump" ? 0 : (step.duration * (i - 1)) / count);
      const sample: Sample = { at, action };
      const f = step.op === "fly" ? t * t * (3 - 2 * t) : t;
      const mix = (a: number, b: number) => a + (b - a) * f;
      if (step.op === "reveal") {
        if (!features.length)
          throw Error("reveal needs a non-empty point dataset");
        sample.data = JSON.stringify({
          type: "FeatureCollection",
          features: features.slice(0, Math.ceil(features.length * t)),
        });
      } else if (step.op === "opacity") {
        if (!input.points) throw Error("opacity needs a point dataset");
        sample.opacity = mix(opacity, step.to);
      } else {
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
    else if (step.op !== "reveal") camera = step.to;
  }
  return {
    samples,
    duration,
    initial: input.initial,
    protocol: input.protocol,
    width: 360,
    height: 540,
  };
}
