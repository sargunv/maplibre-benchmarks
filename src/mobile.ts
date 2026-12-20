import { execFileSync } from "node:child_process";
import {
  copyFileSync,
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  writeFileSync,
  rmSync,
} from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, resolve } from "node:path";

const [platform, name, device] = process.argv.slice(2);
const sdks = ["native", "compose", "react-native", "flutter", "flutter-gl"];
if (
  (platform !== "android" && platform !== "ios") ||
  !name ||
  !(name === "all" || sdks.includes(name))
) {
  throw Error(
    "Expected android|ios native|compose|react-native|flutter|flutter-gl|all [device]",
  );
}
const root = process.cwd();
const android = "harnesses/android/13.8.0";
const ios = "harnesses/ios/7.1.0";
const react = "harnesses/react-native/11.5.2";
const compose = "harnesses/compose/0.22.0";
const gradlew = process.platform === "win32" ? "gradlew.bat" : "gradlew";

function run(command: string, ...args: string[]) {
  execFileSync(command, args, { stdio: "inherit" });
}

function profile(env: string, ...args: string[]) {
  run("mise", "-E", env, "x", "--", ...args);
}

function xcode(
  dir: string,
  scheme: string,
  product: string,
  workspace = false,
) {
  process.chdir(dir);
  const derived = resolve(root, ".work", "ios", product);
  const lock = workspace
    ? scheme + ".xcworkspace/xcshareddata/swiftpm"
    : scheme + ".xcodeproj/project.xcworkspace/xcshareddata/swiftpm";
  if (product !== "compose") {
    mkdirSync(lock, { recursive: true });
    copyFileSync("Package.resolved", lock + "/Package.resolved");
  }
  const args = [
    ...(workspace
      ? ["-workspace", scheme + ".xcworkspace"]
      : ["-project", scheme + ".xcodeproj"]),
    "-scheme",
    scheme,
    "-configuration",
    "Release",
    "-destination",
    "generic/platform=iOS Simulator",
    "-derivedDataPath",
    derived,
    "ARCHS=arm64",
    "CODE_SIGNING_ALLOWED=NO",
    ...(product === "compose"
      ? []
      : ["-onlyUsePackageVersionsFromResolvedFile"]),
    "build",
  ];
  if (workspace) profile("react", "xcodebuild", ...args);
  else run("xcodebuild", ...args);
  return derived + "/Build/Products/Release-iphonesimulator/" + scheme + ".app";
}

function reactAndroid() {
  // Ninja in Android SDK CMake 3.22 rejects generated paths beyond MAX_PATH.
  const temp =
    process.platform === "win32"
      ? mkdtempSync(resolve(homedir(), "mb-"))
      : undefined;
  const project = temp ?? react;
  const apk = "/android/app/build/outputs/apk/release/app-release.apk";
  try {
    if (temp)
      cpSync(react, temp, {
        recursive: true,
        filter: (p) =>
          ![
            "node_modules",
            "build",
            ".cxx",
            ".gradle",
            ".kotlin",
            "ios",
            "local.properties",
          ].includes(basename(p)),
      });
    profile("react", "pnpm", "-C", project, "install", "--frozen-lockfile");
    // A persistent Gradle daemon can hold a Windows lock on classes.dex.
    profile(
      "react",
      project + "/android/" + gradlew,
      "-I",
      resolve(project, "android/foojay.gradle"),
      "-p",
      project + "/android",
      ...(temp ? ["--no-daemon"] : []),
      ":app:assembleRelease",
    );
    if (temp) {
      mkdirSync(dirname(react + apk), { recursive: true });
      copyFileSync(project + apk, react + apk);
    }
    return react + apk;
  } finally {
    if (temp) {
      try {
        rmSync(temp, {
          recursive: true,
          force: true,
          maxRetries: 5,
          retryDelay: 400,
        });
      } catch (error) {
        console.warn(
          "Could not clean React Native build directory",
          temp,
          error,
        );
      }
    }
  }
}

function build(sdk: string) {
  if (sdk === "flutter" || sdk === "flutter-gl") {
    profile("flutter", "node", "harnesses/flutter/build.mjs", sdk, platform!);
    return (
      ".work/" +
      (sdk === "flutter" ? "benchmodern" : "benchclassic") +
      "/build/" +
      (platform === "android"
        ? "app/outputs/flutter-apk/app-release.apk"
        : "ios/iphonesimulator/Runner.app")
    );
  }
  if (sdk === "react-native") {
    if (platform === "android") return reactAndroid();
    profile("react", "pnpm", "-C", react, "install", "--frozen-lockfile");
    process.chdir(react);
    process.env.BUNDLE_FROZEN = "true";
    profile("react", "bundle", "install");
    run(
      "pnpm",
      "exec",
      "react-native",
      "bundle",
      "--platform",
      "ios",
      "--dev",
      "false",
      "--entry-file",
      "index.js",
      "--bundle-output",
      "ios/main.jsbundle",
      "--assets-dest",
      "ios",
    );
    process.chdir("ios");
    run("xcodegen", "generate");
    // The three generated prebuilt podspecs include local artifact paths.
    // Keep the runner's exact podspec checksums pinned in deployment mode.
    if (process.env.GITHUB_ACTIONS === "true") {
      const file = "Podfile.lock";
      writeFileSync(
        file,
        readFileSync(file, "utf8")
          .replace(
            "f60a15c456fdd67c7606b291d1a2ee14d88a101f",
            "53ce2f5e7165356130e242682bd10e498b1cb693",
          )
          .replace(
            "7912177cc6b985afa52e52a4f28d9131d10fe820",
            "80f03c2fa6676533c25cac7026ed9cf70304de84",
          )
          .replace(
            "84df47b700f93f045380c71df036b722d03c2741",
            "951381fbab941b9372eb1084f284f2f37c775b80",
          ),
      );
    }
    profile("react", "bundle", "exec", "pod", "install", "--deployment");
    return xcode(".", "MapBench", sdk, true);
  }
  if (platform === "android") {
    const dir = sdk === "native" ? android : compose;
    run(
      "mise",
      "x",
      "--",
      android + "/" + gradlew,
      "-p",
      dir,
      sdk === "native" ? "assembleRelease" : ":app:assembleRelease",
    );
    return sdk === "native"
      ? dir + "/build/outputs/apk/release/MapLibreBench-release.apk"
      : dir + "/app/build/outputs/apk/release/app-release.apk";
  }
  if (sdk === "compose") {
    run(
      android + "/gradlew",
      "-p",
      compose,
      ":shared:linkReleaseFrameworkIosSimulatorArm64",
    );
    run("xcodegen", "generate", "--spec", compose + "/ios/project.yml");
    return xcode(compose + "/ios", "MapBench", sdk);
  }
  run("xcodegen", "generate", "--spec", ios + "/project.yml");
  return xcode(ios, "MapLibreBench", sdk);
}

for (const sdk of name === "all" ? sdks : [name]) {
  const app = build(sdk);
  process.chdir(root);
  console.log("Built", app);
  if (process.env.PACK_MOBILE) {
    const folder = ".work/packages/" + platform + "-" + sdk;
    mkdirSync(folder, { recursive: true });
    cpSync(
      app,
      folder + (platform === "android" ? "/bench.apk" : "/Bench.app"),
      { recursive: true },
    );
    run("tar", "-czf", folder + ".tar.gz", "-C", folder, ".");
  }
  if (device) {
    if (platform === "android") run("adb", "-s", device, "install", "-r", app);
    else run("xcrun", "simctl", "install", device, app);
  }
}
