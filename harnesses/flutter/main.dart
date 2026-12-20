import 'dart:async';
import 'dart:convert';

import 'package:http/http.dart' as http;

import 'native.dart' if (dart.library.js_interop) 'web.dart';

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
  final client = http.Client();
  Json? job;
  Json? cold;

  @override
  void initState() {
    super.initState();
    poll();
  }

  Future<void> poll() async {
    final next = jobUrl == null ? pollUrl(sdk) : Uri.parse(jobUrl!);
    while (mounted) {
      try {
        final response = await client.get(next);
        if (response.statusCode == 200 && mounted) {
          setState(() => job = jsonDecode(utf8.decode(response.bodyBytes)));
          return;
        }
      } on http.ClientException {
        // The controller may still be starting.
      }
      await Future<void>.delayed(const Duration(milliseconds: 500));
    }
  }

  Future<void> submit(Json trace) async {
    if (cold == null && job!['warmStyle'] != null) {
      final next = {...job!, 'style': job!['warmStyle']};
      setState(() {
        cold = trace;
        job = null;
      });
      await WidgetsBinding.instance.endOfFrame;
      if (mounted) setState(() => job = next);
      return;
    }
    final url = Uri.parse(job!['style'])
        .resolve(cold == null ? 'trace' : '../trace');
    if (job!['checkpoint'] != null) {
      setState(() => job = null);
      await WidgetsBinding.instance.endOfFrame;
    }
    await client.post(
      url,
      body: jsonEncode(cold == null ? trace : {...cold!, 'warm': trace}),
    );
    cold = null;
    if (jobUrl != null) return;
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
              child: Trial(
                job!,
                submit,
                cold != null,
                key: ValueKey(job!['style']),
              ),
            ),
    ),
  );
}

class Trial extends StatefulWidget {
  final Json job;
  final Future<void> Function(Json) submit;
  final bool warm;
  const Trial(this.job, this.submit, this.warm, {super.key});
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
  double? init, styled, full;
  double? ready;
  late Widget map;

  @override
  void initState() {
    super.initState();
    clock.start();
    map = buildMap(false);
  }

  Widget buildMap(bool assigned) => adapter.build(
    widget.job,
    assigned,
    () {
      if (init != null) styled ??= now;
    },
    (complete) {
      if (styled == null || !clock.isRunning) return;
      final at = now;
      frames.add(at);
      if (complete) full ??= at;
    },
    () {
      if (ready != null || !mounted) return;
      if (init == null) {
        init = now;
        clock.reset();
        setState(() => map = buildMap(true));
        return;
      }
      if (styled == null) return;
      ready = now;
      run();
    },
  );

  Future<void> run() async {
    await Future<void>.delayed(const Duration(milliseconds: 500));
    await WidgetsBinding.instance.endOfFrame;
    if (widget.job['checkpoint'] != null) {
      await http.get(Uri.parse(widget.job['checkpoint'] + '/loaded'));
    }
    final start = now;
    final List samples = widget.job['samples'];
    int index = 0;
    final pending = <Future<void>>[];
    while (mounted && (!widget.warm || widget.job['repeatActions'] == true)) {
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
      'init': init,
      'styled': styled,
      if (full != null) 'full': full,
      'start': start,
      'end': now,
      'frames': frames,
      'sent': sent,
      'errors': errors,
      'environment': '$environment Flutter $mode ${scale}x',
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
