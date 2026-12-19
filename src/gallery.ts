import type { Scenario } from "./protocol.ts";

const captions: Record<string, string> = {
  navigation: "Kraków streets · GPS trace from Project OSRM",
  transit: "MBTA · Yellow buses and colour-coded rapid transit",
  weather: "Iowa Environmental Mesonet · NEXRAD reflectivity, 26 May 2024 UTC",
  architecture: "Height tint · Ambient light and wall occlusion",
  skyline: "Height tint · Directional light",
  outdoor: "MapLibre hike · Kilometre posts · Mapzen elevation",
  property: "DGFiP / Etalab · 2024 sales in thousands of euros",
  choropleth:
    "US Census / Plotly · Population since 2010, rust for decline and teal for growth",
  globe: "Natural Earth · Atlantic approach to Lisbon",
  terrain: "© swisstopo · Mapzen elevation",
  themes: "OpenFreeMap · Aerial imagery © swisstopo",
  dashboard: "Four independent render surfaces",
  feed: "Seven cities · Two full cards per viewport",
};

function escape(text: string) {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

// Static contact sheet. Capture and annotation stay outside measured runs.
export function gallery(entries: { name: string; input: Scenario }[]) {
  const sections = entries.map(({ name, input }) => {
    const slides = input.actions.map((a, i) => {
      const label = escape(
        ("theme" in a ? a.theme : a.op) + " · " + a.duration / 1000 + " s",
      );
      const path = encodeURIComponent(name) + "-" + i + ".png";
      return `<figure><a href="${path}"><img width="360" height="540" src="${path}" alt="${label}"></a><figcaption>${String(i + 1).padStart(2, "0")} &nbsp; ${label}</figcaption></figure>`;
    });
    return `<section id="${escape(name)}"><h2>${escape(input.title ?? name)}</h2><p>${escape(captions[input.scene?.kind ?? ""] ?? "Legacy scenario")}</p><div>${slides.join("")}</div></section>`;
  });
  return `<!DOCTYPE html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>MapLibre · Scenario proofs</title>
<style>
body{background:#f7f6f1;color:#122e38;margin:0 auto;padding:4vw;max-width:1380px;font:16px/1.45 system-ui}
header,section{border-bottom:1px solid #c6cdcb;padding-bottom:2rem;margin-bottom:2.2rem}
h1{font-size:clamp(2rem,5vw,4.4rem);margin:0;letter-spacing:-.055em;font-weight:600}
h2{font-size:1.6rem;letter-spacing:-.035em;margin:0}p{margin:4px 0 18px;color:#445e66}
a{color:#076965}nav{display:flex;flex-wrap:wrap;gap:6px 14px}
div{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(238px,100%),1fr));gap:18px}
figure{margin:0;max-width:360px}img{width:100%;height:auto;border-radius:7px;box-shadow:0 2px 6px #1232}
figcaption,small{font:600 .78rem/2 ui-monospace,monospace;color:#326054;text-transform:uppercase;letter-spacing:.07em}
</style><header><small>MapLibre Benchmarks / GL JS</small><h1>Scenario proofs</h1>
<p>One frame per action, requested 72% through its timeline. Timing measurements are disabled.</p>
<p>OpenFreeMap · OpenMapTiles · <a href="https://www.openstreetmap.org/copyright">© OpenStreetMap contributors</a> · <a href="https://github.com/sargunv/maplibre-benchmarks/blob/main/docs/scenarios.md">Sources and attribution</a></p>
<nav>${entries.map(({ name }) => `<a href="#${escape(name)}">${escape(name)}</a>`).join("")}</nav></header>${sections.join("")}</html>`;
}
