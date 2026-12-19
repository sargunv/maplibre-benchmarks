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
@jsonSchema model Scenario {
  protocol: 1;
  style: url;
  points?: url;
  initial: Camera;
  @minItems(1) actions: (Motion | Fade | Reveal)[];
}
model Sample {
  at: float64;
  action: int32;
  camera?: Camera;
  opacity?: float64;
  data?: string;
}
@jsonSchema model Job {
  protocol: 1;
  style: url;
  warmStyle?: url;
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
model Pass {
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
}
