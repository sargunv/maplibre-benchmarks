import 'package:flutter/foundation.dart';
import 'package:flutter/widgets.dart';
import 'package:maplibre/maplibre.dart';

import 'native.dart' if (dart.library.js_interop) 'web.dart';

const sdk = 'flutter';

class Adapter {
  int radar = 0;
  late MapController map;
  late StyleController style;
  CameraUpdate camera(Map c) => CameraUpdate.position(
    center: Geographic(lon: c['lon'].toDouble(), lat: c['lat'].toDouble()),
    zoom: c['zoom'].toDouble(),
    pitch: c['pitch'].toDouble(),
    bearing: c['bearing'].toDouble(),
  );

  Widget build(
    Map job,
    bool assigned,
    VoidCallback styled,
    void Function(bool) frame,
    VoidCallback ready,
  ) => MapLibreMap(
    options: MapOptions(
      style: assigned
          ? MapStyle.url(job['style'])
          : const MapStyle.json('{"version":8,"sources":{},"layers":[]}'),
      initCamera: camera(job['initial']),
    ),
    onMapCreated: (controller) => map = controller,
    onStyleLoaded: (controller) {
      // The native controller reads layers asynchronously. Its placeholder
      // callback can arrive after the scenario style was assigned.
      if (controller.layers.isEmpty) return;
      style = controller;
      styled();
    },
    // GL JS can go idle on the placeholder while the URL is in flight.
    // The plugin's one-shot load callback would then miss the real style.
    onIdle: kIsWeb ? (_) => ready() : null,
    onLoadingFinished: kIsWeb ? null : (_) => ready(),
    onRenderFrame: (event) => frame(event.fullyRendered ?? webFull),
  );

  Future<void> apply(Map step) async {
    if (step['camera'] != null) {
      await map.moveCamera(camera(step['camera']));
    }
    if (step['data'] != null) {
      await style.sources.updateGeoJsonData(
        'observations',
        GeoJsonData.text(step['data']),
      );
    } else if (step['radar'] != null) {
      (style.layers['radar-$radar'] as RasterStyleLayer).opacity = Expression.literal(0);
      radar = step['radar'];
      (style.layers['radar-$radar'] as RasterStyleLayer).opacity = Expression.literal(0.84);
    } else if (step['opacity'] != null) {
      (style.layers['observations'] as CircleStyleLayer).opacity =
          Expression.literal(step['opacity']);
    }
  }

  void dispose() {}
}
