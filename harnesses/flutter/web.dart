import 'dart:js_interop';

String get environment => 'web';
String? get jobUrl => Uri.base.queryParameters['job'];
Uri pollUrl(String sdk) => throw StateError('Missing web job URL');

@JS('benchFrame')
external set frameCallback(JSFunction? value);
@JS('benchReady')
external set readyCallback(JSFunction? value);

void bindEvents(void Function() frame, void Function() ready) {
  frameCallback = frame.toJS;
  readyCallback = ready.toJS;
}

void unbindEvents() {
  frameCallback = null;
  readyCallback = null;
}
