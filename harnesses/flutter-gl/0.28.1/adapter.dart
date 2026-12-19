import 'dart:convert';

import 'package:flutter/widgets.dart';
import 'package:flutter/services.dart';
import 'package:maplibre_gl/maplibre_gl.dart';

const sdk = 'flutter-gl';

class Adapter {
  static const events = MethodChannel('mapbench/events');
  late MapLibreMapController map;
  CameraPosition camera(Map c) => CameraPosition(
    target: LatLng(c['lat'].toDouble(), c['lon'].toDouble()),
    zoom: c['zoom'].toDouble(),
    tilt: c['pitch'].toDouble(),
    bearing: c['bearing'].toDouble(),
  );

  Widget build(
    Map job,
    VoidCallback styled,
    VoidCallback frame,
    VoidCallback ready,
  ) {
    events.setMethodCallHandler((call) async {
      if (call.method == 'frame') frame();
      if (call.method == 'ready') ready();
    });
    return MapLibreMap(
      styleString: job['style'],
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
    } else if (step['data'] != null) {
      await map.setGeoJsonSource('observations', jsonDecode(step['data']));
    } else {
      await map.setLayerProperties(
        'observations',
        CircleLayerProperties(circleOpacity: step['opacity']),
      );
    }
  }

  void dispose() => events.setMethodCallHandler(null);
}
