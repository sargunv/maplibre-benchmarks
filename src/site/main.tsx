import { createRoot } from "react-dom/client";

import { App, sortCatalog, type Catalog } from "./app.tsx";
import { run } from "./runner.ts";
const root = createRoot(document.getElementById("root")!);
async function main() {
  const catalog: Catalog = await (await fetch("catalog.json")).json();
  sortCatalog(catalog);
  root.render(<App {...catalog} run={run} />);
}
void main().catch((e: unknown) => root.render(<p role="alert">{String(e)}</p>));
