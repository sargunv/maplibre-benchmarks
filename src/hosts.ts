import { execFileSync } from "node:child_process";

const [target, sdk = "all"] = process.argv.slice(2);
const os =
  process.platform === "win32"
    ? "windows"
    : process.platform === "darwin"
      ? "macos"
      : process.platform;
if (
  !["web", "desktop"].includes(target ?? "") ||
  !["all", "compose", "flutter", "flutter-gl"].includes(sdk) ||
  (sdk === "flutter-gl" && target !== "web")
)
  throw Error(
    "Expected web [all|compose|flutter|flutter-gl] or desktop [all|compose|flutter]",
  );

function run(...args: string[]) {
  execFileSync("mise", args, { stdio: "inherit" });
}

if (sdk === "compose" || sdk === "all") {
  const gradle =
    "harnesses/android/13.8.0/gradlew" +
    (process.platform === "win32" ? ".bat" : "");
  const tasks =
    target === "web"
      ? ["jsBrowserDistribution", "wasmJsBrowserDistribution"]
      : os === "macos"
        ? ["packageDesktop", "packageMac"]
        : ["packageDesktop"];
  run("x", "--", gradle, "-p", "harnesses/compose/0.22.0/hosts", ...tasks);
}
for (const name of target === "web" ? ["flutter", "flutter-gl"] : ["flutter"]) {
  if (sdk === "all" || sdk === name)
    run(
      "-E",
      "flutter",
      "x",
      "--",
      "node",
      "harnesses/flutter/build.mjs",
      name,
      target === "web" ? "web" : os,
    );
}
