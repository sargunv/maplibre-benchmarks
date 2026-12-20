// Exercise the packaged Node executable, independent of PATH and the project cwd.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createInterface } from "node:readline";

import type { Inventory, Request } from "../src/desktop/model.ts";
import { parseReport } from "../src/site/read.ts";

const home = mkdtempSync(join(tmpdir(), "mapbench-"));
const cwd = resolve("desktop/runtime");
async function request(request: Request) {
  const p = spawn(
    join(cwd, process.platform === "win32" ? "node.exe" : "node"),
    ["sidecar.mjs"],
    {
      cwd,
      env: { ...process.env, BENCH_HOME: home },
      timeout: 120000,
      stdio: ["pipe", "pipe", "inherit"],
    },
  );
  const exit = once(p, "exit");
  const lines = createInterface({ input: p.stdout });
  p.stdin.write(JSON.stringify(request) + "\n");
  let answer = "";
  for await (const line of lines) {
    if (line.startsWith("result ")) answer = line.slice(7);
    if (line.startsWith("error ")) throw Error(line);
  }
  assert.equal((await exit)[0], 0);
  assert.ok(answer);
  return answer;
}
try {
  const inventory: Inventory = JSON.parse(await request({ op: "discover" }));
  assert.equal(inventory.devices[0]?.key, "host");
  assert.ok(inventory.harnesses.length >= 27);
  const plan = {
    op: "run",
    target: "host",
    ids: ["ffi-node"],
    scenes: ["architecture"],
    mode: "cold",
    rounds: 1,
    profile: "local",
    visible: false,
    memory: false,
  } as const;
  const skipped = parseReport(
    await request({ ...plan, ids: [...plan.ids], scenes: [...plan.scenes] }),
  );
  assert.ok("skipped" in skipped.rows[0]!);
  if (process.env.LIVE_DESKTOP) {
    const live = parseReport(
      await request({ ...plan, ids: ["ffi-node"], scenes: ["skyline"] }),
    );
    assert.ok("summary" in live.rows[0]!);
  }
  console.log("Packaged discovery and replay protocol passed");
} finally {
  rmSync(home, { recursive: true, force: true });
}
