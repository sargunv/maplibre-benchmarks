import assert from "node:assert/strict";
import { globSync, readFileSync } from "node:fs";
import { test } from "node:test";

import * as v from "valibot";

import {
  androidDevices,
  simulators,
  command,
  pack,
  supports,
  type Device,
} from "../src/desktop/model.ts";
import { harness } from "../src/protocol.ts";
import { comparisonGroup } from "../src/site/read.ts";

const hosts: Device = {
  key: "host",
  name: "Computer",
  kind: "host",
  installed: [],
};
const specs = globSync("harnesses/*/*/*harness.json").map((file) =>
  harness(JSON.parse(readFileSync(file, "utf8"))),
);
await test("device discovery ignores unauthorized Android devices and non-iOS runtimes", () => {
  const devices = androidDevices(
    "List of devices attached\none unauthorized\ntwo offline\nemulator-5560 device product:sdk model:Pixel_7 transport_id:1\r\n",
  );
  assert.deepEqual(devices, [
    {
      key: "android/emulator-5560",
      serial: "emulator-5560",
      kind: "android",
      name: "Pixel 7 · emulator-5560",
      installed: [],
    },
  ]);
  const sim = {
    udid: "device",
    name: "iPhone",
    isAvailable: true,
    state: "Booted",
  };
  const apple = simulators(
    JSON.stringify({
      devices: {
        "runtime.iOS-27-0": [
          sim,
          { ...sim, state: "Shutdown" },
          { ...sim, isAvailable: false },
        ],
        "runtime.tvOS-27-0": [sim],
      },
    }),
  );
  assert.equal(apple.length, 1);
  assert.equal(apple[0]?.name, "iPhone · iOS 27.0");
  for (const device of [...devices, ...apple]) {
    const entries = specs.filter((h) => supports(h, device, "macos"));
    assert.equal(entries.length, 5);
    assert.deepEqual(
      entries.map((h) => pack(h, "macos-arm64")!).sort(),
      ["compose", "flutter", "flutter-gl", "native", "react-native"].map(
        (sdk) => device.kind + "-" + sdk,
      ),
    );
  }
});
await test("portable and OS-specific harnesses have the expected transport and package", () => {
  for (const os of ["windows", "linux", "macos"]) {
    const selected = specs.filter((h) => supports(h, hosts, os));
    assert.equal(selected.length, os === "macos" ? 15 : 14);
    assert.equal(selected.filter((h) => pack(h, os) === "web").length, 6);
    assert.equal(selected.filter((h) => pack(h, os) === undefined).length, 3);
    assert.ok(selected.every((h) => !h.appId));
  }
});
await test("desktop reports compare portable and native windows on their actual host", () => {
  for (const [host, os] of [
    ["win32", "windows"],
    ["darwin", "macos"],
    ["linux", "linux"],
  ] as const) {
    const group = (id: string) =>
      comparisonGroup(
        specs.find((h) => h.id === id)!,
        host,
      );
    assert.equal(group("compose-desktop"), group("flutter-" + os));
    if (host === "darwin")
      assert.equal(group("compose-desktop"), group("compose-macos"));
    assert.notEqual(group("compose-desktop"), group("ffi-node"));
    assert.notEqual(group("compose-desktop"), group("gl-js"));
    assert.equal(group("gl-js"), group("compose-web-wasm"));
  }
});
await test("only bounded selections and known options can be sent to the orchestrator", () => {
  const plan = {
    op: "run",
    target: "host",
    ids: ["gl-js"],
    scenes: ["skyline"],
    rounds: 2,
    mode: "warm",
    profile: "local",
    visible: true,
    memory: false,
  };
  assert.ok(v.is(command, plan));
  for (const invalid of [
    { ids: [] },
    { ids: ["a,b"] },
    { scenes: ["../source"] },
    { rounds: 11 },
    { profile: "bogus" },
    { op: "launch" },
  ])
    assert.ok(!v.is(command, { ...plan, ...invalid }));
});
