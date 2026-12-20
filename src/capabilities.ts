import type { Action, Capability, Scene, Scenario } from "./protocol.ts";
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
