import 'package:flutter/widgets.dart';

import 'pond.dart';

class Pond3D extends StatelessWidget {
  /// Centre of the duck and its waterline, from this widget's top left.
  final Offset duck;

  /// Height of the duck's box, which sets the scale of the pond around it.
  final double duckSize;
  final bool sun;

  /// Ripples dropped here also show on the 3D water.
  final PondController? ripples;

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
    this.ripples,
    required this.onReady,
    required this.pointer,
    required this.tap,
  });

  static const supported = false;

  @override
  Widget build(BuildContext context) => const SizedBox.shrink();
}
