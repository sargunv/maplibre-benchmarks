import { execFileSync } from "node:child_process";
import { dirname, join } from "node:path";

const cargo = (...args: string[]) =>
  execFileSync("cargo", args, {
    encoding: "utf8",
    maxBuffer: 32 * 1024 * 1024,
  });
const target = cargo("version", "--verbose").match(/^host: (.+)$/m)?.[1];
if (!target) throw Error("Unable to find the Rust host target");
const metadata: { packages: { name: string; manifest_path: string }[] } =
  JSON.parse(
    cargo(
      "metadata",
      "--format-version=1",
      "--locked",
      "--filter-platform",
      target,
    ),
  );
const manifest = metadata.packages.find(
  (p) => p.name === "mln-rs-c",
)!.manifest_path;
const include = join(dirname(manifest), "include");
// Mise installs clang and clang-tidy in separate conda environments.
// Point the analyzer at the compiler's own builtin headers.
const resourceDir = execFileSync("clang", ["-print-resource-dir"], {
  encoding: "utf8",
}).trim();
execFileSync(
  "clang-tidy",
  [
    "harnesses/mln/0.0.26/adapter.c",
    ...(process.argv.includes("--fix") ? ["--fix"] : []),
    "--",
    "-std=c2x",
    "-resource-dir",
    resourceDir,
    "-DMLN_STATIC",
    "-isystem",
    include,
  ],
  { stdio: "inherit" },
);
