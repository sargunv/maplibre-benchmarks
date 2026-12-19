import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:flutter/widgets.dart';
import 'package:flutter/foundation.dart';

import 'adapter.dart';

typedef Json = Map<String, dynamic>;

void main() => runApp(const Root());

class Root extends StatefulWidget {
  const Root({super.key});
  @override
  State<Root> createState() => _RootState();
}

class _RootState extends State<Root> {
  final client = HttpClient()..connectionTimeout = const Duration(seconds: 2);
  Json? job;

  @override
  void initState() {
    super.initState();
    poll();
  }

  Future<void> poll() async {
    final host = Platform.isAndroid ? '10.0.2.2' : '127.0.0.1';
    final next = Uri.parse(
      'http://$host:7357/next/$sdk-${Platform.operatingSystem}',
    );
    while (mounted) {
      try {
        final response = await (await client.getUrl(next)).close();
        final body = await utf8.decoder.bind(response).join();
        if (response.statusCode == 200 && mounted) {
          setState(() => job = jsonDecode(body));
          return;
        }
      } on IOException {
        // The controller may still be starting.
      }
      await Future<void>.delayed(const Duration(milliseconds: 500));
    }
  }

  Future<void> submit(Json trace) async {
    final url = Uri.parse(job!['style']).resolve('trace');
    final request = await client.postUrl(url);
    request.headers.contentType = ContentType.json;
    request.write(jsonEncode(trace));
    await (await request.close()).drain<void>();
    if (!mounted) return;
    setState(() => job = null);
    await WidgetsBinding.instance.endOfFrame;
    await poll();
  }

  @override
  Widget build(BuildContext context) => Directionality(
    textDirection: TextDirection.ltr,
    child: Center(
      child: job == null
          ? null
          : SizedBox(
              width: job!['width'].toDouble(),
              height: job!['height'].toDouble(),
              child: Trial(job!, submit, key: ValueKey(job!['style'])),
            ),
    ),
  );
}

class Trial extends StatefulWidget {
  final Json job;
  final Future<void> Function(Json) submit;
  const Trial(this.job, this.submit, {super.key});
  @override
  State<Trial> createState() => _TrialState();
}

class _TrialState extends State<Trial> {
  final clock = Stopwatch();
  double get now => clock.elapsedMicroseconds / 1000;
  final frames = <double>[];
  final sent = <Json>[];
  final errors = <String>[];
  final adapter = Adapter();
  bool styled = false;
  double? ready;
  late final Widget map;

  @override
  void initState() {
    super.initState();
    clock.start();
    map = adapter.build(
      widget.job,
      () => styled = true,
      () {
        if (styled && clock.isRunning) frames.add(now);
      },
      () {
        if (ready != null || !mounted) return;
        ready = now;
        run();
      },
    );
  }

  Future<void> run() async {
    await Future<void>.delayed(const Duration(milliseconds: 500));
    await WidgetsBinding.instance.endOfFrame;
    final start = now;
    final List samples = widget.job['samples'];
    int index = 0;
    final pending = <Future<void>>[];
    while (mounted) {
      final elapsed = now - start;
      while (index < samples.length && samples[index]['at'] <= elapsed) {
        final i = index++;
        final step = samples[i];
        if (index < samples.length &&
            samples[index]['action'] == step['action'] &&
            samples[index]['at'] <= elapsed)
          continue;
        sent.add({'index': i, 'time': now});
        pending.add(
          adapter.apply(step).catchError((Object error) {
            errors.add('$error');
          }),
        );
      }
      if (elapsed >= widget.job['duration'] + 1000) break;
      await WidgetsBinding.instance.endOfFrame;
    }
    if (!mounted) return;
    clock.stop();
    await Future.wait(pending);
    if (!mounted) return;
    final scale = View.of(context).devicePixelRatio;
    final mode = kReleaseMode
        ? 'release'
        : kProfileMode
        ? 'profile'
        : 'debug';
    await widget.submit({
      'protocol': 1,
      'ready': ready,
      'start': start,
      'end': now,
      'frames': frames,
      'sent': sent,
      'errors': errors,
      'environment':
          '${Platform.operatingSystemVersion} Flutter $mode ${scale}x',
    });
  }

  @override
  void dispose() {
    adapter.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => map;
}
