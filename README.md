# MapLibre Benchmarks

Compare MapLibre SDKs on the same map, on the same day. One JSON scenario
describes a map and a sequence of actions. Each selected SDK runs a discovery
pass. The runner then repeats the workload against the same frozen set of tiles,
glyphs, sprites and data, served locally.

## Run a comparison

Start with [mise](https://mise.jdx.dev/). A native build also needs a platform
linker and SDK. For example, on Windows use Visual Studio Build Tools with the
C++ workload. Use a machine with working graphics drivers.

```sh
mise trust
mise install
mise run bench -- --list
mise run browser
mise run bench -- --scenario paris --harness 'gl-js,ffi-node'
```

In PowerShell, quote comma-separated arguments. The default runs Paris on GL JS.
The browser task installs Playwright's Chromium. Set `HEADED=1` to see the map.

Build the direct mln-rs driver and Kotlin/JVM app once. This example runs three
rounds in rotating order and adds 35 ms of delay to each map resource response
with a shared 12 Mbps download budget.

```sh
mise run desktop
mise run jvm
mise run bench -- --scenario all --harness 'gl-js,ffi-python,ffi-node,ffi-kotlin,mln-c,mln-rust' --repeat 3 --delay 35 --mbps 12
```

Open `results/<timestamp>/report.md` for the comparison. The adjacent
`report.json` contains the SDK and engine versions, host, network settings, raw
frame and command timestamps, per-resource request log and derived metrics.
Times are milliseconds. With no network options the server responds as soon as
it can. Run on a quiet machine with fixed power and display settings.

## Scenarios

| Workload                                  | Map and input                                           | Actions                                                                       |
| ----------------------------------------- | ------------------------------------------------------- | ----------------------------------------------------------------------------- |
| [Paris](scenarios/paris.json)             | OpenFreeMap Liberty, Eiffel Tower to Île de la Cité     | Pan, zoom out and back in during flight, jump to the Louvre                   |
| [Tokyo](scenarios/tokyo.json)             | OpenFreeMap Bright, central Tokyo                       | Rotate, zoom and pitch while moving through dense labels                      |
| [Earthquakes](scenarios/earthquakes.json) | OpenFreeMap Positron, California, live USGS weekly feed | Reveal earthquake locations in batches, fade the circle layer out and back in |

## Harnesses

| ID         | SDK                              | Underlying engine  | Target              |
| ---------- | -------------------------------- | ------------------ | ------------------- |
| gl-js      | maplibre-gl 6.22.0               | GL JS              | Chromium WebGL view |
| android    | Android 13.8.0                   | MapLibre Native    | Android MapView     |
| ios        | iOS 7.1.0                        | MapLibre Native    | iOS MLNMapView      |
| ffi-node   | Native FFI TypeScript 0.202612.5 | mln-rs at 7c072e8c | Offscreen GPU       |
| ffi-python | Native FFI Python 0.202612.5     | mln-rs at 7c072e8c | Offscreen GPU       |
| ffi-kotlin | Native FFI Kotlin/JVM 0.202612.5 | mln-rs at 7c072e8c | Offscreen GPU       |
| mln-c      | C ABI 0.0.26                     | mln-rs 0.0.26      | Offscreen GPU       |
| mln-rust   | Rust runtime 0.0.26              | mln-rs 0.0.26      | Offscreen GPU       |

The
[FFI release](https://github.com/maplibre/maplibre-native-ffi/tree/v0.202612.5/third_party)
embeds a specific mln-rs revision. Its version number describes the binding. The
C and Rust drivers use the
[same upstream tag](https://github.com/maplibre/mln-rs/tree/v0.0.26). They share
a Rust clock and transport. The C driver makes its map, render and style calls
through the C headers. GL JS follows the package manager's release cooldown.
Day-one releases may take a day to enter the suite.

### Mobile

Build and open the app once, leave it in the foreground, then include its ID in
the same command as other harnesses. The app polls for work and creates a new
map for each capture and measured trial. No SDK or tile server key is needed.

- **Android** requires Android SDK 36 and `ANDROID_HOME`. Run
  `mise run android`. Install the release APK from
  `harnesses/android/13.8.0/build/outputs/apk/release/` on an emulator and open
  MapLibre Bench. This local release build uses the debug signing key. The
  emulator reaches the controller at `http://10.0.2.2:7357`.
- **iOS** requires macOS and Xcode. Run `mise run ios`, open the generated
  `harnesses/ios/7.1.0/MapLibreBench.xcodeproj` and run the release scheme on a
  simulator. It uses `http://127.0.0.1:7357`.
- **Physical devices** need a reachable controller. Pass `--host` with the
  computer's LAN address and optionally `--port`. Set the matching HTTP origin
  using the Android launch intent's `origin` string or the iOS scheme's
  `BENCH_ORIGIN` environment variable. Only use a trusted network. The
  controller defaults to loopback and has no authentication.

```sh
mise run bench -- --scenario tokyo --harness 'android,ios'
```

## Reading results

Start with **load time**, **longest frame gap** and **gaps above 50 ms**. A gap
can be visible even when an average frame rate looks good. Check **sent /
planned** to see if the harness missed updates. A low next-frame time means a
render callback followed a command quickly. A frame already in flight may have
triggered it.

Render events are proxies. Offscreen rendering omits display presentation.
Refresh rate, GPU backend, screen scale, label shaping and the SDK's definition
of a loaded map can change the numbers. Keep comparisons grouped by device and
surface. The suite avoids CPU time and engine-internal counters. See the
[measurement protocol](docs/protocol.md) for definitions, caveats and extension
instructions.

## Development

`mise run test` checks TypeScript and runs the offline tests. `mise run check`
runs formatting and static analysis. `mise run fix` applies fixes.
`mise run schema` regenerates the JSON schemas from TypeSpec. CI checks the
contract and builds the desktop and mobile runners. Live map downloads stay out
of CI.

## License and data

The benchmark code is [BSD-2-Clause](LICENSE). Public basemaps are provided by
[OpenFreeMap](https://openfreemap.org/), using
[OpenMapTiles](https://openmaptiles.org/) and
[© OpenStreetMap contributors](https://www.openstreetmap.org/copyright).
Earthquake data comes from the
[USGS Earthquake Hazards Program](https://earthquake.usgs.gov/earthquakes/feed/v1.0/geojson.php).
Provider terms and attribution requirements apply to map data and imagery. Keep
captures small. A run keeps downloaded data in memory and discards it after the
scenario.
