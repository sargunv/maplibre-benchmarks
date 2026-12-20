# Desktop controller

[Download the portable app](https://github.com/sargunv/maplibre-benchmarks/releases/tag/desktop-v0.1.0)
and extract the entire archive. The app is unsigned and has no installer or
automatic updater. Verify the archive against the release checksums before
opening it. Your OS may ask you to approve an unrecognized developer.

| System                 | Launch                    | Requirements                                                                    |
| ---------------------- | ------------------------- | ------------------------------------------------------------------------------- |
| Windows x64            | `maplibre-benchmarks.exe` | WebView2 Runtime and current graphics drivers                                   |
| macOS on Apple silicon | `MapLibre Benchmarks.app` | A logged-in graphical session                                                   |
| Linux x64              | `./maplibre-benchmarks`   | Recent glibc, GTK 3, WebKitGTK 4.1, working GPU drivers and a graphical session |

Keep the adjacent `runtime` directory with the Windows or Linux executable. On
Linux, Chromium and the independent harnesses may need additional graphics, font
or accessibility libraries. Use a current desktop distribution. The app uses the
system `tar` command to unpack packages.

## First comparison

1. Leave **Run on** set to this computer and **Surface** set to **Desktop
   windows**. Choose **City skyline**, Flutter maplibre and Compose JVM.
2. Leave the first-map lifecycle, local network and one round selected. Start
   the run. You can also use **Download selected packages** before starting.
3. Keep the new map windows visible. The controller shows the current harness,
   resources captured, action and trial count. Each window closes when its
   harness finishes. **Stop run** cancels the active run.
4. In the report, pick a reference SDK. Check time to a complete map, frame gaps
   during each pan and the resource counts. Inspect invalid trials and
   unsupported combinations before drawing conclusions. Try additional rounds
   and the warm or cached lifecycle for a more detailed comparison.

The same controls work with all [13 scenarios](scenarios.md). Desktop capture
can access sources that restrict requests from the hosted browser suite. Capture
requires an internet connection and contacts the public providers. The runner
freezes the combined resource set before measuring each scenario. A missing
resource invalidates the trial. Network profiles shape local replay. Package
installation, live capture and app startup are outside the map timings.

Choose **Chromium** for GL JS and the web wrappers. **Show Chromium windows**
controls whether the browser is visible. **Offscreen** runs the C, Rust and FFI
drivers without a window. **All host harnesses** lets you schedule more than one
surface. The report keeps window, browser and offscreen results separate. See
the [SDK and engine matrix](../README.md#harnesses).

**Profile memory in a separate pass** adds a replay after timing. Compare memory
only within a measurement method. See the [protocol](protocol.md) for metric
definitions. **Save JSON** keeps the raw report for **Open report** on desktop
or web. **Save HTML** creates a standalone interactive report for offline
viewing. Save before starting a new run or quitting. There is no results service
or history. Reports can contain host and device identifiers.

## Run on a device

Choose one target per run. Leave port 7357 free on the computer. The CLI and
desktop app cannot run benchmarks on that port at the same time.

- **Android** requires Android SDK Platform Tools. Put `adb` on PATH or set
  `ANDROID_HOME`. Boot an emulator or connect a phone with USB debugging
  authorized. The runner sets up `adb reverse tcp:7357 tcp:7357` for its
  loopback connection.
- **iOS** requires a Mac with Xcode and a booted iOS Simulator. If necessary,
  select Xcode under Settings → Locations → Command Line Tools, or launch the
  executable with `DEVELOPER_DIR` pointing to Xcode's `Contents/Developer`.
  Physical iPhones are outside this controller's supported targets.

Use **Refresh devices**, select the target, select SDKs and choose **Install
selected apps**. The controller installs the benchmark apps on that device and
launches them in turn. Keep it unlocked and the app in the foreground. Installed
status checks the app identifier. Reinstall from the selected release to ensure
the versions match the manifests. Android packages use test keys. Android may
reject an update signed by a different key. The controller never uninstalls an
app to resolve that conflict. Removing an old app yourself will erase its local
data.

Both Flutter plugins use debug builds on iOS Simulator. Use them for functional
checks only. The other iOS builds and Android builds are release builds.
Emulator and simulator timings depend on host load and graphics support.

## Packages and local builds

The Tauri shell starts a bundled Node process for each operation. It uses the
same TypeScript runner as the CLI. Map SDKs run in separate processes, so their
native libraries can differ. The shell displays the shared React controls and
report. Map windows, browser pages and mobile views belong to their harnesses.

The app bundles GL JS, the Node FFI driver, Node and uv. It downloads the
[versioned packages](https://github.com/sargunv/maplibre-benchmarks/releases/tag/harnesses-v0.1.0)
as needed. There is one desktop package per host architecture including a Java
runtime, one web package and one package per mobile app. Downloads are checked
against the SHA-256 values in [the package index](../desktop/packages.json)
before unpacking. The cache is under the system's local app data directory for
`dev.sargunv.mapbench.controller`, partitioned by release. Playwright installs
Chromium when needed. Host memory profiling and Python FFI use uv to provision
managed Python and locked dependencies. These tools can maintain their own
caches. Package checksums apply to executable distribution. Live map data is
captured anew for each comparison.

To run a change in a trusted checkout, follow the
[platform build instructions](../README.md#harnesses), then choose **Use local
builds** and pick the repository root. This executes programs from that checkout
with your permissions. Build missing targets or install local mobile apps with
`mise run mobile`, then refresh. Make sure the required tools are on the app's
PATH. The checkout supplies the manifests and scenario files. The controller
still uses its bundled protocol and scenario picker, so rebuild it for changes
to those. **Use releases** switches back to the packaged harnesses.

## Build and release

Install the [Tauri prerequisites](https://v2.tauri.app/start/prerequisites/) for
the host, then run the following from the root.

```sh
mise trust
mise install
mise run controller
mise run package-controller
```

The first build produces the executable under `desktop/target/release`. The
packaging task tests discovery and an unsupported scenario, opens the actual app
with `--smoke-test`, waits for the UI to report the inventory and writes a
portable archive to `.work/distribution`. Set `LIVE_DESKTOP=1` to include a live
Node FFI skyline trial. For Linux CI use Xvfb.

For a new set of harness versions, run the **Build harness packages** workflow
and download its artifacts into an empty `.work/published` directory with
`gh run download RUN_ID --dir .work/published`. Include `previews.tar.gz` with
the 13 unmeasured PNGs at the archive root. Generate these with
`mise run bench -- --scenario all --proof` and use the screenshot names in
[the catalog builder](../src/site/build.ts). Keep traces, map data and reports
out of the packages. Run `mise x -- node src/desktop/checksums.ts X.Y.Z` and
publish the archives as GitHub release `harnesses-vX.Y.Z` before committing the
index. The **Desktop controller** workflow uses that index to build and smoke
test all three distributions. Verify the archives and publish them together with
their checksums as `desktop-vX.Y.Z`.
