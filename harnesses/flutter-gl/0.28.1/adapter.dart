import 'dart:convert';

import 'package:flutter/widgets.dart';

import 'native.dart' if (dart.library.js_interop) 'web.dart';

import 'package:maplibre_gl/maplibre_gl.dart';

const sdk = 'flutter-gl';

class Adapter {
  int radar = 0;
  late MapLibreMapController map;
  CameraPosition camera(Map c) => CameraPosition(
    target: LatLng(c['lat'].toDouble(), c['lon'].toDouble()),
    zoom: c['zoom'].toDouble(),
    tilt: c['pitch'].toDouble(),
    bearing: c['bearing'].toDouble(),
  );

  Widget build(
    Map job,
    bool assigned,
    VoidCallback styled,
    void Function(bool) frame,
    VoidCallback ready,
  ) {
    if (!assigned) bindEvents(frame, ready);
    return MapLibreMap(
      styleString: assigned
          ? job['style']
          : '{"version":8,"sources":{},"layers":[]}',
      initialCameraPosition: camera(job['initial']),
      onMapCreated: (controller) => map = controller,
      onStyleLoadedCallback: styled,
    );
  }

  Future<void> apply(Map step) async {
    if (step['camera'] != null) {
      await map.moveCamera(
        CameraUpdate.newCameraPosition(camera(step['camera'])),
      );
    }
    if (step['data'] != null) {
      await map.setGeoJsonSource('observations', jsonDecode(step['data']));
    } else if (step['radar'] != null) {
      await map.setLayerProperties('radar-$radar', RasterLayerProperties(rasterOpacity: 0.0));
      radar = step['radar'];
      await map.setLayerProperties('radar-$radar', RasterLayerProperties(rasterOpacity: 0.84));
    } else if (step['opacity'] != null) {
      await map.setLayerProperties(
        'observations',
        CircleLayerProperties(circleOpacity: step['opacity']),
      );
    }
  }

  void dispose() => unbindEvents();
}
