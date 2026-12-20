// Exercise the production files at a Pages-style subpath in Chromium.
import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { extname } from "node:path";
import { pathToFileURL } from "node:url";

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
  await page.goto("http://127.0.0.1:" + address.port + prefix);
  await page.waitForSelector(".scene");
  assert.equal(await page.locator(".scene").count(), 10);
  assert.equal(await page.getByRole("checkbox").count(), 7);
  await page.screenshot({ path: ".work/site-home.png", fullPage: true });
  const vars = process.env;
  if (!vars.SCENES) {
    const example = {
      network: { delayMs: 0, mbps: 0 },
      rows: [
        {
          name: "Offline check",
          round: 0,
          harness: {
            id: "test",
            surface: "test",
            version: "1",
            engine: "test",
            engineVersion: "1",
          },
          skipped: ["test"],
        },
      ],
    };
    await page.locator("input[type=file]").setInputFiles(
      vars.IMPORT ?? {
        name: "report.json",
        mimeType: "application/json",
        buffer: Buffer.from(JSON.stringify(example)),
      },
    );
    await page.waitForSelector(".report");
    await page.screenshot({ path: ".work/site-import.png", fullPage: true });
  }
  page.on("framenavigated", (f) => {
    if (f.parentFrame()) console.log("Harness", f.url().split("?")[0]);
  });

  if (vars.SCENES) {
    await page.locator(".scene[aria-pressed=true]").click();
    for (const i of vars.SCENES.split(","))
      await page.locator(".scene").nth(Number(i)).click();
    const check = page.getByRole("checkbox");
    for (let i = 0; i < (await check.count()); i++)
      await check
        .nth(i)
        .setChecked((vars.APPS ?? "0").split(",").includes(String(i)));
    await page
      .locator("select")
      .first()
      .selectOption(vars.MODE ?? "cold");
    await page.locator(".primary").click();
    await page.waitForSelector(".stage iframe");
    await page.waitForTimeout(3500);
    await page.screenshot({ path: ".work/site-play.png" });
    await page.waitForSelector(".report,[role=alert]", { timeout: 900000 });
    console.log((await page.locator("body").innerText()).slice(0, 1800));
    await page.screenshot({ path: ".work/site-results.png", fullPage: true });
    assert.equal(await page.locator("[role=alert]").count(), 0);
    const download = page.waitForEvent("download");
    await page.getByText("Save JSON").click();
    const body = await (await download).path();
    const raw = readFileSync(body, "utf8");
    writeFileSync(".work/run-" + vars.SCENES + ".json", raw);
    const result: import("../src/report.ts").Report = JSON.parse(raw);
    for (const row of result.rows)
      console.log(
        row.name,
        row.harness.id,
        "invalid" in row ? row.invalid : "skipped" in row ? "skipped" : "ok",
      );
    assert.equal(
      result.rows.length,
      vars.SCENES.split(",").length * (vars.APPS ?? "0").split(",").length,
    );
    assert.ok(!result.rows.some((r) => "invalid" in r));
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
