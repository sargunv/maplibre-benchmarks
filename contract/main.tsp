import "@typespec/json-schema";
using TypeSpec.JsonSchema;

model Camera {
  @minValue(-180) @maxValue(180) lon: float64;
  @minValue(-85) @maxValue(85) lat: float64;
  @minValue(0) @maxValue(20) zoom: float64;
  bearing: float64;
  @minValue(0) @maxValue(60) pitch: float64;
}
model Action {
  @minValue(100) @maxValue(60000) duration: int32;
}
model Motion extends Action {
  `op`: "pan" | "fly" | "jump";
  to: Camera;
}
model Fade extends Action {
  `op`: "opacity";
  @minValue(0) @maxValue(1) to: float64;
}
model Reveal extends Action {
  `op`: "reveal";
}
union Capability {
  "camera", "geojson", "cluster", "extrusion", "wall-ao", "ambient-light", "distance-from-camera", "globe", "terrain",
  "color-relief", "image-sequence", "feature-state", "style-swap", "concurrent", "churn",
}
model Track {
  kind: "navigation";
  url: url;
  @minValue(0) track: int32;
  @minValue(0) offset: int32;
  @minValue(3) count: int32;
}
model Dataset {
  kind: "transit" | "property" | "outdoor";
  url: url;
}
model Census {
  kind: "choropleth";
  boundaries: url;
  estimates: url;
}
model Radar {
  kind: "weather";
  start: string;
  @minValue(2) @maxValue(16) frames: int32;
  bounds: [float64, float64, float64, float64];
}
model Landscape {
  kind: "skyline" | "architecture" | "terrain" | "globe";
}
model Place {
  label: string;
  camera: Camera;
}
model Grid {
  kind: "dashboard";
  views: [Place, Place, Place, Place];
}
model Feed {
  kind: "feed";
  @minItems(3) @maxItems(12) views: Place[];
}
model Theme { kind: "themes"; dark: url; }
model Playback extends Action {
  `op`: "follow" | "vehicles" | "radar" | "years" | "scroll" | "hold";
}
model GridPan extends Action {
  `op`: "survey";
  to: [Camera, Camera, Camera, Camera];
}
model Listings extends Action {
  `op`: "listings";
  @minValue(1) ceiling: int32;
  select?: boolean;
}
model Swap extends Action {
  `op`: "switch";
  theme: "day" | "night" | "aerial";
}
@jsonSchema model Scenario {
  title?: string;
  scene?: Track | Dataset | Census | Radar | Landscape | Grid | Feed | Theme;
  protocol: 1;
  style: url;
  points?: url;
  initial: Camera;
  @minItems(1) actions: (Motion | Fade | Reveal | Playback | GridPan | Listings | Swap)[];
}
model Sample {
  at: float64;
  action: int32;
  camera?: Camera;
  opacity?: float64;
  data?: string;
  cameras?: Camera[];
  scroll?: float64;
  theme?: "day" | "night" | "aerial";
  radar?: int32;
  states?: Change[];
}
model Change {
  id: int32;
  value: float64;
}
@jsonSchema model Job {
  protocol: 1;
  style: url;
  warmStyle?: url;
  checkpoint?: url;
  repeatActions?: boolean;
  layout?: "dashboard" | "feed";
  views?: Place[];
  overlay?: string;
  width: int32;
  height: int32;
  initial: Camera;
  duration: float64;
  samples: Sample[];
}
model Dispatch {
  index: int32;
  time: float64;
}
model ViewTiming {
  @minValue(0) index: int32;
  @minValue(0) mounted: float64;
  @minValue(0) first?: float64;
  @minValue(0) full?: float64;
  @minValue(0) removed: float64;
  frames: float64[];
}
model Pass {
  views?: ViewTiming[];
  switches?: Dispatch[];
  @minValue(0) `init`?: float64;
  @minValue(0) styled?: float64;
  @minValue(0) full?: float64;
  protocol: 1;
  @minValue(0) ready: float64;
  @minValue(0) start: float64;
  @minValue(0) end: float64;
  @minItems(1) frames: float64[];
  sent: Dispatch[];
  errors: string[];
  environment: string;
}
@jsonSchema model Trace {
  ...OmitProperties<Pass, "sent">;
  @minItems(1) sent: Dispatch[];
  warm?: Pass;
}
@jsonSchema model Harness {
  id: string;
  engine: string;
  engineVersion: string;
  sdk: string;
  version: string;
  protocol: 1;
  surface: "view" | "offscreen";
  command?: string[];
  platform?: "android" | "ios" | "desktop" | "windows" | "linux" | "macos" | "web";
  @minItems(1) launch?: string[];
  webRoot?: string;
  webTarget?: "js" | "wasm";
  appId?: string;
  sdkOverlay?: boolean;
  @minItems(1) capabilities: Capability[];
}
