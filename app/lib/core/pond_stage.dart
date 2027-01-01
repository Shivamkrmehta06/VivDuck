import 'package:flutter/material.dart';

import 'duck.dart';
import 'pond.dart';
import 'pond3d.dart';
import 'theme.dart';
import 'widgets.dart';

/// A pond behind a page whose duck floats on it. On wide browser windows the
/// 3D pond replaces the drawn one once it runs; until then, and if it can't,
/// the drawn pond and the page's own duck stay. The 3D pond brings a duck that
/// swims, so wrap the page's own in [PondDuckSpot].
class PondStage extends StatefulWidget {
  /// Water depth in pixels, or as a share of the height.
  final double? waterHeight;
  final double waterLevel;
  final PondController controller;

  /// On the page's duck, so the swimming one starts from the same place.
  final GlobalKey duckKey;
  final double duckSize;

  /// How far the swimming duck may go to either side.
  final double roam;

  /// The swimming duck's face and reactions; see [Duck].
  final DuckMood mood;
  final Offset? gaze;
  final int shakeSignal;
  final int jumpSignal;

  /// Show [controller]'s ripples on the 3D water too.
  final bool ripples;

  /// Calms the 3D scene behind the page's words.
  final Gradient scrim;

  /// The page; `in3D` is true while the 3D pond shows behind it.
  final Widget Function(BuildContext context, bool in3D) builder;

  const PondStage({
    super.key,
    this.waterHeight,
    this.waterLevel = 0.3,
    required this.controller,
    required this.duckKey,
    required this.duckSize,
    required this.roam,
    this.mood = DuckMood.idle,
    this.gaze,
    this.shakeSignal = 0,
    this.jumpSignal = 0,
    this.ripples = false,
    required this.scrim,
    required this.builder,
  });

  @override
  State<PondStage> createState() => _PondStageState();
}

class _PondStageState extends State<PondStage> {
  final _stageKey = GlobalKey();
  final _pointer = ValueNotifier<Offset?>(null);
  final _tap = ValueNotifier<Offset?>(null);
  final _moved = ValueNotifier(Offset.zero);

  /// Where the duck floats. Null until laid out.
  Offset? _duck;
  bool _ready = false; // the 3D pond is on screen
  bool _covered = false; // ... and has finished fading in over the drawn one
  bool _failed = false;

  @override
  void dispose() {
    _pointer.dispose();
    _tap.dispose();
    _moved.dispose();
    super.dispose();
  }

  void _measure() {
    if (!mounted) return;
    final stage = _stageKey.currentContext?.findRenderObject() as RenderBox?;
    final duck =
        widget.duckKey.currentContext?.findRenderObject() as RenderBox?;
    if (stage == null || duck == null) return;
    final x = duck.localToGlobal(
      Offset(duck.size.width / 2, 0),
      ancestor: stage,
    );
    final h = stage.size.height;
    final at = Offset(x.dx, h - (widget.waterHeight ?? h * widget.waterLevel));
    if (at != _duck) setState(() => _duck = at);
  }

  void _on3D(bool ready) {
    setState(() {
      _ready = ready;
      _covered = false;
      _failed = !ready;
    });
    if (!ready) {
      _moved.value = Offset.zero;
      return;
    }
    Future.delayed(const Duration(seconds: 1), () {
      if (mounted && _ready) setState(() => _covered = true);
    });
  }

  @override
  Widget build(BuildContext context) {
    final use3D = Pond3D.supported && !_failed && context.width >= 900;
    if (!use3D) _ready = _covered = false;
    if (use3D) {
      WidgetsBinding.instance.addPostFrameCallback((_) => _measure());
    }
    final stack = Stack(
      key: _stageKey,
      children: [
        if (!_covered)
          Positioned.fill(
            child: PondBackground(
              waterHeight: widget.waterHeight,
              waterLevel: widget.waterLevel,
              controller: widget.controller,
            ),
          ),
        if (use3D && _duck != null)
          Positioned.fill(
            key: const ValueKey('pond3d'),
            child: Pond3D(
              duck: _duck!,
              duckSize: widget.duckSize,
              roam: widget.roam,
              mood: widget.mood,
              gaze: widget.gaze,
              shakeSignal: widget.shakeSignal,
              jumpSignal: widget.jumpSignal,
              moved: _moved,
              sun: !context.isDark,
              onReady: _on3D,
              pointer: _pointer,
              tap: _tap,
              ripples: widget.ripples ? widget.controller : null,
            ),
          ),
        if (_ready)
          Positioned.fill(
            child: IgnorePointer(
              child: DecoratedBox(
                decoration: BoxDecoration(gradient: widget.scrim),
              ),
            ),
          ),
        KeyedSubtree(
          key: const ValueKey('page'),
          child: _SwimmingDuck(
            shown: _ready,
            moved: _moved,
            child: Builder(
              builder: (context) => widget.builder(context, _ready),
            ),
          ),
        ),
      ],
    );
    if (!Pond3D.supported) return stack;
    return MouseRegion(
      onExit: (_) => _pointer.value = null,
      child: Listener(
        behavior: HitTestBehavior.translucent,
        onPointerHover: (e) => _pointer.value = e.localPosition,
        onPointerDown: (e) => _tap.value = e.localPosition,
        child: stack,
      ),
    );
  }
}

/// Tells the page below about the 3D pond's duck.
class _SwimmingDuck extends InheritedWidget {
  final bool shown;
  final ValueNotifier<Offset> moved;
  const _SwimmingDuck({
    required this.shown,
    required this.moved,
    required super.child,
  });

  static _SwimmingDuck? of(BuildContext context) =>
      context.dependOnInheritedWidgetOfExactType<_SwimmingDuck>();

  @override
  bool updateShouldNotify(_SwimmingDuck old) => shown != old.shown;
}

/// Holds the page's own duck. It keeps its place, unseen, while the 3D pond
/// shows the swimming one.
class PondDuckSpot extends StatelessWidget {
  final Widget child;
  const PondDuckSpot({super.key, required this.child});

  @override
  Widget build(BuildContext context) {
    final away = _SwimmingDuck.of(context)?.shown ?? false;
    return IgnorePointer(
      ignoring: away,
      child: AnimatedOpacity(
        opacity: away ? 0 : 1,
        duration: const Duration(milliseconds: 600),
        child: TickerMode(enabled: !away, child: child),
      ),
    );
  }
}

/// Moves its child, such as a speech bubble, along with the swimming duck.
class WithPondDuck extends StatelessWidget {
  final Widget child;
  const WithPondDuck({super.key, required this.child});

  @override
  Widget build(BuildContext context) {
    final duck = _SwimmingDuck.of(context);
    if (duck == null) return child;
    return ValueListenableBuilder(
      valueListenable: duck.moved,
      builder: (_, offset, child) =>
          Transform.translate(offset: offset, child: child),
      child: child,
    );
  }
}
