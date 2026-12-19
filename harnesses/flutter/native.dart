import 'dart:io';

import 'package:flutter/services.dart';

String get environment => Platform.operatingSystemVersion;
String? get jobUrl => Platform.environment['BENCH_JOB'];
Uri pollUrl(String sdk) {
  final host = Platform.isAndroid ? '10.0.2.2' : '127.0.0.1';
  return Uri.parse('http://$host:7357/next/$sdk-${Platform.operatingSystem}');
}

const channel = MethodChannel('mapbench/events');
void bindEvents(void Function() frame, void Function() ready) {
  channel.setMethodCallHandler((call) async {
    if (call.method == 'frame') frame();
    if (call.method == 'ready') ready();
  });
}

void unbindEvents() => channel.setMethodCallHandler(null);
