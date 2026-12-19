# Application scenarios

Each [JSON file](../scenarios) controls the style URL, data inputs, opening
camera and timed actions. The [scene recipes](../src/scenes) build ordinary
style documents and command samples once per scenario. Each harness sees the
same prepared input for that run. The [protocol](protocol.md) defines the
measurements and the command language.

To review the cartography, run `mise run bench -- --scenario all --proof`. Open
the generated `index.html` next to the PNGs. The gallery links each frame at
native size. Screenshots are requested 72% into each action. Capture scheduling
varies, so these are visual checks. Styles, datasets, imagery and screenshots
stay out of Git.

## Coverage

This is the declared surface of the current adapters. Use `--list` for the exact
version and capabilities of each target. The controller skips the whole scenario
if a requirement is missing. It never substitutes a simpler map.

| Workload                     | Required beyond camera                                      | Implementations                                           |
| ---------------------------- | ----------------------------------------------------------- | --------------------------------------------------------- |
| Navigation, transit, outdoor | GeoJSON                                                     | All                                                       |
| Property                     | GeoJSON and clustering                                      | All                                                       |
| Skyline                      | Extrusions                                                  | All                                                       |
| Architecture                 | Extrusions, wall AO, ambient light and distance from camera | GL JS and both Flutter web plugins                        |
| Terrain                      | 3D terrain and colour relief                                | GL JS, both Flutter web plugins, Compose, FFI, C and Rust |
| Globe                        | Globe projection                                            | Same as terrain                                           |
| Weather                      | Image sequence                                              | All except React Native                                   |
| Choropleth                   | Feature state                                               | GL JS, Compose and all three FFI bindings                 |
| Dashboard, feed              | Concurrent views or view churn respectively                 | GL JS, Compose and Node FFI                               |
| Themes                       | Live style replacement                                      | GL JS, Compose and Node FFI                               |

These declarations describe adapter functionality. They do not guarantee visual
parity or certify performance on every device. An SDK can expose more features
than the adapter exercises. Rebuild companions whenever the job protocol
changes.

## Moving data

### [Navigation · Kraków](../scenarios/navigation.json)

A recorded road trace from
[Project OSRM](https://github.com/Project-OSRM/osrm-backend/blob/master/test/data/poland_gps_traces.csv.gz)
passes through a roundabout. Resampling by distance compresses the drive into
twelve seconds. Bearing uses a window around the current fix. The pitched camera
looks about 35 m ahead so the next turn stays visible. The blue, white-cased
itinerary fades to grey behind the puck. Each update moves the camera and
replaces the travelled geometry together. A final flight shows the route in
context. Check dispatch losses and gaps during turns.

### [Transit · Boston](../scenarios/transit.json)

The controller takes two
[MBTA vehicle position](https://cdn.mbta.com/realtime/VehiclePositions.json)
snapshots eleven seconds apart before discovery. It matches vehicle and route,
rejects large jumps and interpolates up to 350 positions at 5 Hz. A stale feed
or absence of movement invalidates preparation. Service availability and the
number of vehicles vary. No live polling occurs during measurement.

A navy street map keeps the yellow fleet visible. Red, Orange, Blue and Green
lines use their familiar colours. Heading arrows rotate along the shorter arc.
Route labels appear on approach to downtown. This tests repeated GeoJSON
replacement and label placement. The interpolation is a display approximation.
See the [MBTA developer portal](https://www.mbta.com/developers) for data terms.

### [Weather · Oklahoma](../scenarios/weather.json)

Ten five-minute NEXRAD composites from 00:30–01:15 UTC on 26 May 2024 show a
storm front moving across the region. The
[Iowa Environmental Mesonet WMS](https://mesonet.agron.iastate.edu/ogc/)
supplies 768 × 1024 Web Mercator PNGs. Each image has a geographic footprint.
The style keeps roads and labels legible over the scans. One raster layer is
visible at a time. The sequence plays twice with a camera move in between,
separating the cost of first use from reuse. Compare the action windows and
image request logs.

## Exploration and analysis

### [Property · Paris](../scenarios/property.json)

This search uses 2024 apartment sales from
[DGFiP DVF, geocoded by Etalab](https://www.data.gouv.fr/datasets/demandes-de-valeurs-foncieres-geolocalisees).
The local extract retains one sale per transaction in the study area. The map
receives coordinates, rounded prices in thousands of euros and selection state.
Recorded transactions stand in for listings. Prices may cover several lots.

Teal clusters break apart as the user zooms in and lowers the ceiling from €1.4
million to €500,000. Selection highlights the sale closest to the final focus in
red. Watch for delayed reclustering and price-label placement after each filter.

### [Choropleth · Texas](../scenarios/choropleth.json)

[US Census Bureau county population estimates](https://www2.census.gov/programs-surveys/popest/datasets/2010-2019/counties/totals/co-est2019-alldata.csv)
join
[Plotly's county boundaries](https://github.com/plotly/datasets/blob/master/geojson-counties-fips.json)
on numeric FIPS. Each yearly step updates feature state for all 254 counties,
keeping the polygon source fixed. The nine steps cover 2011–2019 relative
to 2010. The fixed scale runs from rust at −15% through cream at zero to deep
teal at +36%. City labels and fine boundaries stay visible as the map moves into
the Austin region.

### [Outdoor · Columbia Gorge](../scenarios/outdoor.json)

A
[recorded hike from the MapLibre examples](https://maplibre.org/maplibre-gl-js/docs/assets/hike.geojson)
appears as a white-cased trail with gold blazes and kilometre posts. A short
smoothing window reduces GPS jitter. The controller stitches four Terrarium
tiles and derives 50 m contours, annotating each 200 m index line. Two moves
follow the switchbacks and pitch into the slope. This keeps dense line and text
work available on renderers without 3D terrain.

## Projection and lighting

### [Skyline](../scenarios/skyline.json) and [Architecture](../scenarios/architecture.json) · Manhattan

The same two-part orbit moves from the Empire State Building toward Grand
Central. Warm low-rise blocks give way to plum towers as height increases. Four
landmark labels replace the dense street text at this pitch.

Skyline uses building heights, bases and directional lighting. Architecture adds
wall ambient occlusion, cool ambient light and a `distance-from-camera` label
filter. The
[GL JS 6.23 release](https://github.com/maplibre/maplibre-gl-js/releases/tag/v6.23.0)
and the [style specification](https://maplibre.org/maplibre-style-spec/)
describe the new rendering features. The paired workload measures their combined
effect. Run both on the same device before attributing differences to the
renderer.

### [Terrain · Matterhorn](../scenarios/terrain.json)

A close orbit combines © swisstopo SWISSIMAGE orthophotos with Terrarium
heights, hillshade and a translucent elevation colour ramp. The exaggerated
relief factor is 1.12. A single summit label keeps the ridge readable during
rotation. Inspect the DEM and imagery request stream alongside camera
smoothness. Different terrain renderers can choose different tile covers.

### [Globe · Atlantic approach](../scenarios/globe.json)

The opening view shows a complete globe with an atmospheric rim and a single
destination dot. Four camera stages move through the projection transition into
Lisbon. Labels appear after the planetary view. The long zoom crosses many
levels of detail and can expose differences in tile scheduling. Check the retry
log for discarded runs.

## Map lifecycles

### [Dashboard · Harbour watch](../scenarios/dashboard.json)

Amsterdam, Copenhagen, Stockholm and Helsinki occupy equal quadrants. Each has a
separate map and camera. A still interval precedes five seconds of simultaneous
camera motion. Sea blue, warm stone and small city captions make the quadrants
easy to track. Read the four individual frame-gap series to identify a starved
view.

### [Feed · Coastal escapes](../scenarios/feed.json)

Seven cards move from Porto to Chania. Each city gets a local camera, bright
coastlines and a short caption. Two full cards fit the viewport. As a third
enters, a map is created. Maps leaving the screen are destroyed. The last pair
remains visible for a short hold. Inspect time to first and full frame for each
card. Offscreen implementations reproduce the map lifetimes without the
scrolling compositor.

### [Themes · Lausanne](../scenarios/themes.json)

The same instance switches from a light street style to a navy night map, pans
toward Lake Geneva, switches to labelled aerial imagery and returns to daylight.
The camera stays in place across each style replacement. Compare
dispatch-to-full-frame latency with the cost of a fresh map.

## Shared sources

- Base styles and tiles from [OpenFreeMap](https://openfreemap.org/),
  [OpenMapTiles](https://openmaptiles.org/) and
  [© OpenStreetMap contributors](https://www.openstreetmap.org/copyright).
  Low-zoom relief uses [Natural Earth](https://www.naturalearthdata.com/).
- [Mapzen terrain tiles on AWS](https://registry.opendata.aws/terrain-tiles/)
  provide the elevation grids for terrain and outdoor. See
  [Mapzen's data sources and attribution](https://github.com/tilezen/joerd/blob/master/docs/attribution.md).
- Swiss imagery ©
  [swisstopo](https://www.swisstopo.admin.ch/en/orthoimage-swissimage), via the
  [Swiss federal geoportal](https://www.geo.admin.ch/). Use within the Swiss
  coverage area.

Check provider terms before redistributing screenshots or data. Keep credits
with any exported gallery. The code license covers the benchmark implementation.
