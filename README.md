# MapLibre Benchmarks

Compare MapLibre SDKs on the same map, on the same day. One JSON scenario
describes a map and a sequence of actions. Each selected SDK runs a discovery
pass. The runner then repeats the workload against the same frozen set of tiles,
glyphs, sprites and data, served locally.

## Run from the desktop

[Download MapLibre Benchmarks](https://github.com/sargunv/maplibre-benchmarks/releases/tag/desktop-v0.1.0)
for Windows x64, Linux x64 or Apple silicon. Choose this computer, an Android
device or a booted iOS Simulator on a Mac. The app launches the SDKs one at a
time, shows live progress and opens the same report as the browser suite. All 13
scenarios are available. Each SDK runs in its own process with its own renderer
version.

See the [desktop guide](docs/desktop.md) for installation, device setup,
on-demand downloads and local builds.

## Run in a browser

[Open the browser suite](https://code.sargunv.dev/maplibre-benchmarks/). Choose
scenes, SDKs, lifecycle, network and rounds. Keep the tab visible while it
captures each workload, then watch the maps replay one at a time. The seven
targets cover GL JS plus JS and Wasm builds of Compose and both Flutter SDKs.
Combinations missing a required capability are listed as unsupported. Use the
desktop app or CLI for transit, property and choropleth because their sources
restrict browser requests.

Select **Open report** to inspect a local `report.json` from any platform. The
report groups comparable surfaces, separates map creation from loading and shows
per-action frame gaps, individual rounds and resource delivery. Select a
reference to compare relative times. Use **Save JSON** for raw data or **Save
HTML** for an interactive file that opens offline. There is no results service
or history. The browser only keeps the current run in memory. Capture contacts
the public map providers. Reports and imported files stay local.

## Run a comparison

Start with [mise](https://mise.jdx.dev/). A native build also needs a platform
linker and SDK. For example, on Windows use Visual Studio Build Tools with the
C++ workload. Use a machine with working graphics drivers.

```sh
mise trust
mise install
mise run bench -- --list
mise run browser
mise run bench -- --scenario navigation --harness 'gl-js,ffi-node'
```

In PowerShell, quote comma-separated arguments. The default runs navigation on
GL JS. The browser task installs Playwright's Chromium. Set `HEADED=1` to see
the map.

Choose a map lifecycle and a network profile independently. Rebuild existing
companions before running the new workloads.

| Mode                    | Work measured                                                                               |
| ----------------------- | ------------------------------------------------------------------------------------------- |
| `--mode cold` (default) | First map in the launched process, including the action sequence                            |
| `--mode warm`           | Cold pass, then recreate the map in the same process with fresh URLs and repeat all actions |
| `--mode cached`         | Same pair, with simulated cache hits for resources served during the first pass             |

`--warm` is an alias for `--mode warm`. Cached responses still travel over
localhost and go through the SDK decoder. Only the artificial delay and transfer
budget are skipped. Use a shaped profile to see the effect. The suite does not
measure native disk-cache performance.

| `--network`       | Delay per response | Shared downlink |
| ----------------- | -----------------: | --------------: |
| `local` (default) |               0 ms |        Uncapped |
| `wifi`            |              12 ms |         50 Mbps |
| `cellular`        |              55 ms |         10 Mbps |
| `constrained`     |             140 ms |          2 Mbps |

These are controlled test settings. `--delay` and `--mbps` override either
value.

```sh
mise run bench -- --mode cached --network cellular --scenario 'navigation,weather' --harness 'gl-js,ffi-node'
```

Build the direct mln-rs driver and Kotlin/JVM app once. This example runs three
rounds in rotating order and adds 35 ms of delay to each map resource response
with a shared 12 Mbps download budget.

```sh
mise run desktop
mise run jvm
mise run bench -- --scenario all --harness 'gl-js,ffi-python,ffi-node,ffi-kotlin,mln-c,mln-rust' --repeat 3 --delay 35 --mbps 12
```

Open `results/<timestamp>/report.html` directly in a browser, or read
`report.md` in the terminal. The adjacent `report.json` contains the SDK and
engine versions, host, network settings, raw frame and command timestamps,
per-resource request log and derived metrics. Times are milliseconds. With no
network options the server responds as soon as it can. Run on a quiet machine
with fixed power and display settings.

### Optional memory profile

```sh
mise run bench -- --scenario skyline --harness 'gl-js,ffi-node' --memory
```

After the timing rounds, the CLI runs a separate first-map replay per captured
harness and scenario. The report shows baseline, loaded, sampled peak and
post-disposal memory in MiB. Compare only like measurement methods on one
device. See [memory profiling](docs/protocol.md#memory-profiling) for the
platform-specific scopes. Rebuild installed companions before profiling. The
hosted browser cannot measure the browser process tree.

## Scenarios

`--scenario all` runs the application suite. The
[design notes](docs/scenarios.md) explain the visual choices, data sources and
capability requirements. Run `mise run bench -- --scenario all --proof` to build
a local GL JS gallery in `results/<timestamp>/index.html`. This separate run
takes one screenshot per action and excludes performance rows.

| Scenario                                    | Application and workload                                                                |
| ------------------------------------------- | --------------------------------------------------------------------------------------- |
| [navigation](scenarios/navigation.json)     | Follow a recorded drive in Kraków with a heading puck and route progress, then fly out  |
| [transit](scenarios/transit.json)           | Interpolate live Boston vehicle positions and zoom in to route labels                   |
| [weather](scenarios/weather.json)           | Play ten Oklahoma radar scans, zoom into the storm and replay                           |
| [property](scenarios/property.json)         | Filter clustered Paris sales, move into a neighbourhood and select an apartment         |
| [choropleth](scenarios/choropleth.json)     | Update population growth for all 254 Texas counties via feature state                   |
| [skyline](scenarios/skyline.json)           | Orbit Midtown Manhattan with height-tinted building extrusions                          |
| [architecture](scenarios/architecture.json) | Repeat that orbit with wall occlusion, ambient light and distance-filtered labels       |
| [outdoor](scenarios/outdoor.json)           | Inspect a recorded hike with DEM-derived contours and kilometre markers                 |
| [terrain](scenarios/terrain.json)           | Orbit the Matterhorn in 3D with aerial imagery, hillshade and colour relief             |
| [globe](scenarios/globe.json)               | Approach Lisbon from the Atlantic through the globe projection transition               |
| [dashboard](scenarios/dashboard.json)       | Hold four harbour maps open, then move all four cameras simultaneously                  |
| [feed](scenarios/feed.json)                 | Scroll through seven coastal city maps, mounting and retiring each card                 |
| [themes](scenarios/themes.json)             | Switch between street, night and aerial styles in Lausanne without resetting the camera |

Every versioned manifest declares capabilities. `--list` prints each harness and
each scenario's requirements. Missing capabilities produce explicit skips before
capture. Preparation and execution failures are invalid trials and set a failing
exit code. The other scenarios continue. If Boston's live feed is stationary,
rerun transit during service hours. The original `paris`, `tokyo` and
`earthquakes` demos remain available by name under [legacy](scenarios/legacy).

## Harnesses

| ID                                            | SDK                              | Underlying engine                 | Target                                |
| --------------------------------------------- | -------------------------------- | --------------------------------- | ------------------------------------- |
| gl-js                                         | maplibre-gl 6.23.0               | GL JS                             | Chromium WebGL view                   |
| android                                       | Android 13.8.0                   | MapLibre Native                   | Android MapView                       |
| ios                                           | iOS 7.1.0                        | MapLibre Native                   | iOS MLNMapView                        |
| compose-android, compose-ios                  | MapLibre Compose 0.22.0          | mln-rs at 7c072e8c                | Android, iOS                          |
| compose-desktop                               | MapLibre Compose 0.22.0          | mln-rs at 7c072e8c                | JVM on Windows, macOS, Linux          |
| compose-macos                                 | MapLibre Compose 0.22.0          | mln-rs at 7c072e8c                | Kotlin/Native on Apple silicon        |
| compose-web-js, compose-web-wasm              | MapLibre Compose 0.22.0          | mln-rs at 7c072e8c                | Kotlin/JS and Kotlin/Wasm in Chromium |
| react-native-android, react-native-ios        | MapLibre React Native 11.5.2     | Native Android 13.6.1, iOS 6.31.0 | Android, iOS                          |
| flutter-android, flutter-ios                  | Flutter maplibre 0.4.1           | Native at 8e144d0e                | Android, iOS                          |
| flutter-windows, flutter-macos, flutter-linux | Flutter maplibre 0.4.1           | Native at 8e144d0e                | Windows, macOS, Linux                 |
| flutter-web, flutter-web-wasm                 | Flutter maplibre 0.4.1           | GL JS 6.23.0                      | Dart JS and Wasm in Chromium          |
| flutter-gl-android, flutter-gl-ios            | Flutter maplibre_gl 0.28.1       | Native Android 13.7.1, iOS 7.0.0  | Android, iOS                          |
| flutter-gl-web, flutter-gl-web-wasm           | Flutter maplibre_gl 0.28.1       | GL JS 6.23.0                      | Dart JS and Wasm in Chromium          |
| ffi-node                                      | Native FFI TypeScript 0.202612.5 | mln-rs at 7c072e8c                | Offscreen GPU                         |
| ffi-python                                    | Native FFI Python 0.202612.5     | mln-rs at 7c072e8c                | Offscreen GPU                         |
| ffi-kotlin                                    | Native FFI Kotlin/JVM 0.202612.5 | mln-rs at 7c072e8c                | Offscreen GPU                         |
| mln-c                                         | C ABI 0.0.26                     | mln-rs 0.0.26                     | Offscreen GPU                         |
| mln-rust                                      | Rust runtime 0.0.26              | mln-rs 0.0.26                     | Offscreen GPU                         |

The
[FFI release](https://github.com/maplibre/maplibre-native-ffi/tree/v0.202612.5/third_party)
embeds a specific mln-rs revision. Its version number describes the binding. The
C and Rust drivers use the
[same upstream tag](https://github.com/maplibre/mln-rs/tree/v0.0.26). They share
a Rust clock and transport. The C driver makes its map, render and style calls
through the C headers. GL JS follows the package manager's release cooldown.
Day-one releases may take a day to enter the suite.

### Web

Compare both Compose builds and both Flutter plugins with standalone GL JS in
the same Chromium release. Each trial starts a fresh browser. The runner serves
app assets locally and blocks external requests.

```sh
mise -E flutter install
mise run browser
mise run hosts -- web
mise run bench -- --scenario all --harness 'gl-js,compose-web-js,compose-web-wasm,flutter-web,flutter-web-wasm,flutter-gl-web,flutter-gl-web-wasm'
```

Append `compose`, `flutter` or `flutter-gl` to the hosts command to build one
SDK. Both Flutter plugins preload the suite's GL JS version. The `-wasm`
variants run the Dart app as WebAssembly with Skwasm. The other Flutter web
variants use JavaScript with CanvasKit. Compose runs mln-rs in both builds.
React Native 11.5.2 supports Android and iOS only.

### Desktop windows

Build on the machine where you'll run the comparison. Use a graphical login with
an active display. Keep the windows visible and at the same scale. Compose uses
JDK 25 from mise. Flutter needs Visual Studio with Desktop development with C++
on Windows, Xcode on Apple silicon macOS 14.3 or later, or Clang, CMake, Ninja,
pkg-config, GTK 3 and epoxy development files on Linux.

```sh
mise -E flutter install
mise run hosts -- desktop

# Windows
mise run bench -- --scenario all --harness 'compose-desktop,flutter-windows'
# macOS
mise run bench -- --scenario all --harness 'compose-desktop,compose-macos,flutter-macos'
# Linux
mise run bench -- --scenario all --harness 'compose-desktop,flutter-linux'
```

Append `compose` or `flutter` to the hosts command to build one SDK. On macOS
the Compose build produces both JVM and Kotlin/Native apps.

### Mobile

Run all five apps in turn on one emulator or simulator. Each gets a fresh
process for capture and each replay. The controller launches apps with `adb` or
`xcrun simctl`. Keep the screen awake and unlocked. No API key is needed.

Install the optional toolchains once for the wrapper apps. The React Native
profile supplies JDK 21 and macOS Ruby. The Flutter profile supplies Flutter
3.50.3 and JDK 21. Use the default profile again to run the commands below.

```sh
mise -E react install
mise -E flutter install
```

For **Android**, set `ANDROID_HOME`, put platform-tools on PATH and install SDK
platforms 36 and 37.2, build tools 36.0.0, NDK 28.2.13676358 and CMake 3.22.1.
Gradle may install additional SDK components. Use an x86_64 or arm64 emulator
and replace `emulator-5554` with its serial from `adb devices`.

```sh
mise run mobile -- android all emulator-5554
mise run bench -- --android emulator-5554 --scenario all --harness 'android,compose-android,react-native-android,flutter-android,flutter-gl-android'
```

For **iOS**, use Apple silicon and Xcode with a booted simulator. Set
`DEVELOPER_DIR` to your Xcode installation's `Contents/Developer` directory if
necessary. Replace `booted` with a UDID from `xcrun simctl list devices` when
several simulators are running.

```sh
mise run mobile -- ios all booted
mise run bench -- --ios booted --scenario all --harness 'ios,compose-ios,react-native-ios,flutter-ios,flutter-gl-ios'
```

**Flutter runs in debug mode on the iOS simulator.** Use these trials for
functional checks. They cannot establish release performance against the other
iOS apps. The Android apps and the other iOS apps use release builds. Android
uses a local debug signing key. Simulator and emulator timing depends on the
host GPU and load.

Replace `all` in the build command with `native`, `compose`, `react-native`,
`flutter` or `flutter-gl` to build just one app. Omit the device argument to
build without installing. The mobile apps use port 7357 at `127.0.0.1`. Rebuild
Android companions after the switch to loopback. The runner sets up
`adb reverse` for the selected phone or emulator. For manual launch, run
`adb reverse tcp:7357 tcp:7357` first. With no device switch on the benchmark
command, leave the selected app open in the foreground to poll for jobs.

#### Standalone native apps

- **Android** requires Android SDK 36 and `ANDROID_HOME`. Run
  `mise run android`. Install the release APK from
  `harnesses/android/13.8.0/build/outputs/apk/release/` on an emulator and open
  MapLibre Bench. This local release build uses the debug signing key. The
  device reaches the controller through `adb reverse`.
- **iOS** requires macOS and Xcode. Run `mise run ios`, open the generated
  `harnesses/ios/7.1.0/MapLibreBench.xcodeproj` and run the release scheme on a
  simulator. It uses `http://127.0.0.1:7357`.
- **Physical devices** running these standalone native apps need a reachable
  controller. Pass `--host` with the computer's LAN address and optionally
  `--port`. Set the matching HTTP origin using the Android launch intent's
  `origin` string or the iOS scheme's `BENCH_ORIGIN` environment variable. Only
  use a trusted network. The controller defaults to loopback and has no
  authentication.

```sh
mise run bench -- --scenario navigation --harness 'android,ios'
```

## Reading results

Read **Map startup** first. Init ends when the harness assigns the scenario
style. Style, first frame, full frame and SDK ready each measure from that
assignment. Total to full adds init to the full frame timestamp. A first frame
can show a partially loaded map. SDK readiness has different meanings across
implementations, especially for web plugins that wait for idle.

For motion, start with **longest frame gap** and **gaps above 50 ms**. A gap can
be visible even when an average frame rate looks good. Check **sent / planned**
to see if the harness missed updates. A low next-frame time means a render
callback followed a command quickly. A frame already in flight may have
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
contract and builds the desktop and native mobile runners. Smoke tests check the
six web wrappers in Chromium and both Linux desktop apps under Xvfb with an
offline point layer. Run CI manually from GitHub Actions to build all eight
mobile wrapper variants too. Regular CI uses no live map downloads.

### Browser build

```sh
mise -E flutter install
mise run hosts -- web
mise run browser
mise run site
mise x -- node test/site.ts
```

Serve `dist/` over HTTPS or localhost with JS module and Wasm MIME types. To
include previews, set `PROOF_DIR` to a GL JS gallery directory before building
the site. The manual **Publish browser suite** workflow generates the previews
from live sources, runs the offline report smoke test under a project subpath
and publishes only `dist/` to GitHub Pages. Captures, galleries and reports stay
out of Git.

## License and data

The benchmark code is [BSD-2-Clause](LICENSE). Public basemaps are provided by
[OpenFreeMap](https://openfreemap.org/), using
[OpenMapTiles](https://openmaptiles.org/) and
[© OpenStreetMap contributors](https://www.openstreetmap.org/copyright). See the
[scenario credits](docs/scenarios.md) for imagery, terrain, transport, property
and population data. Legacy earthquake data comes from the
[USGS Earthquake Hazards Program](https://earthquake.usgs.gov/earthquakes/feed/v1.0/geojson.php).
Provider terms and attribution requirements apply to map data and imagery. Keep
captures small. A run keeps downloaded data in memory and discards it after the
scenario.
