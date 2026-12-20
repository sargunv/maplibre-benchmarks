import type { Report } from "../report.ts";
export function standalone(report: Report, bundle: string, css: string) {
  const json = JSON.stringify(report).replaceAll("<", "\\u003c");
  return (
    '<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>MapLibre Benchmarks · Report</title><style>' +
    css +
    '</style><body><div id="root"></div><script type="application/json" id="data">' +
    json +
    "</script><script>" +
    bundle.replace(/<\/script/gi, "<\\/script") +
    "</script></body></html>"
  );
}
let nativeSave: ((name: string, content: string) => Promise<void>) | undefined;
export function setSave(save: typeof nativeSave) {
  nativeSave = save;
}
export function download(name: string, content: string) {
  if (nativeSave) {
    void nativeSave(name, content).catch((error: unknown) =>
      window.alert(String(error)),
    );
    return;
  }
  const a = document.createElement("a");
  a.href = URL.createObjectURL(
    new Blob([content], {
      type: name.endsWith(".json") ? "application/json" : "text/html",
    }),
  );
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 15000);
}
