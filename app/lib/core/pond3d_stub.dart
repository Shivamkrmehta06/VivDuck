import 'package:flutter/widgets.dart';

class Pond3D extends StatelessWidget {
  /// Centre of the duck and its waterline, from this widget's top left.
  final Offset duck;

  /// Height of the duck's box, so the 3D duck matches the drawn one.
  final double duckSize;
  final bool sun;

  /// Called with true once the first picture shows, and with false if 3D
  /// can't run or stops.
  final ValueChanged<bool> onReady;

  /// The cursor, or null when it is elsewhere.
  final ValueNotifier<Offset?> pointer;

  /// The last click or tap.
  final ValueNotifier<Offset?> tap;

  const Pond3D({
    super.key,
    required this.duck,
    required this.duckSize,
    required this.sun,
    required this.onReady,
    required this.pointer,
    required this.tap,
  });

  static const supported = false;

  @override
  Widget build(BuildContext context) => const SizedBox.shrink();
}
