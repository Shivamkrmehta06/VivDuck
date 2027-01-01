import 'dart:async';
import 'dart:math' as math;
import 'dart:ui' show ImageFilter;

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../core/api.dart';
import '../core/auth.dart';
import '../core/duck.dart';
import '../core/effects.dart';
import '../core/pond.dart';
import '../core/pond_stage.dart';
import '../core/theme.dart';
import '../core/widgets.dart';
import '../shell/app_shell.dart' show shellMinWidth;
import '../viva/submit_screen.dart';

enum AuthMode { login, register }

/// Opens [page] if the user is signed in (and has [role], when given);
/// otherwise sends them through the auth screen first.
Future<void> openGated(
  BuildContext context, {
  required Widget page,
  UserRole? role,
}) async {
  final user = Auth.instance.user;
  if (user == null) {
    await Navigator.of(
      context,
    ).push(vdRoute(AuthScreen(requiredRole: role, next: page)));
    return;
  }
  if (role == UserRole.teacher && !user.isTeacher) {
    ScaffoldMessenger.of(context).showSnackBar(
      const SnackBar(
        content: Text('The class dashboard is for teacher accounts.'),
      ),
    );
    return;
  }
  await Navigator.of(context).push(vdRoute(page));
}

/// Login / register, staged as a living pond: the duck floats on animated
/// water, watches you type, hides its eyes for passwords, shakes its head at
/// mistakes and leaps with a splash when you get in.
class AuthScreen extends StatefulWidget {
  final AuthMode initialMode;

  /// Pre-selects this role on register, and is enforced before opening [next].
  final UserRole? requiredRole;

  /// Where to go after signing in. If null, the screen just pops.
  final Widget? next;

  const AuthScreen({
    super.key,
    this.initialMode = AuthMode.login,
    this.requiredRole,
    this.next,
  });

  @override
  State<AuthScreen> createState() => _AuthScreenState();
}

enum _Field { none, name, email, password, code }

/// What the card shows: the form, or one of the steps done by email.
enum _Step { form, code, forgot, reset }

class _AuthScreenState extends State<AuthScreen> {
  final _form = GlobalKey<FormState>();
  final _name = TextEditingController();
  final _email = TextEditingController();
  final _password = TextEditingController();
  final _invite = TextEditingController();
  final _code = TextEditingController();
  final _newPassword = TextEditingController();
  final _inviteFocus = FocusNode();
  final _nameFocus = FocusNode();
  final _emailFocus = FocusNode();
  final _passwordFocus = FocusNode();
  final _codeFocus = FocusNode();
  final _newPasswordFocus = FocusNode();
  final _pond = PondController();
  final _duckKey = GlobalKey();
  final _confetti = ConfettiController();
  final _rand = math.Random();

  late AuthMode _mode = widget.initialMode;
  late UserRole _role = widget.requiredRole ?? UserRole.student;
  _Step _step = _Step.form;
  var _stepForm = GlobalKey<FormState>();

  /// The code last emailed.
  PendingCode? _pending;
  bool _obscure = true;
  bool _busy = false;
  bool _success = false;
  bool _attempted = false;
  String? _error;
  int _shake = 0;
  int _jump = 0;
  int _modeHop = 0;

  late final _watched = [
    _nameFocus,
    _emailFocus,
    _passwordFocus,
    _codeFocus,
    _newPasswordFocus,
  ];
  late final _typed = [_name, _email, _password, _code, _newPassword];

  @override
  void initState() {
    super.initState();
    for (final f in _watched) {
      f.addListener(() => setState(() {}));
    }
    for (final c in _typed) {
      c.addListener(_onType);
    }
  }

  @override
  void dispose() {
    for (final c in [..._typed, _invite]) {
      c.dispose();
    }
    _inviteFocus.dispose();
    for (final f in _watched) {
      f.dispose();
    }
    _pond.dispose();
    _confetti.dispose();
    super.dispose();
  }

  int _lastLen = 0;

  /// Every keystroke drops a ripple near the duck and nudges its gaze.
  void _onType() {
    final len = _typed.fold(0, (n, c) => n + c.text.length);
    if (len != _lastLen) {
      _lastLen = len;
      final x = context.width >= 960
          ? 0.2 + _rand.nextDouble() * 0.12
          : 0.15 + _rand.nextDouble() * 0.7;
      _pond.ripple(x, y: _rand.nextDouble() * 0.4, strength: 0.45);
      setState(() {});
    }
  }

  bool get _register => _mode == AuthMode.register;

  _Field get _focused {
    if (_nameFocus.hasFocus) return _Field.name;
    if (_emailFocus.hasFocus) return _Field.email;
    if (_passwordFocus.hasFocus || _newPasswordFocus.hasFocus) {
      return _Field.password;
    }
    if (_codeFocus.hasFocus) return _Field.code;
    return _Field.none;
  }

  DuckMood get _mood {
    if (_success) return DuckMood.happy;
    if (_busy) return DuckMood.thinking;
    if (_focused == _Field.password) {
      return _obscure ? DuckMood.shy : DuckMood.curious;
    }
    if (_error != null) return DuckMood.curious;
    return DuckMood.idle;
  }

  /// Eyes follow the caret while typing a name, email or code.
  Offset? _gaze(bool beside) {
    final c = switch (_focused) {
      _Field.name => _name,
      _Field.email => _email,
      _Field.code => _code,
      _ => null,
    };
    if (c == null) return null;
    final p = (c.text.length / 28).clamp(0.0, 1.0);
    return beside
        ? Offset(0.55 + p * 0.45, 0.15 + p * 0.5)
        : Offset(-0.8 + p * 1.6, 0.95);
  }

  String get _line {
    if (_success) return "You're signed in.";
    if (_busy) return 'Checking the pond…';
    if (_error != null) return 'Hmm, that didn\'t work. Try again?';
    switch (_focused) {
      case _Field.name:
        final first = _name.text.trim().split(' ').first;
        return first.isEmpty
            ? 'What should I call you?'
            : 'Nice to meet you, $first.';
      case _Field.email:
        return _email.text.contains('@')
            ? 'Looking good…'
            : "What's your email?";
      case _Field.password:
        return _obscure ? "I'm not looking." : 'Ooh, now I can see it…';
      case _Field.code:
        return _code.text.isEmpty ? 'Check your inbox.' : 'Keep going…';
      case _Field.none:
        if (_step == _Step.forgot) return "Forgot it? Let's fix that.";
        if (_step != _Step.form) return 'Check your inbox.';
        return _register ? 'Let\'s set up your account.' : 'Welcome back.';
    }
  }

  void _switchMode(AuthMode m) {
    if (m == _mode) return;
    setState(() {
      _mode = m;
      _error = null;
      _attempted = false;
      _modeHop++;
    });
    _form.currentState?.reset();
  }

  Future<void> _submit() async {
    if (!_valid(_form)) return;
    await _run(
      () => _register
          ? Auth.instance.register(
              name: _name.text,
              email: _email.text,
              password: _password.text,
              role: _role,
              inviteCode: _role == UserRole.teacher ? _invite.text : null,
            )
          : Auth.instance.login(_email.text, _password.text),
      then: _Step.code,
    );
  }

  Future<void> _submitStep() async {
    if (_busy || _success || !_valid(_stepForm)) return;
    await _run(
      () => switch (_step) {
        _Step.forgot => Auth.instance.forgot(_email.text),
        _Step.reset => Auth.instance.reset(
          _pending!,
          _code.text,
          _newPassword.text,
        ),
        _ => Auth.instance.verify(_pending!, _code.text),
      },
      then: _Step.reset,
    );
  }

  void _show(_Step step, {PendingCode? pending}) {
    setState(() {
      _step = step;
      _stepForm = GlobalKey<FormState>();
      _pending = pending;
      _error = null;
      _attempted = false;
    });
    _code.clear();
    _newPassword.clear();
  }

  bool _valid(GlobalKey<FormState> form) {
    FocusScope.of(context).unfocus();
    setState(() => _attempted = true);
    if (form.currentState!.validate()) return true;
    setState(() => _shake++);
    return false;
  }

  /// Runs one request. Shows [then] when it emailed a code, or celebrates
  /// when it signed the user in.
  Future<void> _run(
    Future<PendingCode?> Function() request, {
    required _Step then,
  }) async {
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      final pending = await request();
      if (!mounted) return;
      if (pending != null) {
        setState(() => _busy = false);
        _show(then, pending: pending);
        return;
      }
      TextInput.finishAutofillContext();
      setState(() {
        _busy = false;
        _success = true;
        _jump++;
      });
      _confetti.fire(origin: Offset(context.width >= 960 ? 0.22 : 0.5, 0.45));
      for (var i = 0; i < 4; i++) {
        _pond.ripple(0.15 + i * 0.22, strength: 1.4);
      }
      await Future.delayed(const Duration(milliseconds: 1400));
      if (!mounted) return;
      _continue(Auth.instance.user!);
    } catch (e) {
      if (!mounted) return;
      setState(() {
        _busy = false;
        _attempted = false;
        _shake++;
        _error = e is ApiException
            ? e.message
            : 'Something went wrong. Please try again.';
      });
      // A wrong code: ready to type it again.
      if (_pending != null && e is ApiException && e.status == 401) {
        _code.clear();
        WidgetsBinding.instance.addPostFrameCallback((_) {
          if (mounted) _codeFocus.requestFocus();
        });
      }
    }
  }

  void _continue(AppUser user) {
    final nav = Navigator.of(context);
    final next = widget.next;
    if (next == null) {
      nav.pop(true);
      return;
    }
    if (widget.requiredRole == UserRole.teacher && !user.isTeacher) {
      nav.pop();
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          content: Text(
            'Welcome, ${user.firstName}! The class dashboard is for teacher accounts.',
          ),
        ),
      );
      return;
    }
    // On big screens the home becomes the workspace once signed in, and its
    // composer replaces the separate submit page.
    if (next is SubmitScreen && context.width >= shellMinWidth) {
      nav.popUntil((r) => r.isFirst);
      return;
    }
    nav.pushReplacement(vdRoute(next));
  }

  Future<void> _useDemo(String email, String password) async {
    _switchMode(AuthMode.login);
    setState(() {
      _email.text = email;
      _password.text = password;
    });
    await _submit();
  }

  @override
  Widget build(BuildContext context) {
    final wide = context.width >= 960;
    Widget card({bool in3D = false}) => Shake(
      signal: _shake,
      child: _GlassCard(
        solid: in3D,
        child: _step != _Step.form
            ? _StepBody(
                key: ValueKey((_step, _pending?.id)),
                formKey: _stepForm,
                step: _step,
                pending: _pending,
                autovalidate: _attempted,
                email: _email,
                code: _code,
                password: _newPassword,
                emailFocus: _emailFocus,
                codeFocus: _codeFocus,
                passwordFocus: _newPasswordFocus,
                obscure: _obscure,
                busy: _busy,
                success: _success,
                error: _error,
                onToggleObscure: () => setState(() => _obscure = !_obscure),
                onSubmit: _submitStep,
                onResend: () =>
                    _run(() => Auth.instance.resend(_pending!), then: _step),
                onBack: () => _show(_Step.form),
              )
            : _FormBody(
                formKey: _form,
                autovalidate: _attempted,
                mode: _mode,
                modeHop: _modeHop,
                role: _role,
                lockedRole: widget.requiredRole,
                name: _name,
                email: _email,
                password: _password,
                invite: _invite,
                inviteFocus: _inviteFocus,
                nameFocus: _nameFocus,
                emailFocus: _emailFocus,
                passwordFocus: _passwordFocus,
                obscure: _obscure,
                busy: _busy,
                success: _success,
                error: _error,
                onMode: _switchMode,
                onRole: (r) => setState(() => _role = r),
                onToggleObscure: () => setState(() => _obscure = !_obscure),
                onSubmit: _submit,
                onForgot: () => _show(_Step.forgot),
                onDemo: _useDemo,
              ),
      ),
    );

    Widget duck() => Duck(
      size: wide ? 300 : 150,
      mood: _mood,
      gaze: _gaze(wide),
      shakeSignal: _shake,
      jumpSignal: _jump,
      ripples: !wide,
    );

    return Scaffold(
      body: Confetti(
        controller: _confetti,
        child: wide
            ? PondStage(
                waterLevel: 0.3,
                controller: _pond,
                duckKey: _duckKey,
                duckSize: 300,
                roam: (context.width * 0.09).clamp(0, 180),
                mood: _mood,
                gaze: _gaze(wide),
                shakeSignal: _shake,
                jumpSignal: _jump,
                ripples: true,
                scrim: LinearGradient(
                  begin: Alignment.topCenter,
                  end: Alignment.bottomCenter,
                  stops: const [0, 0.25, 0.45],
                  colors: [
                    context.bg.withValues(alpha: 0.6),
                    context.bg.withValues(alpha: 0.45),
                    context.bg.withValues(alpha: 0),
                  ],
                ),
                builder: (context, in3D) => SafeArea(
                  child: _WideLayout(
                    register: _register,
                    line: _line,
                    duck: KeyedSubtree(
                      key: _duckKey,
                      child: PondDuckSpot(child: duck()),
                    ),
                    card: card(in3D: in3D),
                  ),
                ),
              )
            : PondBackground(
                waterLevel: 0.16,
                controller: _pond,
                child: SafeArea(
                  child: _NarrowLayout(line: _line, duck: duck(), card: card()),
                ),
              ),
      ),
    );
  }
}

// ── Layouts ──────────────────────────────────────────────────────────────────

class _WideLayout extends StatelessWidget {
  final bool register;
  final String line;
  final Widget duck, card;
  const _WideLayout({
    required this.register,
    required this.line,
    required this.duck,
    required this.card,
  });

  // Top-bar geometry. The headline copy starts where the logo starts, so the
  // back button gets a fixed size instead of the platform's density default.
  static const _gutter = 32.0;
  static const _backSize = 48.0;
  static const _backGap = 4.0;
  static const _copyInset = _gutter + _backSize + _backGap;

  @override
  Widget build(BuildContext context) {
    return LayoutBuilder(
      builder: (context, box) {
        // Seat the duck so its belly sits on the water surface (30% from the bottom).
        final surfaceFromBottom = box.maxHeight * 0.3;
        return Stack(
          children: [
            Positioned(
              left: _gutter,
              top: 12,
              child: Row(
                children: [
                  IconButton(
                    tooltip: 'Back',
                    visualDensity: VisualDensity.standard,
                    constraints: const BoxConstraints.tightFor(
                      width: _backSize,
                      height: _backSize,
                    ),
                    onPressed: () => Navigator.of(context).maybePop(),
                    icon: const Icon(Icons.arrow_back_rounded),
                  ),
                  const SizedBox(width: _backGap),
                  const Logo(size: 44),
                ],
              ),
            ),
            const Positioned(right: 24, top: 16, child: ThemeToggle()),
            // Left: headline in the sky, duck on the water
            Positioned(
              left: 0,
              top: 0,
              bottom: 0,
              width: box.maxWidth * 0.48,
              child: Column(
                children: [
                  SizedBox(height: box.maxHeight * 0.13),
                  // Pin the copy to the logo's left edge so swapping headlines
                  // never shifts it sideways.
                  Container(
                    width: double.infinity,
                    padding: const EdgeInsets.only(left: _copyInset, right: 48),
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        WaveText(
                          register
                              ? 'Create your account'
                              : 'Sign in to VivDuck',
                          style: context.text.displayMedium?.copyWith(
                            height: 1.05,
                          ),
                        ),
                        const SizedBox(height: 12),
                        AnimatedSwitcher(
                          duration: const Duration(milliseconds: 300),
                          layoutBuilder: (current, previous) => Stack(
                            alignment: Alignment.topLeft,
                            children: [...previous, ?current],
                          ),
                          child: Text(
                            register
                                ? 'Answer questions, keep every graded report and see exactly what to review next.'
                                : 'Pick up where you left off. The duck has questions.',
                            key: ValueKey(register),
                            style: context.text.titleMedium?.copyWith(
                              color: context.inkSoft,
                              fontWeight: FontWeight.w600,
                              height: 1.5,
                            ),
                          ),
                        ),
                      ],
                    ),
                  ),
                  const Spacer(),
                  WithPondDuck(child: SpeechBubble(text: line)),
                  const SizedBox(height: 6),
                  duck,
                  SizedBox(height: surfaceFromBottom - 300 * 0.16),
                ],
              ),
            ),
            // Right: the floating card
            Positioned(
              right: 0,
              top: 0,
              bottom: 0,
              width: box.maxWidth * 0.52,
              child: Center(
                child: SingleChildScrollView(
                  padding: const EdgeInsets.fromLTRB(24, 72, 48, 32),
                  child: ConstrainedBox(
                    constraints: const BoxConstraints(maxWidth: 460),
                    child: Bob(amplitude: 5, child: card),
                  ),
                ),
              ),
            ),
          ],
        );
      },
    );
  }
}

class _NarrowLayout extends StatelessWidget {
  final String line;
  final Widget duck, card;
  const _NarrowLayout({
    required this.line,
    required this.duck,
    required this.card,
  });

  @override
  Widget build(BuildContext context) {
    return SingleChildScrollView(
      child: PageBody(
        maxWidth: 520,
        child: Column(
          children: [
            VDTopBar(
              showBack: true,
              showAccount: false,
              actions: const [ThemeToggle()],
            ),
            SpeechBubble(text: line, compact: true),
            duck,
            const SizedBox(height: 4),
            Bob(amplitude: 3, child: card),
            const SizedBox(height: 120),
          ],
        ),
      ),
    );
  }
}

// ── Pieces ───────────────────────────────────────────────────────────────────

/// Frosted glass panel that lets the pond show through.
class _GlassCard extends StatelessWidget {
  final Widget child;

  /// More solid over the 3D pond, which the blur can't reach.
  final bool solid;
  const _GlassCard({required this.child, this.solid = false});

  @override
  Widget build(BuildContext context) {
    final dark = context.isDark;
    return Container(
      decoration: BoxDecoration(
        borderRadius: BorderRadius.circular(16),
        boxShadow: [
          BoxShadow(
            color: (dark ? Colors.black : const Color(0xFF2A7F7A)).withValues(
              alpha: dark ? 0.4 : 0.18,
            ),
            blurRadius: 40,
            offset: const Offset(0, 18),
          ),
        ],
      ),
      child: ClipRRect(
        borderRadius: BorderRadius.circular(16),
        child: BackdropFilter(
          filter: ImageFilter.blur(sigmaX: 18, sigmaY: 18),
          child: Container(
            padding: const EdgeInsets.all(26),
            decoration: BoxDecoration(
              borderRadius: BorderRadius.circular(28),
              color: (dark ? VD.darkSurface : Colors.white).withValues(
                alpha: solid ? 0.9 : (dark ? 0.72 : 0.78),
              ),
              border: Border.all(
                color: Colors.white.withValues(alpha: dark ? 0.08 : 0.7),
                width: 1.5,
              ),
            ),
            child: child,
          ),
        ),
      ),
    );
  }
}

/// Speech bubble that pops when its text changes.
class SpeechBubble extends StatelessWidget {
  final String text;
  final bool compact;
  const SpeechBubble({super.key, required this.text, this.compact = false});

  @override
  Widget build(BuildContext context) {
    return SizedBox(
      height: compact ? 52 : 64,
      child: AnimatedSwitcher(
        duration: const Duration(milliseconds: 380),
        switchInCurve: Curves.elasticOut,
        switchOutCurve: Curves.easeIn,
        transitionBuilder: (c, a) => ScaleTransition(
          scale: Tween(begin: 0.6, end: 1.0).animate(a),
          alignment: Alignment.bottomCenter,
          child: FadeTransition(opacity: a, child: c),
        ),
        layoutBuilder: (current, previous) => Stack(
          alignment: Alignment.bottomCenter,
          children: [...previous, ?current],
        ),
        child: Container(
          key: ValueKey(text),
          padding: EdgeInsets.symmetric(
            horizontal: 18,
            vertical: compact ? 10 : 13,
          ),
          decoration: BoxDecoration(
            color: context.surface,
            borderRadius: const BorderRadius.only(
              topLeft: Radius.circular(20),
              topRight: Radius.circular(20),
              bottomRight: Radius.circular(20),
              bottomLeft: Radius.circular(6),
            ),
            border: Border.all(color: context.line, width: 1.5),
            boxShadow: [
              BoxShadow(
                color: Colors.black.withValues(alpha: 0.06),
                blurRadius: 12,
                offset: const Offset(0, 4),
              ),
            ],
          ),
          child: Text(
            text,
            style: context.text.titleMedium?.copyWith(
              fontWeight: FontWeight.w600,
            ),
          ),
        ),
      ),
    );
  }
}

/// Letters drop in one by one (with a little bounce) whenever [text] changes.
class WaveText extends StatefulWidget {
  final String text;
  final TextStyle? style;

  /// Drive the animation from outside (0..1) instead of the built-in timer.
  final double? progress;

  /// Optional colour for the letter at an index (null keeps the style's).
  final Color? Function(int index)? colorOf;
  const WaveText(
    this.text, {
    super.key,
    this.style,
    this.progress,
    this.colorOf,
  });

  @override
  State<WaveText> createState() => _WaveTextState();
}

class _WaveTextState extends State<WaveText>
    with SingleTickerProviderStateMixin {
  late final AnimationController _c = AnimationController(
    vsync: this,
    duration: const Duration(milliseconds: 1100),
  )..forward();

  @override
  void didUpdateWidget(covariant WaveText old) {
    super.didUpdateWidget(old);
    if (old.text != widget.text) _c.forward(from: 0);
  }

  @override
  void dispose() {
    _c.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final chars = widget.text.characters.toList();
    // Group letters into words (each space stays on its own) so lines only
    // break between words, never inside one.
    final words = <List<int>>[];
    for (var i = 0; i < chars.length; i++) {
      if (chars[i] == ' ' || words.isEmpty || chars[words.last.last] == ' ') {
        words.add([i]);
      } else {
        words.last.add(i);
      }
    }
    Widget letter(int i) {
      final start = i / chars.length * 0.5;
      final v = widget.progress ?? _c.value;
      final p = ((v - start) / 0.5).clamp(0.0, 1.0);
      final e = Curves.elasticOut.transform(p);
      return Opacity(
        opacity: p.clamp(0.0, 1.0),
        child: Transform.translate(
          offset: Offset(0, (1 - e) * -28),
          child: Text(
            chars[i],
            style: widget.style?.copyWith(
              color: chars[i] == '.' || chars[i] == '!'
                  ? VD.orange
                  : widget.colorOf?.call(i),
            ),
          ),
        ),
      );
    }

    return AnimatedBuilder(
      animation: _c,
      builder: (context, _) => Wrap(
        children: [
          for (final w in words)
            Row(
              mainAxisSize: MainAxisSize.min,
              children: [for (final i in w) letter(i)],
            ),
        ],
      ),
    );
  }
}

class _FormBody extends StatelessWidget {
  final GlobalKey<FormState> formKey;
  final bool autovalidate;
  final AuthMode mode;
  final int modeHop;
  final UserRole role;
  final UserRole? lockedRole;
  final TextEditingController name, email, password, invite;
  final FocusNode nameFocus, emailFocus, passwordFocus, inviteFocus;
  final bool obscure, busy, success;
  final String? error;
  final ValueChanged<AuthMode> onMode;
  final ValueChanged<UserRole> onRole;
  final VoidCallback onToggleObscure, onSubmit, onForgot;
  final Future<void> Function(String email, String password) onDemo;

  const _FormBody({
    required this.formKey,
    required this.autovalidate,
    required this.mode,
    required this.modeHop,
    required this.role,
    required this.lockedRole,
    required this.name,
    required this.email,
    required this.password,
    required this.invite,
    required this.inviteFocus,
    required this.nameFocus,
    required this.emailFocus,
    required this.passwordFocus,
    required this.obscure,
    required this.busy,
    required this.success,
    required this.error,
    required this.onMode,
    required this.onRole,
    required this.onToggleObscure,
    required this.onSubmit,
    required this.onForgot,
    required this.onDemo,
  });

  bool get _register => mode == AuthMode.register;

  @override
  Widget build(BuildContext context) {
    return Form(
      key: formKey,
      autovalidateMode: autovalidate
          ? AutovalidateMode.onUserInteraction
          : AutovalidateMode.disabled,
      child: AutofillGroup(
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            _DuckTabs(
              mode: mode,
              hop: modeHop,
              onChanged: busy ? null : onMode,
            ),
            const SizedBox(height: 22),
            AnimatedSize(
              duration: const Duration(milliseconds: 360),
              curve: Curves.easeOutCubic,
              alignment: Alignment.topCenter,
              child: _register
                  ? FadeSlideIn(
                      key: const ValueKey('reg'),
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.stretch,
                        children: [
                          const _Label('I am a'),
                          const SizedBox(height: 8),
                          _RolePicker(
                            role: role,
                            locked: lockedRole,
                            onChanged: busy ? null : onRole,
                          ),
                          if (role == UserRole.teacher) ...[
                            const SizedBox(height: 16),
                            const _Label('Teacher invite code'),
                            const SizedBox(height: 8),
                            _GlowField(
                              focus: inviteFocus,
                              icon: Icons.key_rounded,
                              child: TextFormField(
                                controller: invite,
                                focusNode: inviteFocus,
                                enabled: !busy,
                                textInputAction: TextInputAction.next,
                                autocorrect: false,
                                decoration: const InputDecoration(
                                  hintText: 'From your school admin',
                                ),
                              ),
                            ),
                          ],
                          const SizedBox(height: 16),
                          const _Label('Full name'),
                          const SizedBox(height: 8),
                          _GlowField(
                            focus: nameFocus,
                            icon: Icons.person_outline_rounded,
                            child: TextFormField(
                              controller: name,
                              focusNode: nameFocus,
                              enabled: !busy,
                              textInputAction: TextInputAction.next,
                              textCapitalization: TextCapitalization.words,
                              autofillHints: const [AutofillHints.name],
                              decoration: const InputDecoration(
                                hintText: 'e.g. Alice Nguyen',
                              ),
                              validator: (v) => (v == null || v.trim().isEmpty)
                                  ? 'Tell the duck your name'
                                  : null,
                            ),
                          ),
                          const SizedBox(height: 16),
                        ],
                      ),
                    )
                  : const SizedBox(width: double.infinity),
            ),
            const _Label('Email'),
            const SizedBox(height: 8),
            _GlowField(
              focus: emailFocus,
              icon: Icons.alternate_email_rounded,
              child: TextFormField(
                controller: email,
                focusNode: emailFocus,
                enabled: !busy,
                keyboardType: TextInputType.emailAddress,
                textInputAction: TextInputAction.next,
                autocorrect: false,
                autofillHints: const [AutofillHints.email],
                decoration: const InputDecoration(hintText: 'you@school.edu'),
                validator: _emailProblem,
              ),
            ),
            const SizedBox(height: 16),
            const _Label('Password'),
            const SizedBox(height: 8),
            _PasswordField(
              controller: password,
              focus: passwordFocus,
              isNew: _register,
              obscure: obscure,
              busy: busy,
              onToggleObscure: onToggleObscure,
              onSubmit: onSubmit,
            ),
            if (_register) ...[
              const SizedBox(height: 10),
              _StrengthMeter(controller: password),
            ] else if (!Auth.instance.isDemo)
              Align(
                alignment: Alignment.centerRight,
                child: TextButton(
                  onPressed: busy ? null : onForgot,
                  child: const Text('Forgot password?'),
                ),
              ),
            AnimatedSize(
              duration: const Duration(milliseconds: 220),
              child: error == null
                  ? const SizedBox(width: double.infinity)
                  : Padding(
                      padding: const EdgeInsets.only(top: 16),
                      child: _ErrorBanner(message: error!),
                    ),
            ),
            const SizedBox(height: 22),
            _SubmitButton(
              label: _register ? 'Create account' : 'Log in',
              busy: busy,
              success: success,
              onPressed: onSubmit,
            ),
            const SizedBox(height: 10),
            Center(
              child: Wrap(
                crossAxisAlignment: WrapCrossAlignment.center,
                children: [
                  Text(
                    _register ? 'Already have an account?' : 'New to VivDuck?',
                    style: TextStyle(color: context.inkSoft),
                  ),
                  TextButton(
                    onPressed: busy
                        ? null
                        : () => onMode(
                            _register ? AuthMode.login : AuthMode.register,
                          ),
                    child: Text(_register ? 'Log in' : 'Create an account'),
                  ),
                ],
              ),
            ),
            if (Auth.instance.isDemo) _DemoAccounts(busy: busy, onDemo: onDemo),
          ],
        ),
      ),
    );
  }
}

String? _emailProblem(String? v) {
  final t = v?.trim() ?? '';
  if (t.isEmpty) return 'Enter your email';
  if (!RegExp(r'^[^@\s]+@[^@\s]+\.[^@\s]+$').hasMatch(t)) {
    return "That doesn't look like an email";
  }
  return null;
}

class _PasswordField extends StatelessWidget {
  final TextEditingController controller;
  final FocusNode focus;

  /// Being chosen now, rather than one the user already has.
  final bool isNew;
  final bool obscure, busy;
  final VoidCallback onToggleObscure, onSubmit;
  const _PasswordField({
    required this.controller,
    required this.focus,
    required this.isNew,
    required this.obscure,
    required this.busy,
    required this.onToggleObscure,
    required this.onSubmit,
  });

  @override
  Widget build(BuildContext context) => _GlowField(
    focus: focus,
    icon: Icons.lock_outline_rounded,
    child: TextFormField(
      controller: controller,
      focusNode: focus,
      enabled: !busy,
      obscureText: obscure,
      textInputAction: TextInputAction.done,
      onFieldSubmitted: (_) => onSubmit(),
      autofillHints: [
        isNew ? AutofillHints.newPassword : AutofillHints.password,
      ],
      decoration: InputDecoration(
        hintText: isNew ? 'At least 8 characters' : 'Your password',
        suffixIcon: IconButton(
          tooltip: obscure ? 'Show password' : 'Hide password',
          onPressed: onToggleObscure,
          icon: AnimatedSwitcher(
            duration: const Duration(milliseconds: 200),
            transitionBuilder: (c, a) => ScaleTransition(scale: a, child: c),
            child: Icon(
              obscure
                  ? Icons.visibility_outlined
                  : Icons.visibility_off_outlined,
              key: ValueKey(obscure),
            ),
          ),
        ),
      ),
      validator: (v) {
        if (v == null || v.isEmpty) return 'Enter your password';
        if (isNew && v.length < 8) return 'Use at least 8 characters';
        return null;
      },
    ),
  );
}

/// The steps done by email: entering the code, asking for one after
/// forgetting the password, and choosing a new password with it.
class _StepBody extends StatelessWidget {
  final GlobalKey<FormState> formKey;
  final _Step step;
  final PendingCode? pending;
  final TextEditingController email, code, password;
  final FocusNode emailFocus, codeFocus, passwordFocus;
  final bool autovalidate, obscure, busy, success;
  final String? error;
  final VoidCallback onToggleObscure, onSubmit, onResend, onBack;

  const _StepBody({
    super.key,
    required this.formKey,
    required this.step,
    required this.pending,
    required this.autovalidate,
    required this.email,
    required this.code,
    required this.password,
    required this.emailFocus,
    required this.codeFocus,
    required this.passwordFocus,
    required this.obscure,
    required this.busy,
    required this.success,
    required this.error,
    required this.onToggleObscure,
    required this.onSubmit,
    required this.onResend,
    required this.onBack,
  });

  @override
  Widget build(BuildContext context) {
    final to = pending?.email;
    final (title, body, action) = switch (step) {
      _Step.forgot => (
        'Forgot your password?',
        "Enter your account's email and we'll send you a code to choose a new one.",
        'Send the code',
      ),
      _Step.reset => (
        'Choose a new password',
        'If $to has an account, a 6-digit code is on its way there. Look in Spam too.',
        'Save and sign in',
      ),
      _ => (
        'Check your email',
        'We sent a 6-digit code to $to. Look in Spam too.',
        'Continue',
      ),
    };
    return Form(
      key: formKey,
      autovalidateMode: autovalidate
          ? AutovalidateMode.onUserInteraction
          : AutovalidateMode.disabled,
      child: FadeSlideIn(
        child: AutofillGroup(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Text(title, style: context.text.headlineSmall),
              const SizedBox(height: 8),
              Text(body, style: TextStyle(color: context.inkSoft, height: 1.5)),
              const SizedBox(height: 22),
              if (step == _Step.forgot) ...[
                const _Label('Email'),
                const SizedBox(height: 8),
                _GlowField(
                  focus: emailFocus,
                  icon: Icons.alternate_email_rounded,
                  child: TextFormField(
                    controller: email,
                    focusNode: emailFocus,
                    autofocus: true,
                    enabled: !busy,
                    keyboardType: TextInputType.emailAddress,
                    textInputAction: TextInputAction.done,
                    onFieldSubmitted: (_) => onSubmit(),
                    autocorrect: false,
                    autofillHints: const [AutofillHints.email],
                    decoration: const InputDecoration(
                      hintText: 'you@school.edu',
                    ),
                    validator: _emailProblem,
                  ),
                ),
              ] else ...[
                const _Label('6-digit code'),
                const SizedBox(height: 8),
                _GlowField(
                  focus: codeFocus,
                  icon: Icons.mark_email_read_outlined,
                  child: TextFormField(
                    controller: code,
                    focusNode: codeFocus,
                    autofocus: true,
                    enabled: !busy,
                    keyboardType: TextInputType.number,
                    textInputAction: TextInputAction.done,
                    autofillHints: const [AutofillHints.oneTimeCode],
                    inputFormatters: [
                      FilteringTextInputFormatter.digitsOnly,
                      LengthLimitingTextInputFormatter(6),
                    ],
                    style: const TextStyle(
                      fontSize: 20,
                      fontWeight: FontWeight.w600,
                      letterSpacing: 6,
                    ),
                    onChanged: (v) {
                      if (v.length < 6) return;
                      step == _Step.reset
                          ? passwordFocus.requestFocus()
                          : onSubmit();
                    },
                    onFieldSubmitted: (_) => onSubmit(),
                    validator: (v) =>
                        v?.length == 6 ? null : 'Enter all 6 digits',
                  ),
                ),
              ],
              if (step == _Step.reset) ...[
                const SizedBox(height: 16),
                const _Label('New password'),
                const SizedBox(height: 8),
                _PasswordField(
                  controller: password,
                  focus: passwordFocus,
                  isNew: true,
                  obscure: obscure,
                  busy: busy,
                  onToggleObscure: onToggleObscure,
                  onSubmit: onSubmit,
                ),
                const SizedBox(height: 10),
                _StrengthMeter(controller: password),
              ],
              if (error != null) ...[
                const SizedBox(height: 16),
                _ErrorBanner(message: error!),
              ],
              const SizedBox(height: 22),
              _SubmitButton(
                label: action,
                busy: busy,
                success: success,
                onPressed: onSubmit,
              ),
              const SizedBox(height: 10),
              Wrap(
                alignment: WrapAlignment.spaceBetween,
                children: [
                  TextButton(
                    onPressed: busy || success ? null : onBack,
                    child: const Text('Back'),
                  ),
                  if (step != _Step.forgot)
                    _ResendButton(onPressed: busy || success ? null : onResend),
                ],
              ),
            ],
          ),
        ),
      ),
    );
  }
}

/// "Send a new code", which the server allows a minute after the last one.
class _ResendButton extends StatefulWidget {
  final VoidCallback? onPressed;
  const _ResendButton({required this.onPressed});

  @override
  State<_ResendButton> createState() => _ResendButtonState();
}

class _ResendButtonState extends State<_ResendButton> {
  int _wait = 60;
  late final Timer _timer = Timer.periodic(const Duration(seconds: 1), (t) {
    setState(() => _wait--);
    if (_wait <= 0) t.cancel();
  });

  @override
  void initState() {
    super.initState();
    _timer;
  }

  @override
  void dispose() {
    _timer.cancel();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => TextButton(
    onPressed: _wait > 0 ? null : widget.onPressed,
    child: Text(_wait > 0 ? 'New code in $_wait s' : 'Send a new code'),
  );
}

/// Log in / Register switch where a little duck swims to the selected side.
class _DuckTabs extends StatelessWidget {
  final AuthMode mode;
  final int hop;
  final ValueChanged<AuthMode>? onChanged;
  const _DuckTabs({
    required this.mode,
    required this.hop,
    required this.onChanged,
  });

  @override
  Widget build(BuildContext context) {
    final right = mode == AuthMode.register;
    return SizedBox(
      height: 76,
      child: Stack(
        clipBehavior: Clip.none,
        children: [
          Positioned(
            left: 0,
            right: 0,
            bottom: 0,
            height: 54,
            child: Container(
              decoration: BoxDecoration(
                color: context.isDark
                    ? VD.darkBg.withValues(alpha: 0.7)
                    : VD.tealSoft.withValues(alpha: 0.7),
                borderRadius: BorderRadius.circular(18),
              ),
            ),
          ),
          // Sliding pill + its rider duck
          AnimatedAlign(
            duration: const Duration(milliseconds: 650),
            curve: Curves.easeInOutCubic,
            alignment: right ? Alignment.bottomRight : Alignment.bottomLeft,
            child: FractionallySizedBox(
              widthFactor: 0.5,
              child: SizedBox(
                height: 76,
                child: Stack(
                  clipBehavior: Clip.none,
                  children: [
                    Positioned(
                      left: 5,
                      right: 5,
                      bottom: 5,
                      height: 44,
                      child: Container(
                        decoration: BoxDecoration(
                          color: context.surface,
                          borderRadius: BorderRadius.circular(8),
                          border: Border.all(color: context.line),
                          boxShadow: [
                            BoxShadow(
                              color: Colors.black.withValues(alpha: 0.08),
                              blurRadius: 3,
                              offset: const Offset(0, 1),
                            ),
                          ],
                        ),
                      ),
                    ),
                    Positioned(
                      right: 10,
                      top: -2,
                      child: Transform.flip(
                        // Face the direction it's swimming.
                        flipX: right,
                        child: Duck(
                          size: 44,
                          mood: DuckMood.happy,
                          jumpSignal: hop,
                          quackOnTap: false,
                          followPointer: false,
                          ripples: false,
                        ),
                      ),
                    ),
                  ],
                ),
              ),
            ),
          ),
          Positioned(
            left: 0,
            right: 0,
            bottom: 0,
            height: 54,
            child: Row(
              children: [
                for (final (m, label) in const [
                  (AuthMode.login, 'Log in'),
                  (AuthMode.register, 'Register'),
                ])
                  Expanded(
                    child: Semantics(
                      button: true,
                      selected: mode == m,
                      child: InkWell(
                        borderRadius: BorderRadius.circular(14),
                        onTap: onChanged == null ? null : () => onChanged!(m),
                        child: Center(
                          child: AnimatedDefaultTextStyle(
                            duration: const Duration(milliseconds: 250),
                            style: TextStyle(
                              fontWeight: FontWeight.w600,
                              fontSize: 14.5,
                              color: mode == m ? context.ink : context.inkSoft,
                            ),
                            child: Text(label),
                          ),
                        ),
                      ),
                    ),
                  ),
              ],
            ),
          ),
        ],
      ),
    );
  }
}

/// Wraps a field so it glows and its icon bobs while focused.
class _GlowField extends StatelessWidget {
  final FocusNode focus;
  final IconData icon;
  final Widget child;
  const _GlowField({
    required this.focus,
    required this.icon,
    required this.child,
  });

  @override
  Widget build(BuildContext context) {
    final on = focus.hasFocus;
    return AnimatedContainer(
      duration: const Duration(milliseconds: 250),
      decoration: BoxDecoration(borderRadius: BorderRadius.circular(14)),
      child: Stack(
        children: [
          _PrefixPad(child: child),
          Positioned(
            left: 14,
            top: 17,
            child: IgnorePointer(
              child: AnimatedScale(
                scale: 1,
                duration: const Duration(milliseconds: 150),
                child: Icon(
                  icon,
                  size: 20,
                  color: on ? context.ink : context.inkSoft,
                ),
              ),
            ),
          ),
        ],
      ),
    );
  }
}

class _PrefixPad extends StatelessWidget {
  final Widget child;
  const _PrefixPad({required this.child});

  @override
  Widget build(BuildContext context) {
    final base = Theme.of(context).inputDecorationTheme;
    return Theme(
      data: Theme.of(context).copyWith(
        inputDecorationTheme: base.copyWith(
          contentPadding: const EdgeInsets.fromLTRB(50, 16, 16, 16),
        ),
      ),
      child: child,
    );
  }
}

class _SubmitButton extends StatelessWidget {
  final String label;
  final bool busy, success;
  final VoidCallback onPressed;
  const _SubmitButton({
    required this.label,
    required this.busy,
    required this.success,
    required this.onPressed,
  });

  @override
  Widget build(BuildContext context) {
    final button = AnimatedContainer(
      duration: const Duration(milliseconds: 300),
      height: 48,
      child: FilledButton(
        onPressed: busy || success ? null : onPressed,
        style: FilledButton.styleFrom(
          disabledBackgroundColor: success
              ? VD.solid
              : Theme.of(context).colorScheme.primary.withValues(alpha: 0.6),
          disabledForegroundColor: Colors.white,
          textStyle: const TextStyle(fontWeight: FontWeight.w600, fontSize: 15),
        ),
        child: AnimatedSwitcher(
          duration: const Duration(milliseconds: 250),
          transitionBuilder: (c, a) => ScaleTransition(
            scale: a,
            child: FadeTransition(opacity: a, child: c),
          ),
          child: success
              ? const Row(
                  key: ValueKey('ok'),
                  mainAxisAlignment: MainAxisAlignment.center,
                  children: [
                    Icon(Icons.check_circle_rounded),
                    SizedBox(width: 8),
                    Text("Signed in"),
                  ],
                )
              : busy
              ? const SizedBox(
                  key: ValueKey('busy'),
                  width: 24,
                  height: 24,
                  child: CircularProgressIndicator(
                    strokeWidth: 2.8,
                    color: Colors.white,
                  ),
                )
              : Row(
                  key: ValueKey(label),
                  mainAxisAlignment: MainAxisAlignment.center,
                  children: [
                    Flexible(child: Text(label)),
                    const SizedBox(width: 8),
                    const Icon(Icons.arrow_forward_rounded),
                  ],
                ),
        ),
      ),
    );
    return busy || success ? button : Shine(child: button);
  }
}

class _Label extends StatelessWidget {
  final String text;
  const _Label(this.text);

  @override
  Widget build(BuildContext context) => Text(
    text.toUpperCase(),
    style: TextStyle(
      fontSize: 12,
      letterSpacing: 0.8,
      fontWeight: FontWeight.w600,
      color: context.inkSoft,
    ),
  );
}

/// Pill-style tab switcher with a sliding highlight.
class _RolePicker extends StatelessWidget {
  final UserRole role;
  final UserRole? locked;
  final ValueChanged<UserRole>? onChanged;
  const _RolePicker({
    required this.role,
    required this.locked,
    required this.onChanged,
  });

  @override
  Widget build(BuildContext context) {
    Widget option(
      UserRole r,
      IconData icon,
      String title,
      String sub,
      Color c,
    ) {
      final selected = role == r;
      final disabled = locked != null && locked != r;
      return Expanded(
        child: Opacity(
          opacity: disabled ? 0.45 : 1,
          child: Material(
            color: selected ? c.withValues(alpha: 0.12) : context.bg,
            borderRadius: BorderRadius.circular(14),
            child: InkWell(
              borderRadius: BorderRadius.circular(14),
              onTap: disabled || onChanged == null ? null : () => onChanged!(r),
              child: AnimatedContainer(
                duration: const Duration(milliseconds: 200),
                padding: const EdgeInsets.all(14),
                decoration: BoxDecoration(
                  borderRadius: BorderRadius.circular(14),
                  border: Border.all(
                    color: selected ? c : context.line,
                    width: selected ? 2 : 1.5,
                  ),
                ),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Row(
                      children: [
                        Icon(icon, color: selected ? c : context.inkSoft),
                        const Spacer(),
                        AnimatedScale(
                          scale: selected ? 1 : 0,
                          duration: const Duration(milliseconds: 200),
                          curve: Curves.easeOutBack,
                          child: Icon(
                            Icons.check_circle_rounded,
                            color: c,
                            size: 20,
                          ),
                        ),
                      ],
                    ),
                    const SizedBox(height: 8),
                    Text(
                      title,
                      style: const TextStyle(fontWeight: FontWeight.w600),
                    ),
                    const SizedBox(height: 2),
                    Text(
                      sub,
                      style: TextStyle(fontSize: 12, color: context.inkSoft),
                    ),
                  ],
                ),
              ),
            ),
          ),
        ),
      );
    }

    return Row(
      children: [
        option(
          UserRole.student,
          Icons.school_rounded,
          'Student',
          'Graded answers',
          VD.orange,
        ),
        const SizedBox(width: 10),
        option(
          UserRole.teacher,
          Icons.co_present_rounded,
          'Teacher',
          'See class insights',
          VD.teal,
        ),
      ],
    );
  }
}

class _StrengthMeter extends StatelessWidget {
  final TextEditingController controller;
  const _StrengthMeter({required this.controller});

  static int _score(String p) {
    if (p.isEmpty) return 0;
    var s = 0;
    if (p.length >= 8) s++;
    if (p.length >= 12) s++;
    if (RegExp(r'[A-Z]').hasMatch(p) && RegExp(r'[a-z]').hasMatch(p)) s++;
    if (RegExp(r'\d').hasMatch(p)) s++;
    if (RegExp(r'[^A-Za-z0-9]').hasMatch(p)) s++;
    return (s * 4 / 5).ceil().clamp(1, 4);
  }

  @override
  Widget build(BuildContext context) {
    return ValueListenableBuilder(
      valueListenable: controller,
      builder: (context, v, _) {
        final score = _score(v.text);
        final (label, color) = switch (score) {
          0 => ('', context.line),
          1 => ('Too weak', VD.missing),
          2 => ('Okay', VD.partial),
          3 => ('Good', VD.teal),
          _ => ('Strong', VD.solid),
        };
        return Row(
          children: [
            for (var i = 0; i < 4; i++) ...[
              Expanded(
                child: AnimatedContainer(
                  duration: const Duration(milliseconds: 250),
                  height: 6,
                  decoration: BoxDecoration(
                    color: i < score ? color : context.line,
                    borderRadius: BorderRadius.circular(99),
                  ),
                ),
              ),
              const SizedBox(width: 4),
            ],
            SizedBox(
              width: 64,
              child: Text(
                label,
                textAlign: TextAlign.right,
                style: TextStyle(
                  fontSize: 12,
                  fontWeight: FontWeight.w600,
                  color: color,
                ),
              ),
            ),
          ],
        );
      },
    );
  }
}

class _ErrorBanner extends StatelessWidget {
  final String message;
  const _ErrorBanner({required this.message});

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.all(12),
      decoration: BoxDecoration(
        color: VD.missing.withValues(alpha: 0.1),
        borderRadius: BorderRadius.circular(12),
      ),
      child: Row(
        children: [
          const Icon(Icons.error_outline_rounded, color: VD.missing, size: 20),
          const SizedBox(width: 8),
          Expanded(
            child: Text(
              message,
              style: const TextStyle(fontWeight: FontWeight.w600),
            ),
          ),
        ],
      ),
    );
  }
}

class _DemoAccounts extends StatefulWidget {
  final bool busy;
  final Future<void> Function(String email, String password) onDemo;
  const _DemoAccounts({required this.busy, required this.onDemo});

  @override
  State<_DemoAccounts> createState() => _DemoAccountsState();
}

class _DemoAccountsState extends State<_DemoAccounts> {
  late final _future = Auth.instance.demoAccounts();

  @override
  Widget build(BuildContext context) {
    return FutureBuilder(
      future: _future,
      builder: (context, snap) {
        final accounts = snap.data ?? const [];
        if (accounts.isEmpty) return const SizedBox.shrink();
        return Padding(
          padding: const EdgeInsets.only(top: 8),
          child: Column(
            children: [
              Row(
                children: [
                  Expanded(child: Divider(color: context.line)),
                  Padding(
                    padding: const EdgeInsets.symmetric(horizontal: 12),
                    child: Text(
                      'or try a demo account',
                      style: TextStyle(color: context.inkSoft, fontSize: 13),
                    ),
                  ),
                  Expanded(child: Divider(color: context.line)),
                ],
              ),
              const SizedBox(height: 12),
              Wrap(
                spacing: 10,
                runSpacing: 10,
                alignment: WrapAlignment.center,
                children: [
                  for (final a in accounts)
                    OutlinedButton.icon(
                      onPressed: widget.busy
                          ? null
                          : () => widget.onDemo(a.email, a.password),
                      icon: Icon(
                        a.role == UserRole.teacher
                            ? Icons.co_present_rounded
                            : Icons.school_rounded,
                        color: a.role == UserRole.teacher ? VD.teal : VD.orange,
                      ),
                      label: Text(
                        a.role == UserRole.teacher
                            ? 'Demo teacher'
                            : 'Demo student',
                      ),
                    ),
                ],
              ),
            ],
          ),
        );
      },
    );
  }
}
