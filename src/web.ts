import { existsSync, realpathSync, statSync } from "node:fs";
import { extname, resolve, sep } from "node:path";

import { chromium } from "playwright";

import type { Harness, Job } from "./protocol.ts";

// Documents and GL JS workers must agree on isolation for threaded Wasm.
const isolation = {
  "Cross-Origin-Opener-Policy": "same-origin",
  "Cross-Origin-Embedder-Policy": "require-corp",
};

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
export async function openWebPage(
  root: string | undefined,
  id: string,
  plan: Job,
  url: string,
  fail: (error: Error) => void,
  target?: Harness["webTarget"],
  onBrowser?: (pid: number) => void,
) {
  if (root && !existsSync(resolve(root, "index.html")))
    throw Error("Missing web build in " + root);
  const browser = await chromium.launch({
    channel: "chromium",
    headless: !process.env.HEADED,
  });
  try {
    if (onBrowser) {
      const session = await browser.newBrowserCDPSession();
      const { processInfo } = await session.send("SystemInfo.getProcessInfo");
      onBrowser(processInfo.find((p) => p.type === "browser")!.id);
      await session.detach();
    }
    const page = await browser.newPage({
      viewport: { width: plan.width, height: plan.height },
      deviceScaleFactor: 1,
      serviceWorkers: "block",
    });
    if (process.env.BENCH_PROFILE) {
      await page.addInitScript(() => {
        // Diagnostics only. Interception itself changes the workload.
        const gl = WebGL2RenderingContext.prototype;
        for (const name of [
          "compileShader",
          "linkProgram",
          "getProgramParameter",
          "getShaderParameter",
          "getAttribLocation",
          "getUniformLocation",
          "useProgram",
          "texImage2D",
          "bufferData",
          "drawElements",
          "drawArrays",
          "getError",
          "finish",
        ] as const) {
          const fn = gl[name];
          Object.defineProperty(gl, name, {
            configurable: true,
            writable: true,
            value: function (this: WebGL2RenderingContext, ...args: unknown[]) {
              const at = performance.now();
              const result: unknown = Reflect.apply(fn, this, args);
              const duration = performance.now() - at;
              if (duration >= 5 || name === "linkProgram")
                console.log(
                  "profile gl",
                  at.toFixed(1),
                  duration.toFixed(1),
                  name,
                  name === "getProgramParameter" && args[1] === gl.LINK_STATUS
                    ? "LINK_STATUS"
                    : name === "getError"
                      ? result
                      : "",
                );
              return result;
            },
          });
        }
        for (const type of ["longtask", "resource"]) {
          new PerformanceObserver((list) => {
            for (const e of list.getEntries()) {
              if (
                type === "resource" &&
                !/\/(style\.json|tile|glyph|sprite|trace|job)\b/.test(e.name)
              )
                continue;
              console.log(
                "profile",
                type,
                e.startTime.toFixed(1),
                e.duration.toFixed(1),
                e.name,
              );
            }
          }).observe({ type });
        }
      });
    }
    const prefix = "/apps/" + id + "/";
    const origin = new URL(url).origin;
    page.on("pageerror", fail);
    page.on("crash", () => fail(Error(id + " crashed")));
    page.on("console", (msg) => {
      if (
        msg.type() === "error" ||
        process.env.BENCH_DEBUG ||
        (process.env.BENCH_PROFILE && msg.text().startsWith("profile "))
      )
        console.error(msg.text());
    });
    await page.context().route("**/*", async (route) => {
      const request = new URL(route.request().url());
      try {
        if (request.origin !== origin)
          throw Error("External request from " + id + ": " + request.href);
        if (request.pathname === "/gl/")
          return await route.fulfill({
            contentType: "text/html",
            headers: isolation,
            body: '<!DOCTYPE html><link rel="stylesheet" href="maplibre-gl.css"><body style="margin:0"><div id="map" style="height:100vh"></div>',
          });
        if (/^\/gl\/maplibre-gl[\w-]*\.(mjs|css)$/.test(request.pathname))
          return await route.fulfill({
            path: "node_modules/maplibre-gl/dist/" + request.pathname.slice(4),
            contentType: request.pathname.endsWith(".css")
              ? "text/css"
              : "text/javascript",
            headers: isolation,
          });
        if (!root || !request.pathname.startsWith(prefix))
          return await route.continue();
        const path = webFile(root, request.pathname.slice(prefix.length));
        await route.fulfill({
          path,
          contentType:
            extname(path) === ".wasm" ? "application/wasm" : undefined,
          headers: isolation,
        });
      } catch (error) {
        fail(error instanceof Error ? error : Error(String(error)));
        await route.abort().catch(() => {});
      }
    });
    const params = new URLSearchParams({ job: url });
    if (target) params.set("target", target);
    const path = root ? prefix + "?" + params.toString() : "/gl/";
    await page.goto(origin + path, {
      waitUntil: "domcontentloaded",
    });
    return { browser, page };
  } catch (error) {
    await browser.close();
    throw error;
  }
}
