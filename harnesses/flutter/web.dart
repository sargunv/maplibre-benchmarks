import 'dart:js_interop';

String get environment =>
    const bool.fromEnvironment('dart.tool.dart2wasm') ? 'web Wasm' : 'web JS';
String? get jobUrl => Uri.base.queryParameters['job'];
Uri pollUrl(String sdk) => throw StateError('Missing web job URL');

@JS('benchFrame')
external set frameCallback(JSFunction? value);
@JS('benchReady')
external set readyCallback(JSFunction? value);

@JS('benchFull')
external bool get webFull;
void bindEvents(void Function(bool) frame, void Function() ready) {
  frameCallback = frame.toJS;
  readyCallback = ready.toJS;
}

void unbindEvents() {
  frameCallback = null;
  readyCallback = null;
}
