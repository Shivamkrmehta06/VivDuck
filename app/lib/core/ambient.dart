import 'dart:math' as math;

import 'package:flutter/material.dart';

import 'theme.dart';

/// Quiet brand atmosphere for working screens: slow-drifting aurora glows in
/// duck yellow, beak orange and pond teal over a faint dot grid. Sits behind
/// [child] and never takes pointer events.
class Ambient extends StatefulWidget {
  final Widget child;
  const Ambient({super.key, required this.child});

  @override
  State<Ambient> createState() => _AmbientState();
}

class _AmbientState extends State<Ambient> with SingleTickerProviderStateMixin {
  late final AnimationController _clock = AnimationController(
    vsync: this,
    duration: const Duration(seconds: 40),
  )..repeat();

  @override
  void dispose() {
    _clock.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final reduce = MediaQuery.disableAnimationsOf(context);
    if (reduce) _clock.stop();
    return Stack(
      children: [
        Positioned.fill(
          child: IgnorePointer(
            child: Stack(
              fit: StackFit.expand,
              children: [
                RepaintBoundary(
                  child: CustomPaint(
                    painter: _AuroraPainter(
                      clock: _clock,
                      dark: context.isDark,
                      bg: context.bg,
                    ),
                  ),
                ),
              ],
            ),
          ),
        ),
        widget.child,
      ],
    );
  }
}

class _AuroraPainter extends CustomPainter {
  final Animation<double> clock;
  final bool dark;
  final Color bg;
  _AuroraPainter({required this.clock, required this.dark, required this.bg})
    : super(repaint: clock);

  @override
  void paint(Canvas canvas, Size size) {
    canvas.drawRect(Offset.zero & size, Paint()..color = bg);

    final t = clock.value * math.pi * 2;
    final r = math.max(size.width, size.height);
    // (anchor x, anchor y, radius factor, colour, alpha, phase)
    final blobs = [
      // Barely there: enough warmth that pages aren't flat grey, no more.
      (0.12, 0.0, 0.55, VD.yellow, dark ? 0.05 : 0.08, 0.0),
      (0.92, 0.10, 0.50, VD.teal, dark ? 0.06 : 0.04, 2.1),
    ];
    for (final (ax, ay, rf, color, a, phase) in blobs) {
      final c = Offset(
        size.width * (ax + 0.05 * math.sin(t + phase)),
        size.height * (ay + 0.05 * math.cos(t * 0.8 + phase)),
      );
      final radius = r * rf;
      canvas.drawCircle(
        c,
        radius,
        Paint()
          ..shader = RadialGradient(
            colors: [
              color.withValues(alpha: a),
              color.withValues(alpha: 0),
            ],
          ).createShader(Rect.fromCircle(center: c, radius: radius)),
      );
    }
  }

  @override
  bool shouldRepaint(_AuroraPainter old) => old.dark != dark || old.bg != bg;
}

/// Small uppercase label that sits above a section heading.
class Eyebrow extends StatelessWidget {
  final String text;
  final Color color;
  const Eyebrow(this.text, {super.key, this.color = VD.orange});

  @override
  Widget build(BuildContext context) {
    return Row(
      mainAxisSize: MainAxisSize.min,
      children: [
        Container(
          width: 18,
          height: 2,
          decoration: BoxDecoration(
            color: color,
            borderRadius: BorderRadius.circular(2),
          ),
        ),
        const SizedBox(width: 8),
        Text(
          text.toUpperCase(),
          style: TextStyle(
            fontSize: 12,
            letterSpacing: 1.2,
            fontWeight: FontWeight.w600,
            color: color,
          ),
        ),
      ],
    );
  }
}

/// Paints [child] text with a brand gradient.
class GradientText extends StatelessWidget {
  final Widget child;
  final List<Color> colors;
  const GradientText({
    super.key,
    required this.child,
    this.colors = const [VD.orange, VD.yellow],
  });

  @override
  Widget build(BuildContext context) {
    return ShaderMask(
      blendMode: BlendMode.srcIn,
      shaderCallback: (r) => LinearGradient(colors: colors).createShader(r),
      child: child,
    );
  }
}
