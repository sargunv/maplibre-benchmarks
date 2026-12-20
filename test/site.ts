// Exercise the production files at a Pages-style subpath in Chromium.
import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { extname } from "node:path";
import { pathToFileURL } from "node:url";

import { encode } from "fast-png";
import { chromium } from "playwright";

import { webFile } from "../src/web.ts";

mkdirSync(".work", { recursive: true });
const prefix = "/maplibre-benchmarks/";
const mime: Record<string, string> = {
  ".js": "text/javascript",
  ".mjs": "text/javascript",
  ".wasm": "application/wasm",
  ".html": "text/html",
  ".css": "text/css",
  ".json": "application/json",
  ".png": "image/png",
};
const server = createServer((req, res) => {
  try {
    const path = new URL(req.url!, "http://localhost").pathname;
    assert.ok(path.startsWith(prefix));
    const file = webFile(
      "dist",
      path.slice(prefix.length) + (path.endsWith("/") ? "index.html" : ""),
    );
    res
      .writeHead(200, {
        "Content-Type": mime[extname(file)] ?? "application/octet-stream",
      })
      .end(readFileSync(file));
  } catch {
    res.writeHead(404).end();
  }
});
server.listen(0, "127.0.0.1");
await once(server, "listening");
const address = server.address();
assert.ok(address && typeof address !== "string");
const browser = await chromium.launch({ channel: "chromium" });
try {
  const page = await browser.newPage({
    viewport: { width: 1360, height: 960 },
  });
  page.on("pageerror", (e) => console.error("Page error", e.message));
  page.on("console", (m) => {
    if (m.type() === "error") console.error(m.text().slice(0, 260));
  });
  const vars = process.env;
  const base = vars.SITE_URL ?? "http://127.0.0.1:" + address.port + prefix;
  const fixture = !vars.SCENES && !vars.IMPORT;
  let captures = 0,
    replays = 0;
  if (fixture) {
    // Run a real GL JS map with a generated tile and no live provider.
    const origin = "https://tiles.openfreemap.org/";
    const tile = Buffer.from(
      encode({
        width: 256,
        height: 256,
        data: new Uint8Array(256 * 256 * 4).fill(230),
      }),
    );
    const initial = { lon: 0, lat: 0, zoom: 2, bearing: 0, pitch: 0 };
    const style = {
      version: 8,
      sprite: origin + "sprite",
      glyphs: origin + "{fontstack}/{range}.pbf",
      sources: {
        sample: {
          type: "raster",
          tileSize: 256,
          maxzoom: 0,
          tiles: [origin + "{z}/{x}/{y}.png"],
        },
      },
      layers: [{ id: "sample", type: "raster", source: "sample" }],
    };
    await page.route("**/catalog.json", async (route) => {
      const response = await route.fetch();
      const catalog = await response.json();
      catalog.scenes.find(
        (s: { name: string }) => s.name === "navigation",
      ).input = {
        protocol: 1,
        initial,
        style: origin + "example.json",
        actions: [{ op: "pan", duration: 500, to: { ...initial, lon: 1 } }],
      };
      await route.fulfill({ json: catalog });
    });
    await page.route(origin + "**", async (route) => {
      const url = route.request().url();
      const headers = { "Access-Control-Allow-Origin": "*" };
      if (url.endsWith(".json"))
        return route.fulfill({
          headers,
          json: url.endsWith("example.json") ? style : {},
        });
      if (url.includes("/0/0/0.png")) captures++;
      await route.fulfill({ headers, body: tile, contentType: "image/png" });
    });
  }
  await page.goto(base);
  await page.waitForSelector(".scene");
  assert.equal(await page.locator(".scene").count(), 10);
  assert.equal(await page.getByRole("checkbox").count(), 7);
  await page.screenshot({ path: ".work/site-home.png", fullPage: true });
  if (vars.IMPORT) {
    await page.locator("input[type=file]").setInputFiles(vars.IMPORT);
    await page.waitForSelector(".report");
    await page.screenshot({ path: ".work/site-import.png", fullPage: true });
  }
  page.on("framenavigated", (f) => {
    if (f.parentFrame()) {
      replays++;
      console.log("Harness", f.url().split("?")[0]);
    }
  });

  if (!vars.IMPORT) {
    const scenes = vars.SCENES ?? "0";
    await page.locator(".scene[aria-pressed=true]").click();
    for (const i of scenes.split(","))
      await page.locator(".scene").nth(Number(i)).click();
    const check = page.getByRole("checkbox");
    for (let i = 0; i < (await check.count()); i++)
      await check
        .nth(i)
        .setChecked((vars.APPS ?? "0").split(",").includes(String(i)));
    await page
      .locator("select")
      .first()
      .selectOption(vars.MODE ?? (fixture ? "cached" : "cold"));
    await page.locator(".primary").click();
    await page.waitForSelector(".stage iframe");
    if (!fixture) await page.waitForTimeout(3500);
    await page.screenshot({ path: ".work/site-play.png" });
    await page.waitForSelector(".report,[role=alert]", { timeout: 900000 });
    console.log((await page.locator("body").innerText()).slice(0, 1800));
    await page.screenshot({ path: ".work/site-results.png", fullPage: true });
    assert.equal(await page.locator("[role=alert]").count(), 0);
    const download = page.waitForEvent("download");
    await page.getByText("Save JSON").click();
    const body = await (await download).path();
    const raw = readFileSync(body, "utf8");
    if (!fixture) writeFileSync(".work/run-" + vars.SCENES + ".json", raw);
    const result: import("../src/report.ts").Report = JSON.parse(raw);
    for (const row of result.rows)
      console.log(
        row.name,
        row.harness.id,
        "invalid" in row ? row.invalid : "skipped" in row ? "skipped" : "ok",
      );
    assert.equal(
      result.rows.length,
      scenes.split(",").length * (vars.APPS ?? "0").split(",").length,
    );
    assert.ok(!result.rows.some((r) => "invalid" in r));
    if (fixture) {
      assert.equal(captures, 1);
      assert.equal(replays, 2);
      const row = result.rows[0]!;
      assert.ok(
        "summary" in row && row.summary.warm && row.warmResources?.cached,
      );
      await page.getByText("New run").click();
      await page.locator("input[type=file]").setInputFiles({
        name: "report.json",
        mimeType: "application/json",
        buffer: Buffer.from(raw),
      });
      await page.waitForSelector(".report");
      await page.getByRole("button", { name: "Cached", exact: true }).click();
      await page.waitForSelector(".motion svg");
    }
  }
  const title = await page.locator("h1").innerText();
  const exportFile = page.waitForEvent("download");
  await page.getByText("Save HTML").click();
  const html = await (await exportFile).path();
  const path = ".work/offline-" + (vars.SCENES ?? "import") + ".html";
  writeFileSync(path, readFileSync(html));
  await page.context().setOffline(true);
  await page.goto(pathToFileURL(path).href);
  await page.waitForSelector(".report");
  assert.equal(await page.locator("h1").innerText(), title);
  console.log("Standalone report opened offline");
} finally {
  await browser.close();
  server.close();
  server.closeAllConnections();
}
