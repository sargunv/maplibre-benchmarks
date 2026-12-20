"""Drive a continuous offscreen map through the published Python binding."""

import json
import platform
import sys
import urllib.request
from time import perf_counter, sleep

import maplibre_native_ffi as mln


def main(url: str) -> None:
  with urllib.request.urlopen(url) as response:
    plan = json.load(response)
  assert plan["protocol"] == 1

  def run(style: str, warm: bool) -> dict[str, object]:
    frames: list[float] = []
    errors: list[str] = []
    sent: list[dict[str, int | float]] = []
    styled: float | None = None
    full: float | None = None
    ready = -1.0
    epoch = float("inf")

    def now() -> float:
      return (perf_counter() - epoch) * 1000

    def events(batch: tuple[mln.RuntimeEvent, ...]) -> None:
      nonlocal ready, styled, full
      for event in batch:
        match event.type:
          case mln.RuntimeEventType.MAP_STYLE_LOADED:
            styled = now()
          case mln.RuntimeEventType.MAP_RENDER_FRAME_FINISHED:
            if styled is not None:
              at = now()
              frames.append(at)
              if (
                full is None
                and isinstance(
                  event.payload, mln.RuntimeEventRenderFrameVariant
                )
                and event.payload.value.mode == mln.RenderMode.FULL
              ):
                full = at
          case mln.RuntimeEventType.MAP_LOADING_FINISHED:
            if ready < 0:
              ready = now()
          case mln.RuntimeEventType.MAP_LOADING_FAILED:
            errors.append(event.message)

    created = perf_counter()
    runtime = mln.RuntimeHandle.create()
    runtime.set_event_handler(mln.RuntimeEventHandler(events)).result()
    width, height = plan["width"], plan["height"]
    flags = mln.RuntimeEventFlag
    view = runtime.create_map(
      mln.MapCreateOptions(
        initial_extent=mln.LogicalExtent(width, height, 1.0),
        map_mode=mln.MapMode.CONTINUOUS,
        event_mask=flags.MAP_STYLE_LOADED
        | flags.MAP_RENDER_FRAME_FINISHED
        | flags.MAP_LOADING_FINISHED
        | flags.MAP_LOADING_FAILED,
      )
    )
    view.ready.result()
    view.attach_target(
      mln.RenderTargetOffscreenVariant(
        mln.OffscreenTarget(logical_size=mln.LogicalSize(width, height))
      ),
      None,
      mln.RenderAttachOptions(driver=mln.RenderDriverKind.CORE_WORKER),
    ).result()

    def move(c: dict[str, float]) -> None:
      view.discarding.update_camera(
        mln.CameraUpdate(
          mode=mln.CameraUpdateMode.JUMP,
          camera=mln.CameraOptions(
            center=mln.LatLng(latitude=c["lat"], longitude=c["lon"]),
            zoom=c["zoom"],
            pitch=c["pitch"],
            bearing=c["bearing"],
          ),
        )
      )

    move(plan["initial"])
    epoch = perf_counter()
    view.discarding.set_style(mln.JsonDocumentUrlVariant(style))
    tick = 0

    def pump(target: float) -> None:
      nonlocal tick
      while now() < target:
        if errors:
          raise RuntimeError(errors)
        if now() >= tick * 1000 / 60:
          if any(
            r.disposition == mln.RenderResult.FAILED
            for r in view.drain_frame_results()
          ):
            raise RuntimeError("Render failed")
          view.demand_frame(mln.FrameDemand())
          tick = max(tick + 1, int(now() * 60 / 1000) + 1)
        sleep(max(0, min(target, tick * 1000 / 60) - now()) / 1000)

    while ready < 0:
      if now() > 60000:
        raise TimeoutError("Map loading timed out")
      pump(now() + 20)
    pump(ready + 500)
    if "checkpoint" in plan:
      with urllib.request.urlopen(plan["checkpoint"] + "/loaded") as response:
        response.read()
    start = now()
    playback = not warm or plan.get("repeatActions", False)
    samples = plan["samples"] if playback else []
    radar = 0
    for i, s in enumerate(samples):
      pump(start + s["at"])
      time = now()
      if (
        i + 1 < len(samples)
        and samples[i + 1]["action"] == s["action"]
        and time >= start + samples[i + 1]["at"]
      ):
        continue
      sent.append({"index": i, "time": time})
      if "camera" in s:
        move(s["camera"])
      for change in s.get("states", []):
        view.discarding.set_feature_state(
          mln.FeatureStateSelector(
            source_id="counties",
            feature_id=mln.FeatureIdUintValueVariant(change["id"]),
          ),
          {"growth": change["value"]},
        )
      if "radar" in s:
        view.discarding.set_style_layer_property(
          f"radar-{radar}", "raster-opacity", 0
        )
        radar = s["radar"]
        view.discarding.set_style_layer_property(
          f"radar-{radar}", "raster-opacity", 0.84
        )
      if "opacity" in s:
        view.discarding.set_style_layer_property(
          "observations", "circle-opacity", s["opacity"]
        )
      elif "data" in s:
        view.discarding.set_geo_json_source_data(
          "observations", mln.JsonDocumentTextVariant(json.loads(s["data"]))
        )
    if playback:
      pump(start + plan["duration"] + 1000)
    end = now()
    view.release().result()
    runtime.release().result()
    return {
      "protocol": 1,
      "init": (epoch - created) * 1000,
      "styled": styled,
      **({"full": full} if full is not None else {}),
      "frames": [f for f in frames if f <= end],
      "ready": ready,
      "start": start,
      "end": end,
      "sent": sent,
      "errors": errors,
      "environment": platform.platform()
      + " Python "
      + platform.python_version(),
    }

  cold = run(plan["style"], False)
  if "warmStyle" in plan:
    cold["warm"] = run(plan["warmStyle"], True)
  if "checkpoint" in plan:
    with urllib.request.urlopen(plan["checkpoint"] + "/disposed") as response:
      response.read()
  print(json.dumps(cold))


if __name__ == "__main__":
  main(sys.argv[1])
