import 'dart:js_interop';

import 'package:flutter/rendering.dart';
import 'package:flutter/widgets.dart';
import 'package:web/web.dart' as web;

import 'duck.dart';
import 'pond.dart';

extension type _Module(JSObject _) implements JSObject {
  external _Scene? mount(web.HTMLElement host, _Options options);
}

extension type _Layout._(JSObject _) implements JSObject {
  external factory _Layout({
    double duckX,
    double waterY,
    double duckH,
    double roam,
  });
}

extension type _Options._(JSObject _) implements JSObject {
  external factory _Options({
    _Layout layout,
    bool sun,
    bool still,
    JSFunction onMove,
    JSFunction onReady,
    JSFunction onFail,
  });
}

extension type _Scene(JSObject _) implements JSObject {
  external void setSun(bool on);
  external void ripple(double x, double y, double strength);
  external void setLayout(_Layout layout);
  external void setPointer(double? x, double? y);
  external void splash(double x, double y);
  external void setMood(String mood);
  external void setGaze(double? x, double? y);
  external void shakeHead();
  external void leap();
  external void dispose();
}

/// See pond3d_stub.dart for what each field means.
class Pond3D extends StatefulWidget {
  final Offset duck;
  final double duckSize;
  final double roam;
  final DuckMood mood;
  final Offset? gaze;
  final int shakeSignal;
  final int jumpSignal;
  final ValueNotifier<Offset> moved;
  final bool sun;
  final PondController? ripples;
  final ValueChanged<bool> onReady;
  final ValueNotifier<Offset?> pointer;
  final ValueNotifier<Offset?> tap;

  const Pond3D({
    super.key,
    required this.duck,
    required this.duckSize,
    required this.roam,
    this.mood = DuckMood.idle,
    this.gaze,
    this.shakeSignal = 0,
    this.jumpSignal = 0,
    required this.moved,
    required this.sun,
    this.ripples,
    required this.onReady,
    required this.pointer,
    required this.tap,
  });

  static const supported = true;

  @override
  State<Pond3D> createState() => _Pond3DState();
}

class _Pond3DState extends State<Pond3D> {
  _Scene? _scene;

  @override
  void initState() {
    super.initState();
    widget.pointer.addListener(_onPointer);
    widget.tap.addListener(_onTap);
    widget.ripples?.addListener(_onRipple);
  }

  _Layout get _layout => _Layout(
    duckX: widget.duck.dx,
    waterY: widget.duck.dy,
    duckH: widget.duckSize,
    roam: widget.roam,
  );

  Future<void> _start(web.HTMLElement host) async {
    // Clicks belong to the Flutter page on top.
    host.style.pointerEvents = 'none';
    final still = MediaQuery.disableAnimationsOf(context);
    try {
      final url = Uri.parse(web.document.baseURI).resolve('scene/pond.js');
      final module = _Module(await importModule(url.toString().toJS).toDart);
      if (!mounted) return;
      _scene = module.mount(
        host,
        _Options(
          layout: _layout,
          sun: widget.sun,
          still: still,
          onMove: ((double x, double y) {
            if (mounted) widget.moved.value = Offset(x, y);
          }).toJS,
          onReady: (() => _report(true)).toJS,
          onFail: ((JSAny? _) {
            _scene = null;
            _report(false);
          }).toJS,
        ),
      );
      _scene?.setMood(widget.mood.name);
      _scene?.setGaze(widget.gaze?.dx, widget.gaze?.dy);
    } catch (e) {
      debugPrint('3D pond did not load: $e');
      _report(false);
    }
  }

  void _report(bool ready) {
    if (mounted) widget.onReady(ready);
  }

  void _onPointer() {
    final p = widget.pointer.value;
    _scene?.setPointer(p?.dx, p?.dy);
  }

  void _onTap() {
    final p = widget.tap.value;
    if (p != null) _scene?.splash(p.dx, p.dy);
  }

  void _onRipple() {
    final r = widget.ripples?.latest;
    final size = context.size;
    if (r == null || size == null) return;
    // y runs from the duck's waterline down to the bottom edge.
    final y = widget.duck.dy + (size.height - widget.duck.dy) * r.y;
    _scene?.ripple(r.x * size.width, y, r.strength);
  }

  @override
  void didUpdateWidget(Pond3D old) {
    super.didUpdateWidget(old);
    if (old.sun != widget.sun) _scene?.setSun(widget.sun);
    if (old.mood != widget.mood) _scene?.setMood(widget.mood.name);
    if (old.gaze != widget.gaze) {
      _scene?.setGaze(widget.gaze?.dx, widget.gaze?.dy);
    }
    if (old.shakeSignal != widget.shakeSignal) _scene?.shakeHead();
    if (old.jumpSignal != widget.jumpSignal) _scene?.leap();
    if (old.duck != widget.duck ||
        old.duckSize != widget.duckSize ||
        old.roam != widget.roam) {
      _scene?.setLayout(_layout);
    }
  }

  @override
  void dispose() {
    widget.pointer.removeListener(_onPointer);
    widget.tap.removeListener(_onTap);
    widget.ripples?.removeListener(_onRipple);
    _scene?.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => HtmlElementView.fromTagName(
    tagName: 'div',
    hitTestBehavior: PlatformViewHitTestBehavior.transparent,
    onElementCreated: (e) => _start(e as web.HTMLElement),
  );
}
