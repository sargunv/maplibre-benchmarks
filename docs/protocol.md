# Protocol 1

[TypeSpec](../contract/main.tsp) defines the [JSON contracts](../schema). The
controller validates each manifest, scenario, generated job and returned trace.
Camera angles are degrees, with clockwise bearing from north and pitch from
vertical. Times and durations use milliseconds. The logical viewport is 360
× 540. CLI web and offscreen drivers use scale 1. Desktop windows and mobile
views use the display density recorded in the trace. Use a screen that fits the
entire viewport.

## Author a workload

Copy [Skyline](../scenarios/skyline.json) to a new file under `scenarios/` and
use the filename stem with `--scenario`. Supply an OpenFreeMap v8 style with XYZ
vector or raster tiles, one sprite URL and a glyph template. The controller
resolves TileJSON before measurement. Add a provider in
[resources.ts](../src/resources.ts) with rewrite and offline tests before using
a different URL format. See [scenario designs](scenarios.md) for data formats.
Omitting `scene` allows a camera-only scenario or a legacy point GeoJSON
FeatureCollection.

Each action occupies its entire `duration`. The compiler produces timestamps
relative to the start of the action sequence. The first sample is due at the
beginning of the action and the final value is held for the last interval.

| Action   | Meaning                                                                                                                                                                                                      |
| -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| pan      | Linearly interpolate all five camera values to `to` at 60 updates per second. Use short local routes away from the date line.                                                                                |
| fly      | Smoothstep the camera to `to`, subtracting a half sine wave of amplitude 1.7 from zoom. This shared flight path avoids SDK-specific easing and timing.                                                       |
| jump     | Apply `to` once and hold for the rest of the action.                                                                                                                                                         |
| reveal   | Starting with an empty GeoJSON source, send increasing fractions of the reversed point feed at 10 Hz. The USGS feed is newest first. Use the most recent week's locations, dropping altitude and attributes. |
| opacity  | Change `circle-opacity` on the observations layer from the previous value to `to` at 60 Hz. Initial opacity is 1.                                                                                            |
| follow   | Resample the route by distance. Send camera and GeoJSON together at 60 Hz.                                                                                                                                   |
| vehicles | Interpolate matched positions and headings at 5 Hz.                                                                                                                                                          |
| years    | Apply nine county feature-state batches from 2011 to 2019.                                                                                                                                                   |
| radar    | Step through the specified image sources in order, toggling raster opacity.                                                                                                                                  |
| listings | Replace the GeoJSON with sales below the price ceiling and optionally select the nearest.                                                                                                                    |
| survey   | Interpolate all four cameras at 60 Hz.                                                                                                                                                                       |
| scroll   | Advance the feed in card heights at 60 Hz. Mount each intersecting card and dispose each departing one.                                                                                                      |
| hold     | Leave all views in place for the observation window.                                                                                                                                                         |
| switch   | Replace the current style with a named variant at the beginning of the window.                                                                                                                               |

Built-in style transitions are disabled for these scripted updates. The job
contains camera states, numeric opacities, GeoJSON strings, feature states,
radar indices, style names and optional multi-map commands. GeoJSON decoding by
the binding is part of the workload. The coordinator prepares data once and
transfers the job before starting the clock. A scene declares its purpose in
`scene.kind`. The compiler derives requirements and validates compatible
actions. Every harness declares `capabilities` for that SDK version and target.
Missing capabilities yield a skipped row and no trial. A driver must implement
all fields of each dispatched sample.

## Serve resources

1. Fetch the style and metadata. Resolve source templates and replace external
   tile, DEM, image, glyph and sprite locations with trial-local URLs. Choose
   the first template of equivalent hosts. Use a new URL prefix for every map to
   avoid reusing SDK HTTP caches.
2. Run each selected harness once without shaping. Cache the union of actual
   requests by upstream URL. Concurrent requests for a resource share a
   download. A failed capture invalidates that harness for the scenario.
3. Freeze the in-memory cache. A new URL invalidates the attempt. No measured
   resource request can fall back to the upstream network. This can catch a
   transient tile or glyph that a fast camera pass skipped during discovery.
   After that attempt ends, the runner fetches just the missing URLs and retries
   with a fresh map, at most twice. The report lists discarded attempts. Only a
   complete frozen replay contributes metrics.
4. Replay serially, rotating the first harness each round. Delay every style,
   tile, image, sprite and glyph response by `--delay`, then reserve its payload
   on one shared FIFO link. Transfer time is decoded bytes × 8 / (Mbps × 1000)
   milliseconds. Zero means uncapped. The model delivers whole responses,
   without packet loss, TCP startup, compression or jitter. It leaves control
   traffic untouched. OS scheduling and device transport still add latency.

## Implement a harness

Add a version directory under `harnesses/<sdk>/` with a file ending in
`harness.json`. Give every runnable variant a unique ID, for example
`gl-js-6.22`. Include protocol, SDK, engine, both versions and surface. Keep
older directories when adding releases. Pin each variant to its own artifact and
keep the appropriate package or build lock. Update the module route when serving
another GL JS distribution. Use a distinct binary path for a second compiled
version.

Choose one transport. Paths can use `$dir` for the manifest directory and
`$arch` for the controller architecture. A trial has its action duration plus 90
seconds to finish, plus another 90 seconds when measuring a second map.

- `command` starts a child without a shell. The runner appends a local job URL
  and reads one JSON trace from the final line of stdout. Send diagnostics to
  stderr.
- `launch` starts a desktop window with the job URL as the last argument and in
  `BENCH_JOB`. Set `platform` to `desktop` for a portable command, or `windows`,
  `macos` or `linux` for a host-specific build.
- `webRoot` names a production build directory containing `index.html`. Set
  `platform` to `web`. Chromium receives the job URL in the `job` query
  parameter. Set `webTarget` to `js` or `wasm` to pass the build choice in
  `target`. App assets load from the controller origin outside the simulated
  network. All browser drivers use the same request interception, cross-origin
  isolation and viewport. Service workers and external requests are blocked.
- Mobile companions poll `GET /next/<id>` until it returns a job instead of 204.

Desktop, web and mobile apps POST their trace to `trace` relative to the job's
style URL. The controller closes the desktop process or browser after each
trial.

Mobile manifests specify `platform` and `appId`. The optional `--android` serial
and `--ios` simulator UDID select which installed app to launch for each trial.
The controller accepts no job claims while it switches apps. React Native sets
`sdkOverlay` because its declarative API owns the observations source and
layers. For a scene it receives the serialized layer list and source options in
`job.overlay`. For the legacy point workload it uses the original radius-4
orange circle. Other clients receive these layers in the local style document.

Start a monotonic timer before creating the map. Record `init` when assigning
the scenario style and use that assignment as zero for every other timestamp.
Record `styled` on the first matching style callback, append post-style frame
times to `frames` and store the first complete frame's exact timestamp in `full`
if available. Exclude placeholder style events. Record the first map load
completion, wait 500 ms and record the actual sequence start. Dispatch each due
sample, skipping superseded samples within the same action and always delivering
the endpoint. Record each dispatched index and time. Continue observing for one
second after the final action. The offscreen drivers request changed frames at
60 Hz. Only completed map frame events enter the trace. Return errors even when
some frames rendered.

## First and second maps

App launch, SDK imports and downloading the job precede measurement. A cold map
is the first in a fresh process or browser. Pass an Android serial or simulator
UDID to get a fresh mobile process. A manually opened companion can already be
warm. OS and driver caches can survive process restarts.

The default mode runs a single full sequence. In `warm` and `cached` modes the
job carries `warmStyle` and `repeatActions: true`. Dispose the first map or
group. Recreate it in the same process, page or app with a separate clock, fresh
local URLs and the original cameras. Repeat all actions after the usual settling
period. Return the entire second pass under `warm`. The reader also accepts
older startup-only jobs without `repeatActions`. Either pass can invalidate the
pair.

Both passes use the same network settings. In `cached` mode only, the second
pass bypasses artificial shaping for paths served in the first pass. An unseen
resource still crosses the simulated link. All responses use `no-store`. This
models transfer savings while retaining request, decode and rendering work. It
does not prime an SDK's own HTTP cache.

`requests` and `warmResources.requests` each span one complete pass. A served
cache hit carries `cached: true`. Resource timestamps use the controller's
clock, separate from the client clocks.

## Multiple maps and switches

A dashboard starts four 180 × 270 maps. The feed starts two 360 × 270 maps and
can have a third partially visible. The first view supplies top-level frame
times. Ready waits for all initial views. Each entry of `views` logs mount,
first and full callbacks, all frame timestamps and removal on the pass clock.
Initial views use the shared style assignment as mount zero. Later mounts
include creation. Report per-view gaps during a survey, and time to first and
full frame relative to mount. A card can leave before it reaches full. A missing
first frame, missing card, or early dashboard disposal invalidates the pass.

Use the per-view table for scroll workloads. The offscreen driver creates and
releases real independent map targets at the same viewport boundaries. It omits
UI scrolling and composition. Frame streams from several maps are never added
into an FPS figure.

A style switch preserves the map instance and camera. Ignore frames until the
replacement style parses. Log the first complete frame against the dispatch
index in `switches`. Missing the completion window invalidates the trial.
`switchMs` includes fetch, parse and rendering.

## Interpret a trace

- **Init** measures map creation through assignment of the scenario style.
  Compose waits for a complete frame of an empty inline style. Flutter and React
  Native wait for their empty style's load signal before changing the style
  property. GL JS and the native apps assign the style once the map is
  available. Offscreen drivers include runtime creation and target attachment.
  Deferred setup can continue after assignment.
- **Style** ends at the SDK's style-loaded event. This can include scheduling,
  parsing and callback delivery. **First frame** ends at the first subsequent
  map render callback, even with partial geometry.
- **Full frame** uses the first post-style callback with the SDK's full flag.
  For GL JS and both Flutter web plugins, the map must report `loaded()` and
  `areTilesLoaded()` at render time. A missing signal before the action sequence
  yields null. This is the renderer's assessment of completeness. **Total to
  full** adds init to full frame. These events do not establish when pixels
  reached the display.
- **SDK ready** records the map load callback used for action scheduling.
  Compose uses its first full frame. Both Flutter web plugins use idle for style
  changes. Ready can be later or earlier than the full frame. The 500 ms
  settling period is excluded from all startup measurements. Older traces can
  omit the new fields and include wrapper setup in ready.
- **Next frame** measures the first command of an action to the following render
  event in that window, including the tail for the last action. A missing event
  yields null. This is a responsiveness proxy. It cannot identify the particular
  frame that presented a change or measure touch-to-photon latency.
- **Cadence** uses half-open action windows, including the gap from the start to
  the first callback and from the last callback to the end. Percentiles use
  nearest rank. Count each 1/60-second interval containing a callback once. A
  120 Hz display can fill a slot only once. Boundary phase still matters. Jump
  holds and 10 Hz data updates intentionally omit cadence.
- **Dispatch lag** is actual minus scheduled time for delivered samples. Compare
  it with omitted samples and frame gaps. The binding's timer, scheduler and
  event-delivery costs affect all three.
- **Tile serve p95** measures request arrival through response scheduling on the
  local server for served tiles. The log is frozen when the harness returns. A
  connection closed before the response is cancelled. Transfers still in
  progress are pending. Neither contributes to served bytes or latency.
  Bandwidth already reserved on the FIFO link stays reserved on cancellation.
  Rendering, parsing and presentation are outside that interval. Use load time
  to interpret the visible effect of delayed resources.
- **Invalid trials** carry an error and produce no summary. Traces with missing
  endpoints, reversed clocks, SDK errors, zero tiles or resource misses cannot
  silently appear as fast results. The process exits nonzero.

No synthetic overall score is computed. Repeat on the same host and inspect
individual rounds, including their order, before drawing conclusions. Results
from different runs can use different upstream styles and data.

## Browser replay and reports

A Pages run uses a fresh same-origin iframe per trial. The process, browser
caches, GPU resources and shader cache may be shared across frames. The report
records the browser's device pixel ratio and cross-origin isolation. Compare
within one run. The CLI launches its own Chromium with different isolation,
display and process settings. Threaded Wasm requiring cross-origin isolation
cannot run on the hosted site.

The controlling tab prepares the scene and discovers the union of map resources
across the selected harnesses. A scoped service worker routes requests by tab
and trial to the in-memory replay store. The iframe's content security policy
limits connections to local assets and data. Only map resource requests go
through the simulated link. App and SDK files are static site assets. Browser
tile timing ends at dispatch to the service worker and excludes delivery to the
renderer. Cached mode skips shaping on second-map requests for paths served on
the first map. The worker never fetches missing tiles. A miss invalidates the
attempt. After removing the iframe, the controller can fetch missing resources
and retry twice. Hiding the tab invalidates an active trial. Keep the tab
foregrounded and avoid other activity during comparison.

The interactive report uses a single JSON document. A negative delta means a
shorter time relative to the selected reference in that round. The variation
plot uses the median of available full-frame times across rounds. The timeline
assigns each frame gap to the 100 ms interval where it starts. The first view
supplies the main timeline for a multi-map scene. Inspect map lifetimes and
per-view survey gaps as well. HTML exports embed the data and viewer, with no
external requests. An exported report can include host information, user agent,
timestamps and resource paths. Review it before sharing.

## Memory profiling

`--memory` adds one first-map replay after the timing rounds for each scenario
using the same frozen resources and network profile. The controller holds job
delivery or map creation for the baseline. After the ready event and settling
interval, the harness awaits the loaded sample before dispatching any actions.
The sampler waits 300 ms between periodic probes. Peak includes the baseline and
loaded samples and ends at teardown. The controller samples again one second
after the harness signals disposal, before it exits. JSON stores bytes. The HTML
deltas use baseline as zero. No profiling pass contributes timing rows. If
sampling fails, the profile records the error, the CLI exits nonzero and
measured timing rows remain available.

| Target                | Measurement boundary                                                            |
| --------------------- | ------------------------------------------------------------------------------- |
| CLI web               | Dedicated Chromium process tree, excluding the Playwright driver                |
| Desktop and offscreen | Harness process and descendants, including language runtime and launcher        |
| Android               | Package PSS from `adb shell dumpsys meminfo` on the selected `--android` device |
| iOS Simulator         | Physical footprint from `vmmap -summary` for the app launched by `--ios`        |

Process trees use unique set size (USS) via psutil on Linux and Windows and the
sum of current physical footprints via libproc on macOS. USS excludes shared
resident pages. Android PSS apportions shared pages. Apple's physical footprint
uses OS memory accounting. Keep these methods separate. Browser pages lack
access to process metrics, so use the CLI for memory comparisons.

These are application-level samples. They include runtime initialization, SDK
caches and other live allocations. Sampling can miss brief peaks and does not
provide a complete GPU allocation count. No garbage collection is forced. Memory
remaining after disposal alone cannot establish a leak.

## Browser diagnostics

Set `BENCH_PROFILE=1` for a separate diagnostic run. Chromium logs resource
timings, long main-thread tasks, program links and selected WebGL2 calls taking
at least 5 ms to stderr. Timestamps use the page time origin. A slow synchronous
GL query can include waiting for earlier GPU work. Instrumentation changes
timings, so leave it off for comparisons.

## Wrapper measurement details

React Native 0.85.3 reports both partial and fully rendered map callbacks to
JavaScript. Compose collects map events in Kotlin. Flutter `maplibre` reports
render events to Dart. Flutter `maplibre_gl` exposes no Dart frame event in
0.28.1. On mobile the [build script](../harnesses/flutter/build.mjs) copies the
locked plugin into the generated app and forwards native frame and load
callbacks through a Flutter MethodChannel. It leaves the package cache
untouched. Event delivery across these boundaries contributes latency. UI
refresh ticks only pace commands and never count as rendered map frames.

On web, both Flutter plugins use the same local GL JS module as the standalone
driver. The loader selects exactly one Dart build so a Wasm trial cannot fall
back to JavaScript. For `maplibre_gl` the
[page](../harnesses/flutter/index.html) subscribes to the plugin map's render
and load events and forwards them to Dart. The plugin still handles all camera
and style updates. Compose's JS and Wasm builds use the same Kotlin event
collector as its native and JVM targets.

Compose embeds
[FFI 0.202612.5](https://github.com/maplibre/maplibre-native-ffi/tree/v0.202612.5/third_party)
and Flutter `maplibre` on mobile and desktop embeds
[FFI 0.202611.0](https://github.com/maplibre/maplibre-native-ffi/tree/v0.202611.0/third_party).
These releases use different renderers. SDK comparisons include the renderer,
graphics backend and integration costs together. Check the report's engine
revision, surface and environment before interpreting gaps.
