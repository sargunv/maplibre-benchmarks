import { play } from "../../harnesses/gl-js/6.23.0/play.ts";
import { drive } from "../drive.ts";
import { job } from "../protocol.ts";
Object.assign(globalThis, { drive });
async function main() {
  const url = new URLSearchParams(location.search).get("job");
  if (!url || !url.startsWith(new URL("../_replay/", location.href).href))
    throw Error("Missing local job");
  const plan = job(await (await fetch(url)).json());
  const result = await play({ plan, proof: false });
  await fetch(new URL("trace", url), {
    method: "POST",
    body: JSON.stringify(result),
  });
}
void main().catch((e: unknown) =>
  parent.postMessage({ error: String(e) }, location.origin),
);
