import { execFileSync } from "node:child_process";

// Both Rust executables should run without the compiler or its private libraries.
export function checkSystemLibraries(file: string) {
  if (process.platform !== "darwin") return;
  const dependencies = execFileSync("/usr/bin/otool", ["-L", file], {
    encoding: "utf8",
  });
  for (const line of dependencies.split("\n").slice(1)) {
    const path = line.trim();
    if (
      path &&
      !path.startsWith("/usr/lib/") &&
      !path.startsWith("/System/Library/")
    )
      throw Error(file + " links a non-system library: " + path);
  }
}
