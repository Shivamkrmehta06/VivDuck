import 'dart:async';
import 'dart:math' as math;
import 'dart:ui' as ui;

import 'package:flutter/material.dart';
import 'package:flutter/scheduler.dart';

import '../core/duck.dart';
import '../core/theme.dart';

/// The logo as scenery behind the home page's words: its duck afloat at the
/// edge of moving water (shaders/water.frag), with its yellow as a low sun.
///
/// [at] is the page in front, 0 being the first. Between two pages the duck is
/// on its way across the water; on the last, three ducklings join it.
class DuckBackdrop extends StatefulWidget {
  final double at;

  /// Whether the reader is going back, so the duck swims the other way.
  final bool back;
  final Widget? child;
  const DuckBackdrop({
    super.key,
    required this.at,
    this.back = false,
    this.child,
  });

  static ui.FragmentProgram? _water;

  /// Gets the water ready, so it is there when the first page opens.
  static Future<void> load() async {
    try {
      _water ??= await ui.FragmentProgram.fromAsset('shaders/water.frag');
    } catch (e) {
      debugPrint('No moving water here: $e');
    }
  }

  @override
  State<DuckBackdrop> createState() => _DuckBackdropState();
}

class _DuckBackdropState extends State<DuckBackdrop>
    with SingleTickerProviderStateMixin {
  final _time = ValueNotifier<double>(0);
  late final Ticker _ticker;
  ui.FragmentShader? _shader;
  ui.Image? _picture;
  bool? _pictureDark;

  @override
  void initState() {
    super.initState();
    _ticker = createTicker((t) => _time.value = t.inMicroseconds / 1e6);
    _start();
  }

  Future<void> _start() async {
    if (DuckBackdrop._water == null) await DuckBackdrop.load();
    final water = DuckBackdrop._water;
    if (!mounted || water == null) return;
    _shader = water.fragmentShader();
    setState(() {});
  }

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    final still = MediaQuery.disableAnimationsOf(context);
    if (still && _ticker.isActive) _ticker.stop();
    if (!still && !_ticker.isActive) unawaited(_ticker.start());

    // The duck's picture, for the water to reflect.
    final dark = context.isDark;
    if (dark == _pictureDark) return;
    _pictureDark = dark;
    final recorder = ui.PictureRecorder();
    paintLogoDuck(Canvas(recorder), 256, dark: dark);
    final drawing = recorder.endRecording();
    _picture?.dispose();
    _picture = drawing.toImageSync(256, 256);
    drawing.dispose();
  }

  @override
  void dispose() {
    _ticker.dispose();
    _time.dispose();
    _shader?.dispose();
    _picture?.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final dark = context.isDark, bg = context.bg;
    return Stack(
      fit: widget.child == null ? StackFit.expand : StackFit.passthrough,
      children: [
        Positioned.fill(
          child: RepaintBoundary(
            child: CustomPaint(
              painter: _SkyPainter(
                at: widget.at,
                back: widget.back,
                dark: dark,
                bg: bg,
              ),
            ),
          ),
        ),
        Positioned.fill(
          child: RepaintBoundary(
            child: CustomPaint(
              painter: _WaterPainter(
                at: widget.at,
                back: widget.back,
                dark: dark,
                bg: bg,
                time: _time,
                shader: _shader,
                picture: _picture,
              ),
            ),
          ),
        ),
        ?widget.child,
      ],
    );
  }
}

/// Where the duck is, before the water rocks it.
class _Scene {
  final Size size;
  final double at;
  final bool back;
  _Scene(this.size, this.at, {required this.back});

  static const _last = 3;

  /// Where the water starts.
  late final line = size.height * 0.84;

  // At rest the duck fits beside the words, never under them.
  late final _margin = (size.width - 1160) / 2 + 40;
  late final duck = (_margin * 0.84).clamp(56.0, 150.0);
  late final side = math.max(_margin / 2, duck * 0.55);

  /// How far it may wander from its berth.
  late final roam = ((_margin - duck) / 2).clamp(3.0, 24.0);

  late final _from = at.floor();
  // It sets off after the words have faded and lands before the next appear.
  late final _t = Curves.easeInOutSine.transform(
    ((at - _from - 0.12) / 0.76).clamp(0.0, 1.0),
  );

  // It waits on the right of even pages and the left of odd ones.
  double _berth(int i) => i < 0
      ? size.width + duck
      : i.isEven
      ? size.width - side
      : side;

  late final x = _berth(_from) + (_berth(_from + 1) - _berth(_from)) * _t;

  /// 1 looks left, -1 right, and in between it is turning: it swims facing
  /// ahead, then turns round to face the words.
  late final facing = () {
    final ahead = _from.isEven || _from < 0 ? 1.0 : -1.0;
    final turn = back
        ? (_from < 0 ? (1 - _t) / 0.15 : _t / 0.15)
        : (_from < 0 ? 0.0 : (_t - 0.85) / 0.15);
    final f = ahead * math.cos(turn.clamp(0.0, 1.0) * math.pi);
    return f.abs() < 0.05 ? 0.05 : f;
  }();

  /// How much of the ducklings is there.
  late final family = ((at - _last + 0.5) * 2).clamp(0.0, 1.0);
}

/// Sky to water in the logo's teal, and a low sun behind the duck.
class _SkyPainter extends CustomPainter {
  final double at;
  final bool back, dark;
  final Color bg;
  const _SkyPainter({
    required this.at,
    required this.back,
    required this.dark,
    required this.bg,
  });

  static const _sun = Color(0xFFFFD95C);

  static Color far(Color bg, {required bool dark}) =>
      Color.lerp(bg, VD.teal, dark ? 0.3 : 0.2)!;

  @override
  void paint(Canvas canvas, Size size) {
    final scene = _Scene(size, at, back: back);
    final page = Offset.zero & size;
    canvas.drawRect(
      page,
      Paint()
        ..shader = LinearGradient(
          begin: Alignment.topCenter,
          end: Alignment.bottomCenter,
          stops: const [0, 0.5, 0.84, 1],
          colors: [
            bg,
            Color.lerp(bg, VD.teal, dark ? 0.1 : 0.08)!,
            far(bg, dark: dark),
            bg,
          ],
        ).createShader(page),
    );
    // Wide and flat along the water.
    canvas.save();
    canvas.clipRect(Rect.fromLTRB(0, 0, size.width, scene.line));
    canvas.translate(scene.x, scene.line);
    canvas.scale(1, 0.62);
    _glow(canvas, size.width * 0.5, VD.orange, dark ? 0.2 : 0.05);
    _glow(canvas, size.width * 0.26, _sun, dark ? 0.22 : 0.42);
    canvas.restore();
  }

  void _glow(Canvas canvas, double r, Color color, double alpha) {
    final area = Rect.fromCircle(center: Offset.zero, radius: r);
    canvas.drawRect(
      area,
      Paint()
        ..shader = RadialGradient(
          colors: [
            color.withValues(alpha: alpha),
            color.withValues(alpha: 0),
          ],
        ).createShader(area),
    );
  }

  @override
  bool shouldRepaint(_SkyPainter old) =>
      old.at != at || old.back != back || old.dark != dark || old.bg != bg;
}

/// One duck on the water at this moment.
typedef _Afloat = ({
  Offset at,
  double width,
  double facing,
  double rock,
  double bob,
  double blink,
  double alpha,
});

class _WaterPainter extends CustomPainter {
  final double at;
  final bool back, dark;
  final Color bg;
  final ValueNotifier<double> time;
  final ui.FragmentShader? shader;
  final ui.Image? picture;
  _WaterPainter({
    required this.at,
    required this.back,
    required this.dark,
    required this.bg,
    required this.time,
    required this.shader,
    required this.picture,
  }) : super(repaint: time);

  /// The waterline in the duck's square drawing, as in water.frag.
  static const _waterline = 0.79;

  @override
  void paint(Canvas canvas, Size size) {
    final scene = _Scene(size, at, back: back);
    final ducks = _ducks(scene, time.value);
    canvas.save();
    canvas.clipRect(Offset.zero & size);
    _water(canvas, scene, ducks);
    for (final d in ducks.reversed) {
      if (d.alpha > 0) _duck(canvas, d);
    }
    canvas.restore();
  }

  /// The duck, then its ducklings, each rocked by its own waves.
  List<_Afloat> _ducks(_Scene s, double t) {
    final depth = s.size.height - s.line;
    _Afloat float(
      Offset at,
      double width, {
      required double facing,
      required double roam,
      required double seed,
      double alpha = 1,
    }) {
      // A slow loop on the water: nearer is lower and a little larger.
      final near = math.sin(t * 0.52 + seed);
      final blink = (t + seed * 1.7) % 4.6;
      return (
        at: at + Offset(math.cos(t * 0.52 + seed) * roam, near * roam * 0.32),
        width: width * (1 + near * 0.03),
        facing: facing,
        rock: math.sin(t * 1.35 + seed) * 0.045,
        bob: math.sin(t * 1.9 + seed * 2),
        blink: blink < 0.22 ? math.sin(blink / 0.22 * math.pi) : 0,
        alpha: alpha,
      );
    }

    return [
      float(
        Offset(s.x, s.line + depth * 0.3),
        s.duck,
        facing: s.facing,
        roam: s.roam,
        seed: 0,
      ),
      for (var i = 0; i < 3; i++)
        float(
          Offset(
            s.side +
                s.duck * 0.5 +
                66 +
                i * 80 +
                (1 - s.family) * (160 + i * 60),
            s.line + depth * (0.34 + 0.05 * i),
          ),
          54.0 - i * 4,
          facing: 1, // towards their mother
          roam: 9,
          seed: 1.4 + i * 1.3,
          alpha: s.family,
        ),
    ];
  }

  void _water(Canvas canvas, _Scene s, List<_Afloat> ducks) {
    final area = Rect.fromLTRB(0, s.line, s.size.width, s.size.height);
    final far = _SkyPainter.far(bg, dark: dark);
    final shader = this.shader, picture = this.picture;
    if (shader == null || picture == null) {
      canvas.drawRect(
        area,
        Paint()
          ..shader = LinearGradient(
            begin: Alignment.topCenter,
            end: Alignment.bottomCenter,
            colors: [far, Color.lerp(bg, VD.teal, 0.2)!],
          ).createShader(area),
      );
      return;
    }
    final values = [
      s.size.width,
      s.size.height,
      s.line,
      time.value,
      dark ? 1.0 : 0.0,
      for (final c in [far, bg]) ...[c.r, c.g, c.b],
      for (final d in ducks) ...[d.at.dx, d.at.dy, d.width * d.facing, d.alpha],
    ];
    for (final (i, v) in values.indexed) {
      shader.setFloat(i, v);
    }
    shader.setImageSampler(0, picture);
    canvas.drawRect(area, Paint()..shader = shader);
  }

  /// Everything below the waterline is under water, so it isn't drawn.
  void _duck(Canvas canvas, _Afloat d) {
    final w = d.width;
    canvas.save();
    canvas.translate(d.at.dx, d.at.dy);
    canvas.clipPath(
      Path()
        ..addRect(Rect.fromLTRB(-w, -w * 1.2, w, 0))
        ..addOval(
          Rect.fromCenter(center: Offset.zero, width: w * 0.8, height: w * 0.1),
        ),
    );
    if (d.alpha < 1) {
      canvas.saveLayer(
        null,
        Paint()..color = Colors.black.withValues(alpha: d.alpha),
      );
    }
    canvas.rotate(d.rock);
    canvas.scale(d.facing, 1);
    canvas.translate(-w / 2, -w * _waterline);
    paintLogoDuck(canvas, w, dark: dark, bob: d.bob, blink: d.blink);
    if (d.alpha < 1) canvas.restore();
    canvas.restore();
  }

  @override
  bool shouldRepaint(_WaterPainter old) =>
      old.at != at ||
      old.back != back ||
      old.dark != dark ||
      old.bg != bg ||
      old.shader != shader ||
      old.picture != picture;
}
