// Generate the two thin platform shells with the pinned Flutter SDK.
import { execFileSync } from "node:child_process";
import {
  cpSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
  copyFileSync,
} from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const [sdk, platform, mode = platform === "ios" ? "simulator" : "release"] =
  process.argv.slice(2);
if (
  !["flutter", "flutter-gl"].includes(sdk) ||
  !["android", "ios"].includes(platform) ||
  !["simulator", "release", "profile"].includes(mode)
)
  throw Error(
    "Expected flutter|flutter-gl android|ios [release|profile|simulator]",
  );
const classic = sdk === "flutter-gl";
const project = classic ? "benchclassic" : "benchmodern";
const source = resolve("harnesses", sdk, classic ? "0.28.1" : "0.4.1");
const cwd = resolve(".work", project);
mkdirSync(cwd, { recursive: true });
const read = (path) => readFileSync(resolve(cwd, path), "utf8");
const write = (path, text) => writeFileSync(resolve(cwd, path), text);
function patch(path, match, replacement) {
  const body = read(path);
  if (!body.includes(match)) throw Error("Unexpected template in " + path);
  write(path, body.replace(match, replacement));
}
function flutter(...args) {
  // mise handles the Windows batch entry point without invoking a shell here.
  const windows = process.platform === "win32";
  execFileSync(
    windows ? "mise" : "flutter",
    windows ? ["-E", "flutter", "x", "--", "flutter", ...args] : args,
    {
      cwd,
      stdio: "inherit",
    },
  );
}
flutter(
  "create",
  "--no-pub",
  "--overwrite",
  "--platforms=android,ios",
  "--org",
  "dev.sargunv.mapbench",
  "--project-name",
  project,
  ".",
);
for (const file of ["pubspec.yaml", "pubspec.lock"])
  copyFileSync(resolve(source, file), resolve(cwd, file));
copyFileSync(resolve(source, "adapter.dart"), resolve(cwd, "lib/adapter.dart"));
copyFileSync(
  resolve("harnesses/flutter/main.dart"),
  resolve(cwd, "lib/main.dart"),
);
flutter("pub", "get", "--enforce-lockfile");
if (classic) {
  // The public Dart API lacks render callbacks. Instrument a private copy only.
  const config = JSON.parse(read(".dart_tool/package_config.json"));
  const plugin = config.packages.find((p) => p.name === "maplibre_gl");
  cpSync(fileURLToPath(plugin.rootUri), resolve(cwd, "instrumented"), {
    recursive: true,
  });
  patch(
    "instrumented/android/src/main/java/org/maplibre/maplibregl/MapLibreMapController.java",
    "mapView.addOnDidBecomeIdleListener(this);",
    `mapView.addOnDidBecomeIdleListener(this);
    io.flutter.plugin.common.MethodChannel events =
        new io.flutter.plugin.common.MethodChannel(messenger, "mapbench/events");
    mapView.addOnDidFinishRenderingFrameListener((MapView.OnDidFinishRenderingFrameListener)
        (fully, encoding, rendering) -> events.invokeMethod("frame", null));
    mapView.addOnDidFinishLoadingMapListener(() -> events.invokeMethod("ready", null));`,
  );
  patch(
    "instrumented/ios/maplibre_gl/Sources/maplibre_gl/MapLibreMapController.swift",
    "func mapViewDidBecomeIdle(_: MLNMapView)",
    `private lazy var benchEvents =
        FlutterMethodChannel(name: "mapbench/events", binaryMessenger: binaryMessenger)

    func mapViewDidFinishRenderingFrame(_ mapView: MLNMapView, fullyRendered: Bool) {
        benchEvents.invokeMethod("frame", arguments: nil)
    }

    func mapViewDidFinishLoadingMap(_ mapView: MLNMapView) {
        benchEvents.invokeMethod("ready", arguments: nil)
    }

    func mapViewDidBecomeIdle(_: MLNMapView)`,
  );
  write(
    "pubspec.yaml",
    read("pubspec.yaml") +
      "\ndependency_overrides:\n  maplibre_gl:\n    path: instrumented\n",
  );
  flutter("pub", "get", "--offline");
}
flutter("analyze", "--no-pub", "lib");
if (platform === "android") {
  patch(
    "android/app/src/main/AndroidManifest.xml",
    "<application",
    `<uses-permission android:name="android.permission.INTERNET" />
    <application android:usesCleartextTraffic="true"`,
  );
  flutter("build", "apk", "--no-pub", "--" + mode);
} else {
  // Dart native asset hooks inherit PATH but strip DEVELOPER_DIR. Pass the
  // selected SDK through to xcrun without changing the system xcode-select.
  const developer = process.env.DEVELOPER_DIR;
  if (developer) {
    mkdirSync(resolve(cwd, "tools"), { recursive: true });
    writeFileSync(
      resolve(cwd, "tools/xcrun"),
      "#!/bin/sh\nexport DEVELOPER_DIR='" +
        developer.replaceAll("'", "'\\''") +
        '\'\nexec /usr/bin/xcrun "$@"\n',
      { mode: 0o755 },
    );
    process.env.PATH = resolve(cwd, "tools") + ":" + process.env.PATH;
  }
  patch(
    "ios/Runner/Info.plist",
    "<dict>",
    `<dict>
  <key>NSAppTransportSecurity</key><dict><key>NSAllowsLocalNetworking</key><true/></dict>`,
  );
  const pbx = "ios/Runner.xcodeproj/project.pbxproj";
  write(
    pbx,
    read(pbx)
      .replaceAll(
        /IPHONEOS_DEPLOYMENT_TARGET = [\d.]+;/g,
        "IPHONEOS_DEPLOYMENT_TARGET = 16.0;",
      )
      .replaceAll(
        "buildSettings = {",
        'buildSettings = {\n\t\t\t\t"EXCLUDED_ARCHS[sdk=iphonesimulator*]" = x86_64;',
      ),
  );
  flutter(
    "build",
    "ios",
    "--no-pub",
    ...(mode === "simulator"
      ? ["--simulator", "--debug"]
      : ["--" + mode, "--no-codesign"]),
  );
}
