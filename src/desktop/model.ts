import * as v from "valibot";

import type { Progress } from "../controller.ts";
import type { Harness } from "../protocol.ts";

export type Device = {
  key: string;
  name: string;
  kind: "host" | "android" | "ios";
  serial?: string;
  installed: string[];
};
export type Inventory = {
  os: string;
  devices: Device[];
  workspace?: string;
  harnesses: Harness[];
  available: string[];
  notes: string[];
  version: string;
};
export type Event = Progress | { message: string };
const list = v.pipe(
  v.array(v.pipe(v.string(), v.regex(/^[a-z0-9-]+$/))),
  v.minLength(1),
  v.maxLength(100),
);
const selection = { target: v.string(), ids: list };
export const command = v.variant("op", [
  v.object({ op: v.literal("discover") }),
  v.object({ op: v.literal("install"), ...selection }),
  v.object({
    op: v.literal("run"),
    ...selection,
    scenes: list,
    mode: v.picklist(["cold", "warm", "cached"]),
    profile: v.picklist(["local", "wifi", "cellular", "constrained"]),
    rounds: v.pipe(v.number(), v.integer(), v.minValue(1), v.maxValue(10)),
    memory: v.boolean(),
    visible: v.boolean(),
  }),
]);
export type Request = v.InferOutput<typeof command>;
export function platform(os: NodeJS.Platform) {
  return os === "win32" ? "windows" : os === "darwin" ? "macos" : "linux";
}
export function supports(h: Harness, d: Device, os: string) {
  if (d.kind !== "host") return h.platform === d.kind;
  return (
    !h.platform ||
    h.platform === "web" ||
    h.platform === "desktop" ||
    h.platform === os
  );
}
export function pack(h: Harness, host: string) {
  if (h.appId)
    return (
      h.platform +
      "-" +
      (h.id === h.platform
        ? "native"
        : h.id.slice(0, -(h.platform!.length + 1)))
    );
  if (h.webRoot) return "web";
  if (h.launch || h.id === "ffi-kotlin" || h.id.startsWith("mln-")) return host;
}
export function androidDevices(text: string): Device[] {
  return text.split(/\r?\n/).flatMap((line) => {
    const [serial, state, ...rest] = line.trim().split(/\s+/);
    if (!serial || state !== "device" || serial.startsWith("-")) return [];
    const model = rest
      .find((s) => s.startsWith("model:"))
      ?.slice(6)
      .replaceAll("_", " ");
    return [
      {
        kind: "android" as const,
        key: "android/" + serial,
        serial,
        name: (model ?? "Android") + " · " + serial,
        installed: [],
      },
    ];
  });
}
export function simulators(text: string): Device[] {
  const {
    devices,
  }: {
    devices: Record<
      string,
      { udid: string; name: string; state: string; isAvailable: boolean }[]
    >;
  } = JSON.parse(text);
  return Object.entries(devices).flatMap(([runtime, items]) =>
    runtime.includes(".iOS-")
      ? items
          .filter((d) => d.isAvailable && d.state === "Booted")
          .map((d) => ({
            kind: "ios" as const,
            key: "ios/" + d.udid,
            serial: d.udid,
            name:
              d.name +
              " · iOS " +
              runtime.split(".iOS-")[1]!.replaceAll("-", "."),
            installed: [],
          }))
      : [],
  );
}
