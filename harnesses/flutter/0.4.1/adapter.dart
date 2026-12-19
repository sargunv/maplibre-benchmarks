import 'package:flutter/widgets.dart';
import 'package:maplibre/maplibre.dart';

const sdk = 'flutter';

class Adapter {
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
    VoidCallback styled,
    VoidCallback frame,
    VoidCallback ready,
  ) => MapLibreMap(
    options: MapOptions(
      style: MapStyle.url(job['style']),
      initCamera: camera(job['initial']),
    ),
    onMapCreated: (controller) => map = controller,
    onStyleLoaded: (controller) {
      style = controller;
      styled();
    },
    onLoadingFinished: (_) => ready(),
    onRenderFrame: (_) => frame(),
  );

  Future<void> apply(Map step) async {
    if (step['camera'] != null) {
      await map.moveCamera(camera(step['camera']));
    } else if (step['data'] != null) {
      await style.sources.updateGeoJsonData(
        'observations',
        GeoJsonData.text(step['data']),
      );
    } else {
      (style.layers['observations'] as CircleStyleLayer).opacity =
          Expression.literal(step['opacity']);
    }
  }

  void dispose() {}
}
