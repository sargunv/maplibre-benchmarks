import { drive } from "../../../src/drive.ts";
import { job } from "../../../src/protocol.ts";
import { openWebPage } from "../../../src/web.ts";
import { play } from "./play.ts";

const url = process.argv[2]!;
const plan = job(await (await fetch(url)).json());
const errors: string[] = [];
const { browser, page } = await openWebPage(
  undefined,
  "gl-js",
  plan,
  url,
  (e) => {
    errors.push(e.message);
    console.error(e);
  },
);
try {
  const shots: Promise<unknown>[] = [];
  const proof = process.env.BENCH_PROOF;
  if (proof)
    await page.exposeFunction("capture", (action: number) => {
      shots.push(page.screenshot({ path: proof + "-" + action + ".png" }));
    });
  await page.addScriptTag({
    content: "globalThis.drive = " + drive.toString(),
  });
  const trace = await page.evaluate(play, { plan, proof: !!proof });
  await Promise.all(shots);
  trace.errors.push(...errors);
  console.log(JSON.stringify(trace));
} finally {
  await browser.close();
}
