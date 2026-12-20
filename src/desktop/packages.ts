import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import {
  createWriteStream,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
} from "node:fs";
import { resolve, join } from "node:path";
import { pipeline } from "node:stream/promises";
import { promisify } from "node:util";

export const exec = promisify(execFile);
export const index: { version: string; sha256: Record<string, string> } =
  JSON.parse(
    readFileSync(
      new URL(
        import.meta.url.endsWith(".ts")
          ? "../../desktop/packages.json"
          : "packages.json",
        import.meta.url,
      ),
      "utf8",
    ),
  );
const cache = resolve(
  process.env.BENCH_HOME ?? ".work/controller-cache",
  index.version,
);
export const folder = (key: string) => join(cache, key);
export async function install(
  key: string,
  signal: AbortSignal,
  notify: (s: string) => void,
) {
  const target = folder(key);
  if (existsSync(target)) return;
  const digest = index.sha256[key];
  if (!digest || !/^[a-f0-9]{64}$/.test(digest))
    throw Error(
      "No published package for " +
        key +
        " in this build. Select a local checkout instead.",
    );
  mkdirSync(cache, { recursive: true });
  const staging = mkdtempSync(join(cache, "download-"));
  try {
    const url =
      "https://github.com/sargunv/maplibre-benchmarks/releases/download/harnesses-v" +
      index.version +
      "/" +
      key +
      ".tar.gz";
    const res = await fetch(url, {
      signal: AbortSignal.any([signal, AbortSignal.timeout(600000)]),
    });
    if (!res.ok || !res.body)
      throw Error("Cannot download " + key + " (HTTP " + res.status + ")");
    const path = join(staging, "pkg.tar.gz"),
      out = join(staging, "payload");
    const hash = createHash("sha256");
    let n = 0,
      last = 0;
    await pipeline(
      res.body,
      async function* (chunks) {
        for await (const chunk of chunks) {
          hash.update(chunk);
          n += chunk.length;
          if (Date.now() - last > 500) {
            notify(
              "Downloading " + key + " · " + (n / 1048576).toFixed(1) + " MiB",
            );
            last = Date.now();
          }
          yield chunk;
        }
      },
      createWriteStream(path),
      { signal },
    );
    if (hash.digest("hex") !== digest)
      throw Error("Package checksum mismatch for " + key);
    notify("Unpacking " + key);
    mkdirSync(out);
    await exec("tar", ["-xzf", path, "-C", out], {
      signal,
      timeout: 180000,
      windowsHide: true,
    });
    renameSync(out, target);
  } finally {
    rmSync(staging, { recursive: true, force: true });
  }
}
