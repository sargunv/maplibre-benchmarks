import { existsSync, realpathSync, statSync } from "node:fs";
import { extname, resolve, sep } from "node:path";

import { chromium, type Browser } from "playwright";

import type { Job } from "./protocol.ts";

export function webFile(root: string, relative: string) {
  const dir = realpathSync(root);
  const path = resolve(dir, decodeURIComponent(relative || "index.html"));
  if (
    !path.startsWith(dir + sep) ||
    !realpathSync(path).startsWith(dir + sep) ||
    !statSync(path).isFile()
  )
    throw Error("Invalid app asset path");
  return path;
}

// App assets are build products, separate from the shaped map resource link.
// Keep the page and worker requests on the same origin as the controller.
export async function openWebApp(
  root: string,
  id: string,
  plan: Job,
  url: string,
  fail: (error: Error) => void,
): Promise<Browser> {
  if (!existsSync(resolve(root, "index.html")))
    throw Error("Missing web build in " + root);
  const browser = await chromium.launch({
    channel: "chromium",
    headless: !process.env.HEADED,
  });
  try {
    const page = await browser.newPage({
      viewport: { width: plan.width, height: plan.height },
      deviceScaleFactor: 1,
      serviceWorkers: "block",
    });
    const prefix = "/apps/" + id + "/";
    const origin = new URL(url).origin;
    page.on("pageerror", fail);
    page.on("crash", () => fail(Error(id + " crashed")));
    page.on("console", (msg) => {
      if (msg.type() === "error" || process.env.BENCH_DEBUG)
        console.error(msg.text());
    });
    await page.context().route("**/*", async (route) => {
      const request = new URL(route.request().url());
      try {
        if (request.origin !== origin)
          throw Error("External request from " + id + ": " + request.href);
        if (!request.pathname.startsWith(prefix)) return await route.continue();
        const path = webFile(root, request.pathname.slice(prefix.length));
        if (!existsSync(path)) throw Error("Missing app asset " + path);
        await route.fulfill({
          path,
          contentType:
            extname(path) === ".wasm" ? "application/wasm" : undefined,
          headers: id.startsWith("compose-")
            ? {
                "Cross-Origin-Opener-Policy": "same-origin",
                "Cross-Origin-Embedder-Policy": "require-corp",
              }
            : {},
        });
      } catch (error) {
        fail(error instanceof Error ? error : Error(String(error)));
        await route.abort().catch(() => {});
      }
    });
    await page.goto(origin + prefix + "?job=" + encodeURIComponent(url), {
      waitUntil: "domcontentloaded",
    });
    return browser;
  } catch (error) {
    await browser.close();
    throw error;
  }
}
