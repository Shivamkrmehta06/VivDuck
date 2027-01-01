import 'dart:math' as math;

import 'package:flutter/gestures.dart';
import 'package:flutter/material.dart';
import 'package:flutter/scheduler.dart';
import 'package:flutter/services.dart';
import 'package:url_launcher/url_launcher.dart';

import '../auth/auth_screen.dart';
import '../core/ambient.dart';
import '../core/auth.dart';
import '../core/duck.dart';
import '../core/effects.dart';
import '../core/pond.dart';
import '../core/pond_stage.dart';
import '../core/theme.dart';
import '../core/widgets.dart';
import '../report_teacher/teacher_screen.dart';
import '../shell/app_shell.dart';
import '../viva/submit_screen.dart';
import 'duck_backdrop.dart';

class HomeScreen extends StatelessWidget {
  const HomeScreen({super.key});

  @override
  Widget build(BuildContext context) {
    return ValueListenableBuilder(
      valueListenable: Auth.instance,
      builder: (context, user, _) {
        // Phones get an app-style home, not a shrunken marketing page.
        if (context.isPhone) return const _PhoneHome();
        // Signed in on a big screen: the chat-app style workspace.
        if (user != null && context.width >= shellMinWidth) {
          return AppShell(user: user);
        }
        return _landing(context);
      },
    );
  }

  Widget _landing(BuildContext context) => const Scaffold(body: _Landing());
}

/// The pond, then four pages of words on the same water. Scrolling doesn't
/// slide them: the words fade over while the duck swims to the next page.
class _Landing extends StatefulWidget {
  const _Landing();

  @override
  State<_Landing> createState() => _LandingState();
}

class _LandingState extends State<_Landing>
    with SingleTickerProviderStateMixin {
  static const _names = [
    'The pond',
    'What is VivDuck',
    'How it works',
    'Fair by design',
    'Who built it',
  ];

  static const _pages = <Widget>[
    Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        _About(),
        SizedBox(height: 72),
        _Topic(
          eyebrow: "Who it's for",
          title: 'Built for students and teachers',
          child: _RoleCards(),
        ),
      ],
    ),
    Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        _Topic(
          eyebrow: 'How it works',
          title: 'From answer to feedback in three steps',
          color: VD.teal,
          child: _HowItWorks(),
        ),
        SizedBox(height: 64),
        _Topic(
          eyebrow: 'Also inside',
          title: 'Made for a whole class',
          child: _AlsoInside(),
        ),
      ],
    ),
    _Topic(
      eyebrow: 'Fair by design',
      title: 'Why you can trust the marks',
      child: _TrustPoints(),
    ),
    Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [_Maker(), SizedBox(height: 56), _Footer()],
    ),
  ];

  /// Where the reader is: 0 is the pond, 1 the first page of words.
  late final AnimationController _at;
  int _page = 0;
  bool _back = false;

  Duration _lastWheel = Duration.zero;
  double _lastDelta = 0, _pushed = 0;
  bool _spent = false;

  @override
  void initState() {
    super.initState();
    DuckBackdrop.load();
    _at = AnimationController(
      vsync: this,
      upperBound: _pages.length.toDouble(),
    );
  }

  @override
  void dispose() {
    _at.dispose();
    super.dispose();
  }

  void _go(int page) {
    final to = page.clamp(0, _pages.length);
    if (to == _page) return;
    _back = to < _page;
    _page = to;
    _at.animateTo(
      to.toDouble(),
      duration: Duration(
        milliseconds: MediaQuery.disableAnimationsOf(context) ? 1 : 1000,
      ),
      curve: Curves.easeInOutSine,
    );
  }

  /// One push of the wheel or trackpad turns one page, however long the
  /// trackpad keeps rolling afterwards.
  void _wheel(PointerSignalEvent event) {
    if (event is! PointerScrollEvent) return;
    GestureBinding.instance.pointerSignalResolver.register(event, (_) {
      final dy = event.scrollDelta.dy;
      final fresh =
          event.timeStamp - _lastWheel > const Duration(milliseconds: 180) ||
          dy.abs() > _lastDelta.abs() * 1.6 + 6 ||
          dy.abs() >= 100;
      _lastWheel = event.timeStamp;
      _lastDelta = dy;
      if (_at.isAnimating) return;
      if (fresh && _spent) {
        _spent = false;
        _pushed = 0;
      }
      if (_spent) return;
      _pushed = _pushed.sign == dy.sign ? _pushed + dy : dy;
      if (_pushed.abs() < 24) return;
      _spent = true;
      _go(_page + (_pushed > 0 ? 1 : -1));
    });
  }

  @override
  Widget build(BuildContext context) {
    final size = MediaQuery.sizeOf(context);
    // Too small to hold a whole page of words: scroll them the usual way.
    if (size.width < 960 || size.height < 640) return _plain(size);
    void next() => _go(_page + 1);
    void back() => _go(_page - 1);
    return CallbackShortcuts(
      bindings: {
        const SingleActivator(LogicalKeyboardKey.arrowDown): next,
        const SingleActivator(LogicalKeyboardKey.pageDown): next,
        const SingleActivator(LogicalKeyboardKey.arrowUp): back,
        const SingleActivator(LogicalKeyboardKey.pageUp): back,
        const SingleActivator(LogicalKeyboardKey.home): () => _go(0),
        const SingleActivator(LogicalKeyboardKey.end): () => _go(_pages.length),
      },
      child: Focus(
        autofocus: true,
        child: Listener(
          onPointerSignal: _wheel,
          child: GestureDetector(
            onVerticalDragEnd: (d) {
              final v = d.primaryVelocity ?? 0;
              if (v.abs() > 120) _go(_page + (v < 0 ? 1 : -1));
            },
            child: AnimatedBuilder(
              animation: _at,
              // Larger text may need more height: cut the water, not the words.
              child: SingleChildScrollView(
                physics: const NeverScrollableScrollPhysics(),
                child: _PondHero(onMore: () => _go(1)),
              ),
              builder: (context, hero) => _stage(size, _at.value, hero!),
            ),
          ),
        ),
      ),
    );
  }

  Widget _stage(Size size, double at, Widget hero) => ClipRect(
    child: Stack(
      fit: StackFit.expand,
      children: [
        // Moved out of view once covered, which also rests the 3D pond.
        Transform.translate(
          offset: Offset(0, at >= 1 ? -size.height * 2 : 0),
          child: hero,
        ),
        if (at > 0)
          IgnorePointer(
            ignoring: at < 0.5,
            child: Opacity(
              opacity: Curves.easeIn.transform((at / 0.9).clamp(0, 1)),
              child: DuckBackdrop(at: at - 1, back: _back),
            ),
          ),
        for (final (i, page) in _pages.indexed)
          if ((at - 1 - i).abs() < 0.35) _words(size, page, at - 1 - i),
        Positioned(
          right: 14,
          top: 0,
          bottom: 0,
          child: Center(
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                for (final (i, name) in _names.indexed)
                  _PageDot(
                    name: name,
                    on: i == at.round(),
                    onTap: () => _go(i),
                  ),
              ],
            ),
          ),
        ),
      ],
    ),
  );

  /// A page's words, [off] pages away from being in front.
  Widget _words(Size size, Widget page, double off) => IgnorePointer(
    ignoring: off.abs() > 0.1,
    child: Opacity(
      opacity: Curves.easeOut.transform(1 - (off.abs() / 0.35).clamp(0, 1)),
      child: Transform.translate(
        offset: Offset(0, -off * 90),
        child: Padding(
          // Above the water where the window is tall enough for it.
          padding: EdgeInsets.only(
            top: 24,
            bottom: math.max(
              24,
              math.min(size.height * 0.165, (size.height - 640) * 0.9),
            ),
          ),
          child: FittedBox(
            fit: BoxFit.scaleDown,
            child: SizedBox(
              width: size.width,
              child: PageBody(child: page),
            ),
          ),
        ),
      ),
    ),
  );

  Widget _plain(Size size) => SingleChildScrollView(
    child: Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        const _PondHero(),
        for (final (i, page) in _pages.indexed)
          DuckBackdrop(
            at: i.toDouble(),
            child: ConstrainedBox(
              constraints: BoxConstraints(minHeight: size.height),
              child: Padding(
                padding: const EdgeInsets.fromLTRB(0, 56, 0, 120),
                child: PageBody(child: page),
              ),
            ),
          ),
      ],
    ),
  );
}

class _PageDot extends StatelessWidget {
  final String name;
  final bool on;
  final VoidCallback onTap;
  const _PageDot({required this.name, required this.on, required this.onTap});

  @override
  Widget build(BuildContext context) => IconButton(
    tooltip: name,
    visualDensity: VisualDensity.compact,
    onPressed: onTap,
    icon: AnimatedContainer(
      duration: const Duration(milliseconds: 300),
      width: 8,
      height: on ? 22 : 8,
      decoration: BoxDecoration(
        color: on ? VD.yellow : context.inkSoft.withValues(alpha: 0.5),
        borderRadius: BorderRadius.circular(4),
      ),
    ),
  );
}

/// One topic: its heading, then what it has to say.
class _Topic extends StatelessWidget {
  final String eyebrow, title;
  final Color color;
  final Widget child;
  const _Topic({
    required this.eyebrow,
    required this.title,
    this.color = VD.orange,
    required this.child,
  });

  @override
  Widget build(BuildContext context) => Column(
    crossAxisAlignment: CrossAxisAlignment.stretch,
    children: [
      _SectionHeader(eyebrow: eyebrow, title: title, color: color),
      const SizedBox(height: 36),
      child,
    ],
  );
}

/// Full-screen hero staged as a pond: copy in the sky, the duck afloat.
class _PondHero extends StatefulWidget {
  /// Goes to the next page; null when the page below is simply scrolled to.
  final VoidCallback? onMore;
  const _PondHero({this.onMore});

  @override
  State<_PondHero> createState() => _PondHeroState();
}

class _PondHeroState extends State<_PondHero> {
  final _pond = PondController();
  final _duckKey = GlobalKey();

  @override
  void dispose() {
    _pond.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final height = MediaQuery.sizeOf(context).height;
    // Taller windows get deeper water; short ones keep room for the words.
    final water = (height - 600).clamp(160.0, 320.0);
    return PondStage(
      waterHeight: water,
      controller: _pond,
      duckKey: _duckKey,
      duckSize: _duckSize,
      roam: (context.width * 0.12).clamp(0, 150),
      scrim: LinearGradient(
        stops: const [0, 0.3, 0.6],
        colors: [
          context.bg.withValues(alpha: 0.8),
          context.bg.withValues(alpha: 0.68),
          context.bg.withValues(alpha: 0),
        ],
      ),
      builder: (context, _) => Stack(
        children: [
          // Fade the deep water into the page background like a shoreline.
          Positioned(
            left: 0,
            right: 0,
            bottom: 0,
            height: 56,
            child: IgnorePointer(
              child: DecoratedBox(
                decoration: BoxDecoration(
                  gradient: LinearGradient(
                    begin: Alignment.topCenter,
                    end: Alignment.bottomCenter,
                    colors: [context.bg.withValues(alpha: 0), context.bg],
                  ),
                ),
              ),
            ),
          ),
          SafeArea(
            bottom: false,
            child: PageBody(
              child: ConstrainedBox(
                constraints: BoxConstraints(
                  minHeight: height - MediaQuery.paddingOf(context).top,
                ),
                child: Column(
                  mainAxisAlignment: MainAxisAlignment.spaceBetween,
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    const VDTopBar(actions: [ThemeToggle()]),
                    _Hero(
                      water: water,
                      // Lifts the words towards the middle of a tall sky.
                      lift: ((height - water - 500) * 0.4).clamp(0.0, 200.0),
                      pond: _pond,
                      duckKey: _duckKey,
                    ),
                  ],
                ),
              ),
            ),
          ),
          if (widget.onMore != null)
            Positioned(
              left: 0,
              right: 0,
              bottom: 16,
              child: Center(
                child: TextButton.icon(
                  onPressed: widget.onMore,
                  icon: const Icon(Icons.keyboard_arrow_down_rounded),
                  iconAlignment: IconAlignment.end,
                  label: const Text('What is VivDuck?'),
                ),
              ),
            ),
        ],
      ),
    );
  }
}

/// The hero duck's size on wide screens.
const _duckSize = 280.0;

class _Hero extends StatelessWidget {
  final double water, lift;
  final PondController pond;
  final GlobalKey duckKey;
  const _Hero({
    required this.water,
    required this.lift,
    required this.pond,
    required this.duckKey,
  });

  @override
  Widget build(BuildContext context) {
    final headline = context.text.displayMedium?.copyWith(height: 1.08);
    void openTeacher() =>
        openGated(context, page: const TeacherScreen(), role: UserRole.teacher);
    final copy = Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        const FadeSlideIn(child: _HeroBadge()),
        const SizedBox(height: 22),
        FadeSlideIn(
          delay: const Duration(milliseconds: 80),
          child: Text.rich(
            TextSpan(
              children: [
                const TextSpan(text: 'Fair, consistent grades.\n'),
                TextSpan(
                  text: 'With the ',
                  style: TextStyle(color: context.ink),
                ),
                WidgetSpan(
                  alignment: PlaceholderAlignment.baseline,
                  baseline: TextBaseline.alphabetic,
                  child: GradientText(child: Text('evidence', style: headline)),
                ),
                const TextSpan(text: ' shown.'),
              ],
            ),
            style: headline,
          ),
        ),
        const SizedBox(height: 20),
        FadeSlideIn(
          delay: const Duration(milliseconds: 160),
          child: ConstrainedBox(
            constraints: const BoxConstraints(maxWidth: 440),
            child: Text(
              'VivDuck grades descriptive answers against a rubric, quotes the '
              'student\'s own words behind every mark, then asks three '
              'follow-up questions to check they understand what they wrote.',
              style: context.text.titleMedium?.copyWith(
                color: context.inkSoft,
                fontWeight: FontWeight.w500,
                height: 1.5,
              ),
            ),
          ),
        ),
        const SizedBox(height: 34),
        FadeSlideIn(
          delay: const Duration(milliseconds: 240),
          child: Wrap(
            spacing: 12,
            runSpacing: 8,
            crossAxisAlignment: WrapCrossAlignment.center,
            children: [
              Shine(
                child: FilledButton.icon(
                  onPressed: () =>
                      openGated(context, page: const SubmitScreen()),
                  icon: const Icon(Icons.play_arrow_rounded),
                  label: const Text('Answer a question'),
                ),
              ),
              OutlinedButton.icon(
                onPressed: openTeacher,
                icon: const Icon(Icons.insights_rounded),
                label: const Text("I'm a teacher"),
              ),
            ],
          ),
        ),
      ],
    );

    // The duck's waterline sits ~14% up from the bottom of its box.
    final duck = Column(
      children: [
        _HeroDuck(key: duckKey, size: _duckSize, pond: pond, x: 0.72),
        SizedBox(height: water - _duckSize * 0.14),
      ],
    );
    return Row(
      crossAxisAlignment: CrossAxisAlignment.end,
      children: [
        Expanded(
          flex: 6,
          child: Padding(
            padding: EdgeInsets.only(bottom: water + 40 + lift),
            child: copy,
          ),
        ),
        const SizedBox(width: 32),
        Expanded(flex: 5, child: duck),
      ],
    );
  }
}

class _HeroDuck extends StatefulWidget {
  final double size;
  final PondController pond;

  /// Duck position across the pond (0..1), for placing ripples.
  final double x;
  const _HeroDuck({
    super.key,
    required this.size,
    required this.pond,
    required this.x,
  });

  @override
  State<_HeroDuck> createState() => _HeroDuckState();
}

class _HeroDuckState extends State<_HeroDuck> {
  bool _alive = true;

  @override
  void initState() {
    super.initState();
    _ripple();
  }

  Future<void> _ripple() async {
    while (_alive) {
      await Future.delayed(const Duration(milliseconds: 3200));
      if (!_alive || !mounted) return;
      widget.pond.ripple(widget.x, strength: 0.9);
    }
  }

  @override
  void dispose() {
    _alive = false;
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    return Column(
      mainAxisSize: MainAxisSize.min,
      children: [
        const SizedBox(
          height: 84,
          child: Align(
            alignment: Alignment.bottomCenter,
            child: WithPondDuck(
              child: _SpeechBubble(text: 'What if the list were not sorted?'),
            ),
          ),
        ),
        const SizedBox(height: 4),
        PondDuckSpot(
          child: Duck(size: widget.size, mood: DuckMood.playful),
        ),
      ],
    );
  }
}

class _SpeechBubble extends StatelessWidget {
  final String text;
  const _SpeechBubble({required this.text});

  @override
  Widget build(BuildContext context) {
    return ConstrainedBox(
      constraints: const BoxConstraints(maxWidth: 320, minHeight: 56),
      child: Container(
        padding: const EdgeInsets.symmetric(horizontal: 18, vertical: 14),
        decoration: BoxDecoration(
          color: context.surface,
          borderRadius: const BorderRadius.only(
            topLeft: Radius.circular(20),
            topRight: Radius.circular(20),
            bottomRight: Radius.circular(20),
            bottomLeft: Radius.circular(6),
          ),
          border: Border.all(color: context.line, width: 1.5),
        ),
        child: Text(
          text,
          textAlign: TextAlign.center,
          style: context.text.titleMedium?.copyWith(
            fontWeight: FontWeight.w700,
          ),
        ),
      ),
    );
  }
}

class _RoleCards extends StatelessWidget {
  const _RoleCards();

  @override
  Widget build(BuildContext context) {
    final cards = [
      _RoleCard(
        icon: Icons.record_voice_over_rounded,
        color: VD.orange,
        title: 'For students',
        body:
            'Pick a question or bring your own. Type or photograph your answer, see why you got every mark, and what to review next.',
        cta: 'Answer a question',
        onTap: () => openGated(context, page: const SubmitScreen()),
      ),
      _RoleCard(
        icon: Icons.groups_rounded,
        color: VD.teal,
        title: 'For teachers',
        body:
            'Set your own questions, grade whole answer sheets, review the unsure grades, and see what the class finds hardest.',
        cta: 'Open dashboard',
        onTap: () => openGated(
          context,
          page: const TeacherScreen(),
          role: UserRole.teacher,
        ),
      ),
    ];
    if (context.isPhone) {
      return Column(children: [cards[0], const SizedBox(height: 16), cards[1]]);
    }
    return IntrinsicHeight(
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Expanded(child: cards[0]),
          const SizedBox(width: 20),
          Expanded(child: cards[1]),
        ],
      ),
    );
  }
}

class _RoleCard extends StatelessWidget {
  final IconData icon;
  final Color color;
  final String title, body, cta;
  final VoidCallback onTap;

  const _RoleCard({
    required this.icon,
    required this.color,
    required this.title,
    required this.body,
    required this.cta,
    required this.onTap,
  });

  @override
  Widget build(BuildContext context) {
    return VDCard(
      onTap: onTap,
      accent: color,
      padding: const EdgeInsets.all(28),
      child: Row(
        children: [
          Container(
            width: 52,
            height: 52,
            decoration: BoxDecoration(
              color: color.withValues(alpha: 0.14),
              borderRadius: BorderRadius.circular(16),
            ),
            child: Icon(icon, color: color, size: 26),
          ),
          const SizedBox(width: 18),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(title, style: context.text.titleLarge),
                const SizedBox(height: 4),
                Text(
                  body,
                  style: context.text.bodyLarge?.copyWith(
                    color: context.inkSoft,
                    height: 1.45,
                  ),
                ),
              ],
            ),
          ),
          const SizedBox(width: 12),
          Tooltip(
            message: cta,
            child: Icon(Icons.arrow_forward_rounded, color: color),
          ),
        ],
      ),
    );
  }
}

class _HeroBadge extends StatefulWidget {
  const _HeroBadge();

  @override
  State<_HeroBadge> createState() => _HeroBadgeState();
}

class _HeroBadgeState extends State<_HeroBadge>
    with SingleTickerProviderStateMixin {
  late final AnimationController _pulse = AnimationController(
    vsync: this,
    duration: const Duration(milliseconds: 1800),
  )..repeat();

  @override
  void dispose() {
    _pulse.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.fromLTRB(10, 7, 14, 7),
      decoration: BoxDecoration(
        color: context.surface.withValues(alpha: context.isDark ? 0.55 : 0.75),
        borderRadius: BorderRadius.circular(99),
        border: Border.all(color: context.line),
      ),
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          SizedBox(
            width: 14,
            height: 14,
            child: AnimatedBuilder(
              animation: _pulse,
              builder: (_, _) => Stack(
                alignment: Alignment.center,
                children: [
                  // Live-signal ping expanding out of the dot.
                  Container(
                    width: 6 + 8 * _pulse.value,
                    height: 6 + 8 * _pulse.value,
                    decoration: BoxDecoration(
                      shape: BoxShape.circle,
                      color: VD.teal.withValues(
                        alpha: 0.5 * (1 - _pulse.value),
                      ),
                    ),
                  ),
                  Container(
                    width: 6,
                    height: 6,
                    decoration: const BoxDecoration(
                      shape: BoxShape.circle,
                      color: VD.teal,
                    ),
                  ),
                ],
              ),
            ),
          ),
          const SizedBox(width: 8),
          Text(
            'Rubric grading for descriptive answers',
            style: TextStyle(
              fontSize: 13,
              fontWeight: FontWeight.w700,
              color: context.inkSoft,
            ),
          ),
        ],
      ),
    );
  }
}

class _SectionHeader extends StatelessWidget {
  final String eyebrow, title;
  final Color color;
  const _SectionHeader({
    required this.eyebrow,
    required this.title,
    this.color = VD.orange,
  });

  @override
  Widget build(BuildContext context) {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Eyebrow(eyebrow, color: color),
        const SizedBox(height: 10),
        Text(
          title,
          style: context.isPhone
              ? context.text.headlineSmall
              : context.text.headlineMedium,
        ),
      ],
    );
  }
}

/// What VivDuck is, in a few sentences.
class _About extends StatelessWidget {
  const _About();

  @override
  Widget build(BuildContext context) {
    final style = context.text.titleMedium?.copyWith(
      color: context.inkSoft,
      fontWeight: FontWeight.w500,
      height: 1.6,
    );
    const header = _SectionHeader(
      eyebrow: 'What is VivDuck',
      title: 'An examiner that asks if you really understand',
      color: VD.teal,
    );
    final body = Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Text(
          'Written answers take a long time to mark, and a good-looking answer '
          "doesn't prove the student understood it. VivDuck helps with both.",
          style: style,
        ),
        const SizedBox(height: 16),
        Text(
          'It marks the answer point by point against a rubric. Then it holds '
          'a short viva, an oral-exam style chat, where a rubber duck asks '
          'about what the student wrote. It works for any subject with '
          'answers in sentences, from computer science to history.',
          style: style,
        ),
      ],
    );
    if (context.isPhone) {
      return Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [header, const SizedBox(height: 20), body],
      );
    }
    return Row(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        const Expanded(flex: 5, child: header),
        const SizedBox(width: 48),
        Expanded(flex: 6, child: body),
      ],
    );
  }
}

/// How grading works behind the scenes (see backend/ai/scoring.js).
class _TrustPoints extends StatelessWidget {
  const _TrustPoints();

  static const _points = [
    (
      Icons.format_quote_rounded,
      'Every mark needs proof',
      "Each mark quotes the student's own words. If the quote isn't really in the answer, it earns nothing.",
      VD.orange,
    ),
    (
      Icons.calculate_outlined,
      'AI never picks the score',
      'AI labels each rubric point solid, partial or missing. Fixed rules turn those labels into marks.',
      VD.yellow,
    ),
    (
      Icons.compare_arrows_rounded,
      'Graded twice',
      "Every answer is graded two times. When the two grades don't agree, a teacher is asked to check.",
      VD.teal,
    ),
    (
      Icons.school_outlined,
      'Teachers decide',
      'Pasted answers and unclear handwriting are flagged too, and a teacher can record their own score.',
      VD.orange,
    ),
  ];

  @override
  Widget build(BuildContext context) {
    final items = [
      for (final p in _points)
        _Step(icon: p.$1, title: p.$2, body: p.$3, color: p.$4),
    ];
    if (context.isPhone) {
      return Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: items.expand((w) => [w, const SizedBox(height: 36)]).toList(),
      );
    }
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        const _MarkedExample(),
        const SizedBox(height: 40),
        Row(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            for (final (i, item) in items.indexed) ...[
              if (i > 0) const SizedBox(width: 32),
              Expanded(child: item),
            ],
          ],
        ),
      ],
    );
  }
}

/// A short answer as VivDuck marks it: each rubric point beside the words that
/// earned it. The marks follow the real rule (backend/ai/scoring.js): solid
/// earns a point's full weight, partial half and missing nothing.
class _MarkedExample extends StatelessWidget {
  const _MarkedExample();

  /// The answer in pieces, each with the colour of the point it is proof for.
  static const _answer = <(String, Color?)>[
    ('Binary search only works on a sorted list.', VD.partial),
    (' ', null),
    (
      'It looks at the middle element and compares it with the target.',
      VD.solid,
    ),
    (' ', null),
    (
      'If the target is bigger it throws away the left half, otherwise the right half.',
      VD.solid,
    ),
  ];

  static const _points = [
    (
      'The list must be sorted, and why',
      'Partial: the reason is missing',
      '1.5 / 3',
      VD.partial,
      Icons.remove_rounded,
    ),
    (
      'Compares the target with the middle',
      'Solid: quoted from the answer',
      '3 / 3',
      VD.solid,
      Icons.check_rounded,
    ),
    (
      "Drops the half that can't hold the target",
      'Solid: quoted from the answer',
      '2 / 2',
      VD.solid,
      Icons.check_rounded,
    ),
    (
      'Takes about log n steps',
      'Missing: no words to quote, so no marks',
      '0 / 2',
      VD.missing,
      Icons.close_rounded,
    ),
  ];

  @override
  Widget build(BuildContext context) {
    final soft = TextStyle(color: context.inkSoft, fontSize: 13.5);
    Widget label(String text) => Text(
      text,
      style: TextStyle(
        fontSize: 11,
        letterSpacing: 1.4,
        fontWeight: FontWeight.w600,
        color: context.inkSoft,
      ),
    );
    return VDCard(
      padding: const EdgeInsets.all(26),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Expanded(
            flex: 5,
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                label('EXAMPLE ANSWER'),
                const SizedBox(height: 8),
                Text(
                  'How does binary search work, and how fast is it?',
                  style: context.text.titleMedium,
                ),
                const SizedBox(height: 14),
                Text.rich(
                  TextSpan(
                    children: [
                      for (final (text, color) in _answer)
                        TextSpan(
                          text: text,
                          style: color == null
                              ? null
                              : TextStyle(
                                  backgroundColor: color.withValues(
                                    alpha: context.isDark ? 0.3 : 0.16,
                                  ),
                                ),
                        ),
                    ],
                  ),
                  style: TextStyle(
                    color: context.ink,
                    fontSize: 16,
                    height: 1.75,
                  ),
                ),
                const SizedBox(height: 18),
                Wrap(
                  crossAxisAlignment: WrapCrossAlignment.center,
                  spacing: 12,
                  children: [
                    Text('6.5 / 10', style: context.text.headlineSmall),
                    Text('the four points added up', style: soft),
                  ],
                ),
              ],
            ),
          ),
          const SizedBox(width: 44),
          Expanded(
            flex: 6,
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                label('HOW IT IS MARKED'),
                const SizedBox(height: 4),
                for (final (i, p) in _points.indexed) ...[
                  if (i > 0) Divider(height: 1, color: context.line),
                  Padding(
                    padding: const EdgeInsets.symmetric(vertical: 10),
                    child: Row(
                      children: [
                        Container(
                          width: 28,
                          height: 28,
                          decoration: BoxDecoration(
                            shape: BoxShape.circle,
                            color: p.$4.withValues(alpha: 0.18),
                          ),
                          child: Icon(p.$5, size: 17, color: p.$4),
                        ),
                        const SizedBox(width: 14),
                        Expanded(
                          child: Column(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              Text(
                                p.$1,
                                style: const TextStyle(
                                  fontSize: 15,
                                  fontWeight: FontWeight.w600,
                                ),
                              ),
                              const SizedBox(height: 2),
                              Text(p.$2, style: soft),
                            ],
                          ),
                        ),
                        const SizedBox(width: 12),
                        Text(
                          p.$3,
                          style: const TextStyle(
                            fontSize: 15,
                            fontWeight: FontWeight.w600,
                          ),
                        ),
                      ],
                    ),
                  ),
                ],
              ],
            ),
          ),
        ],
      ),
    );
  }
}

class _HowItWorks extends StatelessWidget {
  const _HowItWorks();

  static const _steps = [
    (
      Icons.edit_note_rounded,
      'Answer',
      'Type your answer, photograph a handwritten page, or upload a PDF.',
      VD.orange,
    ),
    (
      Icons.fact_check_outlined,
      'Graded with evidence',
      'A score per rubric point, with a comment and the words that earned it.',
      VD.yellow,
    ),
    (
      Icons.forum_outlined,
      'Three follow-ups',
      'One on your weakest point, one what-if, and one false claim to catch. Good answers raise your score.',
      VD.teal,
    ),
  ];

  @override
  Widget build(BuildContext context) {
    final phone = context.isPhone;
    final items = [
      for (var i = 0; i < _steps.length; i++)
        _Step(
          n: i + 1,
          icon: _steps[i].$1,
          title: _steps[i].$2,
          body: _steps[i].$3,
          color: _steps[i].$4,
        ),
    ];
    if (phone) {
      return Column(
        children: items.expand((w) => [w, const SizedBox(height: 36)]).toList(),
      );
    }
    return Row(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        for (var i = 0; i < items.length; i++) ...[
          if (i > 0) const SizedBox(width: 48),
          Expanded(child: items[i]),
        ],
      ],
    );
  }
}

class _AlsoInside extends StatelessWidget {
  const _AlsoInside();

  @override
  Widget build(BuildContext context) => const Row(
    crossAxisAlignment: CrossAxisAlignment.start,
    children: [
      Expanded(
        child: _Step(
          icon: Icons.translate_rounded,
          title: 'Any subject, any language',
          body:
              'Type a question and AI drafts its rubric. Teachers can edit it '
              'before students see it.',
          color: VD.orange,
        ),
      ),
      SizedBox(width: 48),
      Expanded(
        child: _Step(
          icon: Icons.library_books_outlined,
          title: 'Whole answer sheets',
          body:
              'Scan a full exam. Each answer is found, read and graded against '
              'its own rubric, with a total at the end.',
          color: VD.yellow,
        ),
      ),
      SizedBox(width: 48),
      Expanded(
        child: _Step(
          icon: Icons.insights_rounded,
          title: 'Class dashboard',
          body:
              'Scores, answers to review, and the ideas the class is weakest '
              'on, in one place.',
          color: VD.teal,
        ),
      ),
    ],
  );
}

/// Who built VivDuck, how to reach them, and what it is built with.
class _Maker extends StatelessWidget {
  const _Maker();

  /// Public links only: everyone who opens the site sees these.
  static const _links = [
    (Icons.code_rounded, 'GitHub', 'https://github.com/Shivamkrmehta06'),
  ];

  static const _parts = [
    (Icons.devices_rounded, 'App', 'Flutter, for web, Android and iOS'),
    (Icons.dns_outlined, 'Server', 'Node.js and Express, with Postgres'),
    (Icons.auto_awesome_outlined, 'Reading answers', 'Google Gemini'),
    (Icons.water_rounded, 'The pond', 'Three.js, and a hand-drawn duck'),
  ];

  @override
  Widget build(BuildContext context) {
    final soft = context.text.titleMedium?.copyWith(
      color: context.inkSoft,
      fontWeight: FontWeight.w500,
      height: 1.6,
    );
    return Row(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Expanded(
          flex: 5,
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              const _SectionHeader(
                eyebrow: 'Who built it',
                title: 'Shivam Kumar Mehta',
                color: VD.teal,
              ),
              const SizedBox(height: 16),
              Text('Designed and built VivDuck.', style: soft),
              const SizedBox(height: 8),
              Text(
                'Questions, ideas or a bug to report? Get in touch.',
                style: soft,
              ),
              const SizedBox(height: 24),
              Wrap(
                spacing: 12,
                runSpacing: 8,
                children: [
                  for (final (icon, label, url) in _links)
                    OutlinedButton.icon(
                      onPressed: () => launchUrl(Uri.parse(url)),
                      icon: Icon(icon),
                      label: Text(label),
                    ),
                ],
              ),
            ],
          ),
        ),
        const SizedBox(width: 48),
        Expanded(
          flex: 6,
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              const _SectionHeader(
                eyebrow: 'Under the hood',
                title: 'What it is built with',
              ),
              const SizedBox(height: 20),
              for (final (icon, name, what) in _parts)
                Padding(
                  padding: const EdgeInsets.symmetric(vertical: 10),
                  child: Row(
                    children: [
                      Icon(icon, size: 22, color: VD.orange),
                      const SizedBox(width: 16),
                      SizedBox(
                        width: 150,
                        child: Text(name, style: context.text.titleMedium),
                      ),
                      Expanded(
                        child: Text(
                          what,
                          style: TextStyle(
                            color: context.inkSoft,
                            fontSize: 15,
                            height: 1.5,
                          ),
                        ),
                      ),
                    ],
                  ),
                ),
            ],
          ),
        ),
      ],
    );
  }
}

class _Step extends StatelessWidget {
  /// Shown as "STEP n"; null for a point that isn't one of the steps.
  final int? n;
  final IconData icon;
  final String title, body;
  final Color color;
  const _Step({
    this.n,
    required this.icon,
    required this.title,
    required this.body,
    required this.color,
  });

  @override
  Widget build(BuildContext context) {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Container(
          width: 44,
          height: 44,
          decoration: BoxDecoration(
            borderRadius: BorderRadius.circular(14),
            color: color.withValues(alpha: 0.14),
          ),
          child: Icon(icon, size: 22, color: color),
        ),
        const SizedBox(height: 18),
        if (n != null) ...[
          Text(
            'STEP $n',
            style: TextStyle(
              fontSize: 11,
              letterSpacing: 1.4,
              fontWeight: FontWeight.w600,
              color: context.inkSoft.withValues(alpha: 0.7),
            ),
          ),
          const SizedBox(height: 6),
        ],
        Text(title, style: context.text.titleLarge),
        const SizedBox(height: 8),
        Text(
          body,
          style: TextStyle(color: context.inkSoft, height: 1.55, fontSize: 15),
        ),
      ],
    );
  }
}

class _Footer extends StatelessWidget {
  const _Footer();

  @override
  Widget build(BuildContext context) {
    final phone = context.isPhone;
    final tagline = Text(
      'Rubric grading with the evidence shown, and a duck that asks back.',
      textAlign: phone ? TextAlign.center : TextAlign.end,
      style: context.text.bodyMedium?.copyWith(color: context.inkSoft),
    );
    return Column(
      children: [
        Container(
          height: 1,
          decoration: BoxDecoration(
            gradient: LinearGradient(
              colors: [
                context.line.withValues(alpha: 0),
                context.line,
                context.line.withValues(alpha: 0),
              ],
            ),
          ),
        ),
        Padding(
          padding: const EdgeInsets.symmetric(vertical: 28),
          child: phone
              ? Column(
                  children: [
                    const Logo(size: 32),
                    const SizedBox(height: 10),
                    tagline,
                  ],
                )
              : Row(children: [const Logo(size: 32), const Spacer(), tagline]),
        ),
      ],
    );
  }
}

// ── Phone home ───────────────────────────────────────────────────────────────

/// App-style home for phones: one screen, no scrolling. The pond fills the
/// screen, the duck floats on the surface, and the actions sit in the water
/// below it. Every region is sized from the real screen height so nothing
/// can overlap, whatever the phone.
class _PhoneHome extends StatefulWidget {
  const _PhoneHome();

  @override
  State<_PhoneHome> createState() => _PhoneHomeState();
}

class _PhoneHomeState extends State<_PhoneHome> {
  final _pond = PondController();

  @override
  void dispose() {
    _pond.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final bottomInset = MediaQuery.paddingOf(context).bottom;
    return Scaffold(
      body: LayoutBuilder(
        builder: (context, box) {
          // The water band holds the two actions plus breathing room.
          final water = 188.0 + bottomInset;
          return Stack(
            children: [
              Positioned.fill(
                child: PondBackground(waterHeight: water, controller: _pond),
              ),
              SafeArea(
                bottom: false,
                child: Padding(
                  padding: const EdgeInsets.symmetric(horizontal: 20),
                  child: Column(
                    children: [
                      const Row(
                        children: [
                          Logo(size: 34),
                          Spacer(),
                          ThemeToggle(),
                          AccountButton(),
                        ],
                      ),
                      const SizedBox(height: 20),
                      const FadeSlideIn(child: _PhoneGreeting()),
                      // Whatever height is left goes to the duck, which is
                      // sized to fit it and sits exactly on the waterline.
                      Expanded(
                        child: LayoutBuilder(
                          builder: (context, zone) {
                            const bubble = 84.0 + 4;
                            final room = zone.maxHeight - bubble - 12;
                            final size = room.clamp(0.0, 250.0);
                            if (size < 90) return const SizedBox.shrink();
                            // Leftover sky above the speech bubble hosts the
                            // drifting questions, and never overlaps the duck.
                            final sky =
                                zone.maxHeight - bubble - size * 0.86 - 16;
                            return Stack(
                              children: [
                                if (sky > 120)
                                  Positioned(
                                    top: 0,
                                    left: 0,
                                    right: 0,
                                    height: sky,
                                    child: const _DriftingQuestions(),
                                  ),
                                Align(
                                  alignment: Alignment.bottomCenter,
                                  child: Transform.translate(
                                    // The waterline sits ~14% up the duck's
                                    // box.
                                    offset: Offset(0, size * 0.14),
                                    child: _HeroDuck(
                                      size: size,
                                      pond: _pond,
                                      x: 0.5,
                                    ),
                                  ),
                                ),
                              ],
                            );
                          },
                        ),
                      ),
                      SizedBox(height: water),
                    ],
                  ),
                ),
              ),
              Positioned(
                left: 20,
                right: 20,
                bottom: 20 + bottomInset,
                child: const FadeSlideIn(
                  delay: Duration(milliseconds: 160),
                  child: _PhoneActions(),
                ),
              ),
            ],
          );
        },
      ),
    );
  }
}

class _PhoneGreeting extends StatelessWidget {
  const _PhoneGreeting();

  @override
  Widget build(BuildContext context) {
    return ValueListenableBuilder(
      valueListenable: Auth.instance,
      builder: (context, user, _) {
        final first = user?.name.split(' ').first;
        return SizedBox(
          width: double.infinity,
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text(
                first == null
                    ? 'Explain it to the duck.'
                    : 'Welcome back, $first',
                style: context.text.headlineMedium,
              ),
              const SizedBox(height: 6),
              Text(
                'Answer a question and see the evidence behind every mark.',
                style: context.text.bodyLarge?.copyWith(
                  color: context.inkSoft,
                  height: 1.4,
                ),
              ),
            ],
          ),
        );
      },
    );
  }
}

class _PhoneActions extends StatelessWidget {
  const _PhoneActions();

  @override
  Widget build(BuildContext context) {
    // Sits on the water, so the secondary action needs a light label in the
    // dark and a dark one by day to stay readable on teal.
    final onWater = context.isDark ? Colors.white : VD.ink;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        SizedBox(
          height: 56,
          child: Shine(
            child: FilledButton.icon(
              onPressed: () => openGated(context, page: const SubmitScreen()),
              icon: const Icon(Icons.play_arrow_rounded),
              label: const Text('Answer a question'),
            ),
          ),
        ),
        const SizedBox(height: 8),
        TextButton.icon(
          style: TextButton.styleFrom(
            foregroundColor: onWater,
            minimumSize: const Size.fromHeight(48),
          ),
          onPressed: () => openGated(
            context,
            page: const TeacherScreen(),
            role: UserRole.teacher,
          ),
          icon: const Icon(Icons.insights_rounded),
          label: const Text("I'm a teacher"),
        ),
      ],
    );
  }
}

/// The kinds of questions the duck asks, rising through the sky like
/// thoughts: they fade in low, sway as they drift up, and fade out near the
/// top. Each chip shows a new question every time it loops round.
class _DriftingQuestions extends StatefulWidget {
  const _DriftingQuestions();

  @override
  State<_DriftingQuestions> createState() => _DriftingQuestionsState();
}

class _DriftingQuestionsState extends State<_DriftingQuestions>
    with SingleTickerProviderStateMixin {
  static const _questions = [
    'Why is it O(log n)?',
    "What's the base case?",
    'What if the input is empty?',
    'Can you give an example?',
    'Why does the loop stop?',
    'What does 3NF fix?',
    'What would break first?',
    'How would you test it?',
  ];

  /// Seconds for one chip to travel from bottom to top.
  static const _travel = 14.0;

  late final Ticker _ticker;
  double _t = 0;

  @override
  void initState() {
    super.initState();
    _ticker = createTicker(
      (elapsed) => setState(() => _t = elapsed.inMicroseconds / 1e6),
    )..start();
  }

  @override
  void dispose() {
    _ticker.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final still = MediaQuery.disableAnimationsOf(context);
    return IgnorePointer(
      child: LayoutBuilder(
        builder: (context, box) {
          // Enough chips to keep the sky gently busy, spaced so they never
          // stack on top of each other.
          final count = (box.maxHeight / 70).floor().clamp(2, 5);
          return Stack(
            clipBehavior: Clip.hardEdge,
            children: [
              for (var i = 0; i < count; i++)
                _chip(context, i, count, box.biggest, still),
            ],
          );
        },
      ),
    );
  }

  Widget _chip(BuildContext context, int i, int count, Size area, bool still) {
    // Each chip is offset by an equal slice of the cycle.
    final progress = still ? (i + 0.5) / count : _t / _travel + i / count;
    final lap = progress.floor();
    final p = progress - lap; // 0 at the bottom → 1 at the top
    final text = _questions[(i + lap * count) % _questions.length];

    // Alternate left and right edges so neighbours never share a lane and
    // long questions never run off-screen. Sway gently as they rise.
    final sway = still ? 0.0 : math.sin(_t * 0.6 + i * 1.7) * 10;
    final inset = area.width * 0.04 + 10;
    final y = (area.height - 36) * (1 - p);
    // Fade in at the bottom, hold, fade out at the top.
    final opacity = still
        ? 0.9
        : (math.sin(p * math.pi) * 1.6).clamp(0.0, 1.0) * 0.9;
    final scale = 0.92 + 0.08 * math.sin(p * math.pi);

    final left = i.isEven;
    return Positioned(
      left: left ? inset + sway : null,
      right: left ? null : inset - sway,
      top: y,
      child: Opacity(
        opacity: opacity,
        child: Transform.scale(
          scale: scale,
          alignment: left ? Alignment.centerLeft : Alignment.centerRight,
          child: _QuestionChip(text: text, accent: _accentFor(i)),
        ),
      ),
    );
  }

  Color _accentFor(int i) => const [VD.orange, VD.teal, VD.yellow][i % 3];
}

class _QuestionChip extends StatelessWidget {
  final String text;
  final Color accent;
  const _QuestionChip({required this.text, required this.accent});

  @override
  Widget build(BuildContext context) {
    final dark = context.isDark;
    return Container(
      padding: const EdgeInsets.fromLTRB(6, 6, 12, 6),
      decoration: BoxDecoration(
        color: context.surface.withValues(alpha: dark ? 0.55 : 0.7),
        borderRadius: BorderRadius.circular(99),
        border: Border.all(color: context.line.withValues(alpha: 0.8)),
      ),
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          Container(
            width: 20,
            height: 20,
            alignment: Alignment.center,
            decoration: BoxDecoration(
              shape: BoxShape.circle,
              color: accent.withValues(alpha: 0.22),
            ),
            child: Text(
              '?',
              style: TextStyle(
                fontSize: 12,
                fontWeight: FontWeight.w700,
                color: dark ? accent : VD.ink,
              ),
            ),
          ),
          const SizedBox(width: 7),
          Text(
            text,
            style: TextStyle(
              fontSize: 13,
              fontWeight: FontWeight.w700,
              color: context.inkSoft,
            ),
          ),
        ],
      ),
    );
  }
}
