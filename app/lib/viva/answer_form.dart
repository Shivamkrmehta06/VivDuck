import 'dart:typed_data';

import 'package:flutter/material.dart';
import 'package:image_picker/image_picker.dart';

import '../core/api.dart';
import '../core/duck.dart';
import '../core/integrity.dart';
import '../core/models.dart';
import '../core/page_picker.dart';
import '../core/theme.dart';
import '../core/widgets.dart';
import 'question_pick.dart';
import 'session_controller.dart';

/// Pick a question (a teacher's, a sample, or the student's own), answer it by
/// typing, with a photo of a handwritten page, or with a scanned document
/// (several pages or a PDF), and hand the finished request to [onSubmit].
class AnswerForm extends StatefulWidget {
  /// The signed-in student's name; when null the form asks for it.
  final String? studentName;

  /// Grades the answer. Throws [ApiException] on failure; the form shows it.
  final Future<void> Function(CreateSessionRequest req) onSubmit;

  const AnswerForm({super.key, this.studentName, required this.onSubmit});

  @override
  State<AnswerForm> createState() => _AnswerFormState();
}

/// Named as the request's source (contract 01).
enum _Mode { typed, photo, document }

class _AnswerFormState extends State<AnswerForm> {
  late Future<List<Question>> _questions = VivaApi.instance.getQuestions();
  final _name = TextEditingController();
  final _answer = TextEditingController();
  final _transcript = TextEditingController();
  final _customPrompt = TextEditingController();
  final _customSubject = TextEditingController();
  Question? _question;

  /// The student is writing their own question instead of picking one.
  bool _custom = false;
  _Mode _mode = _Mode.typed;
  bool _pasted = false;
  int _lastLength = 0;

  // Photo and document flows: the upload, then the text read from it.
  Uint8List? _photo;
  List<UploadPage> _pages = const [];
  Transcription? _transcription;
  bool _reading = false;

  /// The student's own question as read from their page, while it fills the
  /// question box; and whether the last read found no question to fill it.
  String? _pageQuestion;
  bool _noPageQuestion = false;

  /// The student chose to type their own question for a photo or document.
  bool _addQuestion = false;

  /// The subject being browsed in step 1 (null: all subjects).
  String? _subject;

  /// The duck's last "Pick for me" and the questions it already suggested.
  QuestionPick? _suggestion;
  final _suggested = <String>{};

  /// On the answer page (the chosen question and the answer), instead of the
  /// question picker.
  bool _answering = false;
  final _topKey = GlobalKey();

  /// Opens or leaves the answer page, scrolled to its top.
  void _showAnswerPage(bool show) {
    setState(() {
      _answering = show;
      _error = null;
      if (!show) _suggestion = null;
    });
    WidgetsBinding.instance.addPostFrameCallback((_) {
      final c = _topKey.currentContext;
      if (c != null && c.mounted) {
        Scrollable.ensureVisible(
          c,
          duration: const Duration(milliseconds: 250),
          curve: Curves.easeOutCubic,
        );
      }
    });
  }

  bool _busy = false;
  String? _error;

  /// Time away from the app once the student starts typing an answer.
  final _away = AwayTracker();

  void _reloadQuestions() =>
      setState(() => _questions = VivaApi.instance.getQuestions());

  @override
  void initState() {
    super.initState();
    questionsChanged.addListener(_reloadQuestions);
    _away.attach();
    _answer.addListener(() {
      final len = _answer.text.length;
      _away.active = _mode == _Mode.typed && len > 0;
      if (looksPasted(_lastLength, len)) _pasted = true;
      if (len == 0) _pasted = false;
      _lastLength = len;
      setState(() {});
    });
    _transcript.addListener(() => setState(() {}));
    _name.addListener(() => setState(() {}));
    _customPrompt.addListener(() => setState(() {}));
  }

  @override
  void dispose() {
    questionsChanged.removeListener(_reloadQuestions);
    _away.dispose();
    _name.dispose();
    _answer.dispose();
    _transcript.dispose();
    _customPrompt.dispose();
    _customSubject.dispose();
    super.dispose();
  }

  /// The question being answered: the picked one, or the student's own once
  /// it is long enough to grade.
  Question? get _selected => _custom
      ? (_customPrompt.text.trim().length >= 10
            ? Question.custom(
                _customPrompt.text,
                subject: _customSubject.text.trim(),
              )
            : null)
      : _question;

  String get _studentName => widget.studentName ?? _name.text.trim();

  String get _text =>
      (_mode == _Mode.typed ? _answer.text : _transcript.text).trim();

  /// What the upload is read against: a set question's id, or the student's
  /// own typed question. Neither means "read the question from the page".
  ({String? id, String? text}) get _readAgainst {
    if (!_custom) return (id: _question?.id, text: null);
    final typed = _customPrompt.text.trim();
    return (id: null, text: typed.isEmpty ? null : typed);
  }

  bool get _canUpload => _custom || _question != null;

  /// Fills an empty question box with the question read from the page.
  void _usePageQuestion(Transcription t) {
    if (!_custom || _customPrompt.text.trim().isNotEmpty) return;
    final q = t.question;
    _noPageQuestion = q == null;
    if (q != null) {
      _pageQuestion = q;
      _customPrompt.text = q;
    }
  }

  /// Starts the upload over. A question that came from the old page goes too,
  /// unless the student has edited it.
  void _clearUpload() {
    _transcription = null;
    _transcript.clear();
    _noPageQuestion = false;
    if (_pageQuestion != null && _customPrompt.text.trim() == _pageQuestion) {
      _customPrompt.clear();
    }
    _pageQuestion = null;
  }

  bool get _ready =>
      !_busy &&
      !_reading &&
      _selected != null &&
      _studentName.isNotEmpty &&
      _text.isNotEmpty &&
      (_mode == _Mode.typed || _transcription != null);

  /// The duck picks the next question; again for a different one, until
  /// every question has been suggested once.
  void _pickForMe(List<Question> questions) {
    var p = pickFor(questions, skip: _suggested);
    if (p == null) {
      _suggested.clear();
      p = pickFor(questions, skip: {?_suggestion?.question.id});
      p ??= pickFor(questions);
    }
    if (p == null) return;
    final pick = p;
    setState(() {
      _suggested.add(pick.question.id);
      _suggestion = pick;
      _question = pick.question;
      _subject = pick.question.subjectLabel;
      _custom = false;
    });
    _showAnswerPage(true);
  }

  Future<void> _pick(ImageSource source) async {
    if (!_canUpload) return;
    final XFile? file;
    try {
      file = await ImagePicker().pickImage(
        source: source,
        maxWidth: photoMaxWidth,
        imageQuality: photoQuality,
      );
    } catch (_) {
      setState(() => _error = "Couldn't open the camera or your photos.");
      return;
    }
    if (file == null) return;
    final bytes = await file.readAsBytes();
    final name = file.name.toLowerCase();
    final mime =
        file.mimeType ?? (name.endsWith('.png') ? 'image/png' : 'image/jpeg');
    setState(() {
      _clearUpload();
      _photo = bytes;
      _reading = true;
      _error = null;
    });
    final against = _readAgainst;
    try {
      final t = await VivaApi.instance.transcribe(
        against.id,
        bytes,
        mime,
        questionText: against.text,
      );
      if (!mounted) return;
      _transcript.text = t.text;
      _usePageQuestion(t);
      setState(() {
        _transcription = t;
        _reading = false;
      });
    } on ApiException catch (e) {
      if (!mounted) return;
      setState(() {
        _reading = false;
        _photo = null;
        _error = e.message;
      });
    }
  }

  Future<void> _readDocument() async {
    if (!_canUpload || _pages.isEmpty) return;
    setState(() {
      _clearUpload();
      _reading = true;
      _error = null;
    });
    final against = _readAgainst;
    try {
      final t = await VivaApi.instance.transcribeDocument(
        against.id,
        _pages,
        questionText: against.text,
      );
      if (!mounted) return;
      _transcript.text = t.text;
      _usePageQuestion(t);
      setState(() {
        _transcription = t;
        _reading = false;
      });
    } on ApiException catch (e) {
      if (!mounted) return;
      setState(() {
        _reading = false;
        _error = e.message;
      });
    }
  }

  Future<void> _submit() async {
    if (!_ready) return;
    final t = _transcription;
    final req = CreateSessionRequest(
      studentName: _studentName,
      question: _selected!,
      answerText: _text,
      source: _mode.name,
      pasted: _mode == _Mode.typed && _pasted,
      transcription: _mode == _Mode.typed ? null : t,
      transcriptionEdited:
          _mode != _Mode.typed &&
          t != null &&
          _transcript.text.trim() != t.text.trim(),
      away: _mode == _Mode.typed ? _away.away : null,
    );
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      await widget.onSubmit(req);
      if (mounted) setState(() => _busy = false);
    } on ApiException catch (e) {
      if (mounted) {
        setState(() {
          _busy = false;
          _error = e.message;
        });
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    return FutureBuilder<List<Question>>(
      future: _questions,
      builder: (context, snap) {
        if (snap.hasError) {
          return Text(
            "Couldn't load the questions. ${snap.error}",
            style: TextStyle(color: context.inkSoft),
          );
        }
        if (!snap.hasData) {
          return const Padding(
            padding: EdgeInsets.all(32),
            child: Center(child: CircularProgressIndicator()),
          );
        }
        final questions = snap.data!;
        final answering = _answering && (_question != null || _custom);
        final page = Column(
          key: ValueKey(answering),
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            if (!answering) ...[
              const _Step(n: 1, label: 'Choose a question'),
              const SizedBox(height: 12),
              _QuestionPicker(
                questions: questions,
                selected: _custom ? null : _question,
                custom: _custom,
                subject: _subject,
                onSubject: (s) => setState(() => _subject = s),
                onSelect: (q) {
                  _question = q;
                  _custom = false;
                  _suggestion = null;
                  _showAnswerPage(true);
                },
                onCustom: () {
                  _custom = true;
                  _suggestion = null;
                  _showAnswerPage(true);
                },
                onPickForMe: () => _pickForMe(questions),
              ),
            ],
            if (answering) ...[
              _AnswerPageHeader(
                back: _custom
                    ? 'All subjects'
                    : 'Back to ${_question!.subjectLabel}',
                onBack: () => _showAnswerPage(false),
              ),
              if (_suggestion != null) ...[
                const SizedBox(height: 12),
                _PickNote(
                  reason: _suggestion!.reason,
                  onAnother: () => _pickForMe(questions),
                ),
              ],
              const SizedBox(height: 16),
              _Step(n: 1, label: _custom ? 'Your question' : 'The question'),
              const SizedBox(height: 12),
              if (_custom)
                _CustomQuestion(
                  prompt: _customPrompt,
                  subject: _customSubject,
                  fromUpload: _mode != _Mode.typed,
                  pageQuestion: _pageQuestion,
                  notOnPage: _noPageQuestion,
                  open: _addQuestion,
                  onOpen: () => setState(() => _addQuestion = true),
                )
              else
                _Prompt(question: _question!),
              const SizedBox(height: 28),
              const _Step(n: 2, label: 'Your answer'),
              const SizedBox(height: 12),
              if (widget.studentName == null) ...[
                Semantics(
                  label: 'Your name',
                  child: TextField(
                    controller: _name,
                    textInputAction: TextInputAction.next,
                    autofillHints: const [AutofillHints.name],
                    decoration: const InputDecoration(hintText: 'Your name'),
                  ),
                ),
                const SizedBox(height: 12),
              ],
              Align(
                alignment: Alignment.centerLeft,
                child: SegmentedButton<_Mode>(
                  segments: const [
                    ButtonSegment(
                      value: _Mode.typed,
                      label: Text('Type it'),
                      icon: Icon(Icons.keyboard_outlined),
                    ),
                    ButtonSegment(
                      value: _Mode.photo,
                      label: Text('Photo'),
                      icon: Icon(Icons.photo_camera_outlined),
                    ),
                    ButtonSegment(
                      value: _Mode.document,
                      label: Text('Document'),
                      icon: Icon(Icons.description_outlined),
                    ),
                  ],
                  selected: {_mode},
                  showSelectedIcon: false,
                  onSelectionChanged: (s) => setState(() {
                    // The text read from a photo or a document belongs to
                    // that upload, so switching starts the upload over.
                    if (_mode != _Mode.typed && s.first != _mode) {
                      _photo = null;
                      _pages = const [];
                      _clearUpload();
                    }
                    _mode = s.first;
                    _away.active =
                        _mode == _Mode.typed && _answer.text.isNotEmpty;
                    _error = null;
                  }),
                ),
              ),
              const SizedBox(height: 12),
              if (_mode == _Mode.typed)
                _TypedAnswer(controller: _answer, pasted: _pasted)
              else if (_mode == _Mode.document)
                _DocumentAnswer(
                  pages: _pages,
                  reading: _reading,
                  transcription: _transcription,
                  controller: _transcript,
                  onPages: (p) => setState(() {
                    _pages = p;
                    _error = null;
                  }),
                  onRead: _readDocument,
                  onRescan: () => setState(_clearUpload),
                )
              else
                _PhotoAnswer(
                  photo: _photo,
                  reading: _reading,
                  transcription: _transcription,
                  controller: _transcript,
                  onPick: _pick,
                  onRetake: () => setState(() {
                    _photo = null;
                    _clearUpload();
                  }),
                ),
              const SizedBox(height: 20),
              SizedBox(
                width: double.infinity,
                child: FilledButton.icon(
                  onPressed: _ready ? _submit : null,
                  icon: _busy
                      ? const SizedBox.square(
                          dimension: 18,
                          child: CircularProgressIndicator(strokeWidth: 2.2),
                        )
                      : const Icon(Icons.fact_check_outlined),
                  label: Text(
                    _busy
                        ? (_custom
                              ? 'Writing a rubric, then grading…'
                              : 'Grading against the rubric…')
                        : _mode != _Mode.typed
                        ? 'Confirm text and grade'
                        : 'Grade my answer',
                  ),
                ),
              ),
              const SizedBox(height: 8),
              Text(
                'Graded against the rubric, then 3 follow-up questions. About 5 minutes.',
                textAlign: TextAlign.center,
                style: TextStyle(color: context.inkSoft, fontSize: 13),
              ),
            ],
            if (_error != null) ...[
              const SizedBox(height: 12),
              Semantics(
                liveRegion: true,
                child: Row(
                  children: [
                    const Icon(
                      Icons.error_outline_rounded,
                      color: VD.missing,
                      size: 20,
                    ),
                    const SizedBox(width: 8),
                    Expanded(
                      child: Text(
                        _error!,
                        style: const TextStyle(fontWeight: FontWeight.w600),
                      ),
                    ),
                  ],
                ),
              ),
            ],
          ],
        );
        // The picker and the answer page are separate pages: a back gesture
        // on the answer page returns to the picker.
        return PopScope(
          canPop: !answering,
          onPopInvokedWithResult: (didPop, _) {
            if (!didPop) _showAnswerPage(false);
          },
          child: KeyedSubtree(
            key: _topKey,
            child: AnimatedSwitcher(
              duration: const Duration(milliseconds: 220),
              switchInCurve: Curves.easeOutCubic,
              transitionBuilder: (child, a) => FadeTransition(
                opacity: a,
                child: SlideTransition(
                  position: Tween(
                    begin: const Offset(0.03, 0),
                    end: Offset.zero,
                  ).animate(a),
                  child: child,
                ),
              ),
              layoutBuilder: (current, previous) => Stack(
                alignment: Alignment.topCenter,
                children: [...previous, ?current],
              ),
              child: page,
            ),
          ),
        );
      },
    );
  }
}

/// Top of the answer page: the way back to the question picker.
class _AnswerPageHeader extends StatelessWidget {
  final String back;
  final VoidCallback onBack;
  const _AnswerPageHeader({required this.back, required this.onBack});

  @override
  Widget build(BuildContext context) {
    return Align(
      alignment: Alignment.centerLeft,
      child: TextButton.icon(
        onPressed: onBack,
        icon: const Icon(Icons.arrow_back_rounded, size: 18),
        label: Text(back),
      ),
    );
  }
}

class _Step extends StatelessWidget {
  final int n;
  final String label;
  const _Step({required this.n, required this.label});

  @override
  Widget build(BuildContext context) {
    return Row(
      children: [
        Container(
          width: 24,
          height: 24,
          alignment: Alignment.center,
          decoration: BoxDecoration(
            color: context.ink,
            borderRadius: BorderRadius.circular(6),
          ),
          child: Text(
            '$n',
            style: TextStyle(
              color: context.surface,
              fontWeight: FontWeight.w700,
              fontSize: 13,
            ),
          ),
        ),
        const SizedBox(width: 10),
        Text(label, style: context.text.titleMedium),
      ],
    );
  }
}

/// Step 1: subjects first, then the questions in the chosen one.
class _QuestionPicker extends StatelessWidget {
  final List<Question> questions;
  final Question? selected;
  final bool custom;

  /// The subject being browsed; null shows every subject.
  final String? subject;
  final ValueChanged<String?> onSubject;
  final ValueChanged<Question> onSelect;
  final VoidCallback onCustom;
  final VoidCallback onPickForMe;

  const _QuestionPicker({
    required this.questions,
    required this.selected,
    required this.custom,
    required this.subject,
    required this.onSubject,
    required this.onSelect,
    required this.onCustom,
    required this.onPickForMe,
  });

  @override
  Widget build(BuildContext context) {
    final subjects = SubjectGroup.of(questions);
    final open = subject == null
        ? null
        : subjects.where((s) => s.name == subject).firstOrNull;
    return AnimatedSwitcher(
      duration: const Duration(milliseconds: 220),
      switchInCurve: Curves.easeOutCubic,
      transitionBuilder: (child, a) => FadeTransition(
        opacity: a,
        child: SlideTransition(
          position: Tween(
            begin: const Offset(0, 0.03),
            end: Offset.zero,
          ).animate(a),
          child: child,
        ),
      ),
      child: open == null
          ? _subjectsView(context, subjects)
          : _questionsView(context, open),
    );
  }

  Widget _subjectsView(BuildContext context, List<SubjectGroup> subjects) {
    final left = subjects.fold(0, (n, s) => n + s.left);
    return Column(
      key: const ValueKey('subjects'),
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Wrap(
          alignment: WrapAlignment.spaceBetween,
          crossAxisAlignment: WrapCrossAlignment.center,
          runSpacing: 8,
          children: [
            Text(
              left == 0
                  ? 'All questions attempted. Pick one to improve your best.'
                  : '$left ${left == 1 ? 'question' : 'questions'} left to attempt across ${subjects.length} ${subjects.length == 1 ? 'subject' : 'subjects'}',
              style: TextStyle(color: context.inkSoft, fontSize: 13.5),
            ),
            OutlinedButton.icon(
              onPressed: questions.isEmpty ? null : onPickForMe,
              icon: const Icon(Icons.auto_awesome_outlined, size: 18),
              label: const Text('Pick for me'),
            ),
          ],
        ),
        const SizedBox(height: 12),
        _Grid(
          children: [
            for (final s in subjects)
              _SubjectCard(
                subject: s,
                holdsSelection: !custom && selected?.subjectLabel == s.name,
                onTap: () => onSubject(s.name),
              ),
            _OwnQuestionCard(selected: custom, onTap: onCustom),
          ],
        ),
      ],
    );
  }

  Widget _questionsView(BuildContext context, SubjectGroup s) {
    return Column(
      key: ValueKey('subject:${s.name}'),
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Row(
          children: [
            TextButton.icon(
              onPressed: () => onSubject(null),
              icon: const Icon(Icons.arrow_back_rounded, size: 18),
              label: const Text('All subjects'),
            ),
            const SizedBox(width: 4),
            Icon(Icons.chevron_right_rounded, size: 18, color: context.inkSoft),
            const SizedBox(width: 4),
            Expanded(
              child: Text(
                s.name,
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
                style: context.text.titleSmall,
              ),
            ),
            Expanded(
              child: Text(
                s.left == 0 ? 'All done' : '${s.left} of ${s.total} left',
                textAlign: TextAlign.end,
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
                style: TextStyle(color: context.inkSoft, fontSize: 13),
              ),
            ),
          ],
        ),
        const SizedBox(height: 10),
        _Grid(
          children: [
            for (final q in s.ordered)
              _QuestionCard(
                question: q,
                selected: !custom && selected?.id == q.id,
                onTap: () => onSelect(q),
              ),
          ],
        ),
      ],
    );
  }
}

/// Cards in 1 column on phones, up to 3 on wide screens.
class _Grid extends StatelessWidget {
  final List<Widget> children;
  const _Grid({required this.children});

  @override
  Widget build(BuildContext context) {
    return LayoutBuilder(
      builder: (context, c) {
        final cols = c.maxWidth < 560 ? 1 : (c.maxWidth < 860 ? 2 : 3);
        final w = (c.maxWidth - (cols - 1) * 12) / cols;
        return Wrap(
          spacing: 12,
          runSpacing: 12,
          children: [for (final x in children) SizedBox(width: w, child: x)],
        );
      },
    );
  }
}

/// The frame shared by the step 1 cards: a 48 px badge, three lines of text
/// and a trailing icon, so every card in a row is the same height.
class _TileCard extends StatelessWidget {
  final Widget badge;
  final String title;
  final String line1;
  final Color? line1Color;
  final String line2;
  final Widget trailing;
  final bool highlighted;
  final String semanticsLabel;
  final bool? selected;
  final VoidCallback onTap;

  const _TileCard({
    required this.badge,
    required this.title,
    required this.line1,
    this.line1Color,
    required this.line2,
    required this.trailing,
    required this.highlighted,
    required this.semanticsLabel,
    this.selected,
    required this.onTap,
  });

  @override
  Widget build(BuildContext context) {
    return Semantics(
      button: true,
      selected: selected,
      label: semanticsLabel,
      child: Material(
        color: context.surface,
        borderRadius: BorderRadius.circular(VD.radius),
        child: InkWell(
          onTap: onTap,
          borderRadius: BorderRadius.circular(VD.radius),
          child: AnimatedContainer(
            duration: const Duration(milliseconds: 150),
            padding: const EdgeInsets.all(16),
            decoration: BoxDecoration(
              borderRadius: BorderRadius.circular(VD.radius),
              border: Border.all(
                color: highlighted ? context.ink : context.line,
                width: highlighted ? 1.5 : 1,
              ),
            ),
            child: ExcludeSemantics(
              child: Row(
                children: [
                  SizedBox.square(dimension: 48, child: badge),
                  const SizedBox(width: 14),
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(
                          title,
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                          style: context.text.titleMedium,
                        ),
                        const SizedBox(height: 4),
                        Text(
                          line1,
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                          style: TextStyle(
                            color: line1Color ?? context.inkSoft,
                            fontSize: 13,
                            fontWeight: line1Color == null
                                ? null
                                : FontWeight.w600,
                          ),
                        ),
                        const SizedBox(height: 2),
                        Text(
                          line2,
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                          style: TextStyle(
                            color: context.inkSoft,
                            fontSize: 12,
                          ),
                        ),
                      ],
                    ),
                  ),
                  trailing,
                ],
              ),
            ),
          ),
        ),
      ),
    );
  }
}

/// A subject with a ring for how much of it the student has attempted.
class _SubjectCard extends StatelessWidget {
  final SubjectGroup subject;

  /// The chosen question is in this subject.
  final bool holdsSelection;
  final VoidCallback onTap;

  const _SubjectCard({
    required this.subject,
    required this.holdsSelection,
    required this.onTap,
  });

  @override
  Widget build(BuildContext context) {
    final s = subject;
    final complete = s.left == 0;
    final authors = s.authors;
    final status = complete
        ? 'All done${s.average == null ? '' : ' · ${s.average}% average'}'
        : '${s.left} left to attempt';
    return _TileCard(
      semanticsLabel:
          '${s.name}, ${s.total} ${s.total == 1 ? 'question' : 'questions'}, $status',
      highlighted: holdsSelection,
      onTap: onTap,
      title: s.name,
      line1: status,
      line1Color: complete ? VD.solid : null,
      line2: authors.isEmpty
          ? 'Sample ${s.total == 1 ? 'question' : 'questions'}'
          : 'Set by ${authors.take(2).join(', ')}${authors.length > 2 ? ' +${authors.length - 2}' : ''}',
      trailing: Icon(Icons.chevron_right_rounded, color: context.inkSoft),
      badge: Stack(
        alignment: Alignment.center,
        children: [
          SizedBox.expand(
            child: CircularProgressIndicator(
              value: s.total == 0 ? 0 : s.done / s.total,
              strokeWidth: 4,
              strokeCap: StrokeCap.round,
              backgroundColor: context.line,
              color: complete ? VD.solid : VD.yellow,
            ),
          ),
          complete
              ? const Icon(Icons.check_rounded, size: 20, color: VD.solid)
              : Text(
                  '${s.done}/${s.total}',
                  style: const TextStyle(
                    fontSize: 12,
                    fontWeight: FontWeight.w700,
                  ),
                ),
        ],
      ),
    );
  }
}

/// "Your own question", alongside the subjects.
class _OwnQuestionCard extends StatelessWidget {
  final bool selected;
  final VoidCallback onTap;
  const _OwnQuestionCard({required this.selected, required this.onTap});

  @override
  Widget build(BuildContext context) {
    return _TileCard(
      semanticsLabel: 'Your own question, any subject',
      selected: selected,
      highlighted: selected,
      onTap: onTap,
      title: 'Your own question',
      line1: 'Any subject',
      line2: 'Type any question. The duck writes a rubric for it.',
      trailing: Icon(
        selected
            ? Icons.radio_button_checked_rounded
            : Icons.radio_button_off_rounded,
        size: 18,
        color: selected ? context.ink : context.inkSoft,
      ),
      badge: DecoratedBox(
        decoration: BoxDecoration(
          shape: BoxShape.circle,
          border: Border.all(color: context.line, width: 4),
        ),
        child: Icon(Icons.edit_note_rounded, color: context.inkSoft),
      ),
    );
  }
}

class _QuestionCard extends StatelessWidget {
  final Question question;
  final bool selected;
  final VoidCallback onTap;
  const _QuestionCard({
    required this.question,
    required this.selected,
    required this.onTap,
  });

  @override
  Widget build(BuildContext context) {
    final q = question;
    final best = q.bestScore;
    return Semantics(
      button: true,
      selected: selected,
      label:
          '${q.title}, ${q.marks} marks, ${best == null ? 'new' : 'best score $best percent'}',
      child: Material(
        color: context.surface,
        borderRadius: BorderRadius.circular(VD.radius),
        child: InkWell(
          onTap: onTap,
          borderRadius: BorderRadius.circular(VD.radius),
          child: AnimatedContainer(
            duration: const Duration(milliseconds: 150),
            padding: const EdgeInsets.all(16),
            decoration: BoxDecoration(
              borderRadius: BorderRadius.circular(VD.radius),
              border: Border.all(
                color: selected ? context.ink : context.line,
                width: selected ? 1.5 : 1,
              ),
            ),
            child: ExcludeSemantics(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Row(
                    children: [
                      best == null
                          ? const Pill('New', color: VD.partial)
                          : Pill(
                              'Done · best $best%',
                              color: VD.solid,
                              icon: Icons.check_rounded,
                            ),
                      const Spacer(),
                      Icon(
                        selected
                            ? Icons.radio_button_checked_rounded
                            : Icons.radio_button_off_rounded,
                        size: 18,
                        color: selected ? context.ink : context.inkSoft,
                      ),
                    ],
                  ),
                  const SizedBox(height: 8),
                  Text(
                    q.title,
                    maxLines: 2,
                    overflow: TextOverflow.ellipsis,
                    style: context.text.titleMedium,
                  ),
                  const SizedBox(height: 4),
                  Text(
                    q.origin == 'teacher'
                        ? 'Set by ${q.author ?? 'your teacher'} · ${q.marks} marks'
                        : '${q.marks} marks · ${q.points} rubric points',
                    style: TextStyle(color: context.inkSoft, fontSize: 13),
                  ),
                ],
              ),
            ),
          ),
        ),
      ),
    );
  }
}

/// The duck saying why it picked the question.
class _PickNote extends StatelessWidget {
  final String reason;
  final VoidCallback onAnother;
  const _PickNote({required this.reason, required this.onAnother});

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.fromLTRB(12, 10, 8, 10),
      decoration: BoxDecoration(
        color: VD.yellow.withValues(alpha: context.isDark ? 0.10 : 0.14),
        borderRadius: BorderRadius.circular(VD.radius),
        border: Border.all(color: VD.yellow.withValues(alpha: 0.35)),
      ),
      child: Row(
        children: [
          const Duck(
            size: 30,
            float: false,
            ripples: false,
            followPointer: false,
            quackOnTap: false,
            mood: DuckMood.happy,
          ),
          const SizedBox(width: 10),
          Expanded(
            child: Text(
              reason,
              style: const TextStyle(fontSize: 13.5, height: 1.4),
            ),
          ),
          TextButton(onPressed: onAnother, child: const Text('Another')),
        ],
      ),
    );
  }
}

class _CustomQuestion extends StatelessWidget {
  final TextEditingController prompt, subject;

  /// The answer is a photo or document, so the question may be on the page.
  final bool fromUpload;

  /// The question read from the page, if it filled the box.
  final String? pageQuestion;

  /// The page was read but showed no question.
  final bool notOnPage;

  /// The student asked to type the question for an upload.
  final bool open;
  final VoidCallback? onOpen;

  const _CustomQuestion({
    required this.prompt,
    required this.subject,
    this.fromUpload = false,
    this.pageQuestion,
    this.notOnPage = false,
    this.open = false,
    this.onOpen,
  });

  @override
  Widget build(BuildContext context) {
    final typed = prompt.text.trim();
    // For a photo or document the question is read from the page, so the box
    // stays out of the way until it is filled, needed, or asked for.
    if (fromUpload && typed.isEmpty && !notOnPage && !open) {
      return Wrap(
        crossAxisAlignment: WrapCrossAlignment.center,
        spacing: 4,
        children: [
          Icon(
            Icons.document_scanner_outlined,
            size: 15,
            color: context.inkSoft,
          ),
          Text(
            'The duck will read the question from your page.',
            style: TextStyle(color: context.inkSoft, fontSize: 13),
          ),
          TextButton.icon(
            onPressed: onOpen,
            icon: const Icon(Icons.add_rounded, size: 18),
            label: const Text('Add the question'),
          ),
        ],
      );
    }
    final short = typed.isNotEmpty && typed.length < 10;
    final missing = notOnPage && typed.isEmpty;
    final fromPage = pageQuestion != null && typed.isNotEmpty;
    final (info, warn) = missing
        ? (
            'No question found on your page. Type it here to grade your answer.',
            true,
          )
        : short
        ? ('Write the full question (at least 10 characters).', false)
        : fromPage
        ? (
            typed == pageQuestion
                ? 'Read from your page. Check it matches, then grade.'
                : 'Read from your page and edited by you.',
            false,
          )
        : fromUpload && typed.isEmpty
        ? (
            'Or leave this blank and the duck will read the question from your page.',
            false,
          )
        : (
            'Works for any subject or language. The duck drafts a rubric for your question, and your teacher can check it.',
            false,
          );
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Semantics(
          label: 'Your question',
          child: TextField(
            controller: prompt,
            minLines: 2,
            maxLines: 6,
            maxLength: 3000,
            textCapitalization: TextCapitalization.sentences,
            decoration: InputDecoration(
              hintText: fromUpload
                  ? 'Type the question'
                  : 'Type or paste the question, e.g. "Explain how photosynthesis works and why it matters."',
              counterText: '',
            ),
          ),
        ),
        const SizedBox(height: 10),
        Semantics(
          label: 'Subject (optional)',
          child: TextField(
            controller: subject,
            maxLength: 60,
            textInputAction: TextInputAction.next,
            decoration: const InputDecoration(
              hintText: 'Subject (optional), e.g. Biology',
              counterText: '',
            ),
          ),
        ),
        const SizedBox(height: 8),
        Row(
          children: [
            Icon(
              fromPage
                  ? Icons.document_scanner_outlined
                  : Icons.info_outline_rounded,
              size: 15,
              color: warn ? VD.partial : context.inkSoft,
            ),
            const SizedBox(width: 6),
            Expanded(
              child: Text(
                info,
                style: TextStyle(
                  color: warn ? VD.partial : context.inkSoft,
                  fontSize: 12.5,
                  fontWeight: warn ? FontWeight.w600 : null,
                ),
              ),
            ),
          ],
        ),
      ],
    );
  }
}

class _Prompt extends StatelessWidget {
  final Question question;
  const _Prompt({required this.question});

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.all(16),
      decoration: BoxDecoration(
        color: context.isDark
            ? Colors.white.withValues(alpha: 0.04)
            : const Color(0xFFF1F3F6),
        borderRadius: BorderRadius.circular(VD.radius),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(
            'QUESTION · ${question.marks} MARKS',
            style: TextStyle(
              fontSize: 11,
              letterSpacing: 0.6,
              fontWeight: FontWeight.w600,
              color: context.inkSoft,
            ),
          ),
          const SizedBox(height: 6),
          _QuestionText(question: question),
        ],
      ),
    );
  }
}

/// The question, with the hidden AI trap note (core/integrity.dart) after its
/// first sentence. The note is transparent and tiny, so it can't be seen, but
/// it is copied with the question. Screen readers get the plain question.
class _QuestionText extends StatelessWidget {
  final Question question;
  const _QuestionText({required this.question});

  @override
  Widget build(BuildContext context) {
    final text = question.prompt;
    final style = context.text.bodyLarge?.copyWith(height: 1.55);
    final m = RegExp(r'[.?!]\s').firstMatch(text);
    final cut = m == null ? text.length : m.start + 1;
    return SelectableText.rich(
      TextSpan(
        style: style,
        children: [
          TextSpan(text: text.substring(0, cut)),
          TextSpan(
            text: trapNote(question.id),
            style: const TextStyle(
              color: Colors.transparent,
              fontSize: 0.1,
              height: 0.1,
              letterSpacing: 0,
            ),
          ),
          TextSpan(text: text.substring(cut)),
        ],
      ),
      semanticsLabel: text,
    );
  }
}

class _TypedAnswer extends StatelessWidget {
  final TextEditingController controller;
  final bool pasted;
  const _TypedAnswer({required this.controller, required this.pasted});

  @override
  Widget build(BuildContext context) {
    final words = controller.text.trim().isEmpty
        ? 0
        : controller.text.trim().split(RegExp(r'\s+')).length;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Semantics(
          label: 'Your answer',
          child: TextField(
            controller: controller,
            minLines: 8,
            maxLines: 18,
            textCapitalization: TextCapitalization.sentences,
            decoration: const InputDecoration(
              hintText:
                  'Write your answer in full sentences, as you would in an exam.',
            ),
          ),
        ),
        const SizedBox(height: 6),
        Row(
          children: [
            if (pasted) ...[
              const Icon(
                Icons.content_paste_rounded,
                size: 15,
                color: VD.partial,
              ),
              const SizedBox(width: 6),
              Expanded(
                child: Text(
                  'Looks pasted. Pasted answers are sent to your teacher for review.',
                  style: TextStyle(color: context.inkSoft, fontSize: 12.5),
                ),
              ),
            ] else
              const Spacer(),
            Text(
              '$words words',
              style: TextStyle(color: context.inkSoft, fontSize: 12.5),
            ),
          ],
        ),
      ],
    );
  }
}

class _PhotoAnswer extends StatelessWidget {
  final Uint8List? photo;
  final bool reading;
  final Transcription? transcription;
  final TextEditingController controller;
  final void Function(ImageSource) onPick;
  final VoidCallback onRetake;

  const _PhotoAnswer({
    required this.photo,
    required this.reading,
    required this.transcription,
    required this.controller,
    required this.onPick,
    required this.onRetake,
  });

  @override
  Widget build(BuildContext context) {
    if (photo == null) {
      return Container(
        padding: const EdgeInsets.symmetric(vertical: 28, horizontal: 20),
        decoration: BoxDecoration(
          borderRadius: BorderRadius.circular(VD.radius),
          border: Border.all(color: context.line),
          color: context.surface,
        ),
        child: Column(
          children: [
            Icon(
              Icons.document_scanner_outlined,
              size: 32,
              color: context.inkSoft,
            ),
            const SizedBox(height: 10),
            Text(
              'Photograph your handwritten answer',
              style: context.text.titleMedium,
              textAlign: TextAlign.center,
            ),
            const SizedBox(height: 4),
            Text(
              'One page, flat and well lit. You will check the text before it is graded. More than one page? Choose Document.',
              textAlign: TextAlign.center,
              style: TextStyle(color: context.inkSoft, fontSize: 13.5),
            ),
            const SizedBox(height: 16),
            Wrap(
              spacing: 10,
              runSpacing: 10,
              alignment: WrapAlignment.center,
              children: [
                FilledButton.icon(
                  onPressed: () => onPick(ImageSource.camera),
                  icon: const Icon(Icons.photo_camera_outlined),
                  label: const Text('Take photo'),
                ),
                OutlinedButton.icon(
                  onPressed: () => onPick(ImageSource.gallery),
                  icon: const Icon(Icons.upload_outlined),
                  label: const Text('Upload photo'),
                ),
              ],
            ),
          ],
        ),
      );
    }

    final thumb = ClipRRect(
      borderRadius: BorderRadius.circular(10),
      child: Image.memory(photo!, width: 120, height: 150, fit: BoxFit.cover),
    );
    final t = transcription;
    final body = reading || t == null
        ? Row(
            children: [
              const SizedBox.square(
                dimension: 18,
                child: CircularProgressIndicator(strokeWidth: 2.2),
              ),
              const SizedBox(width: 12),
              Expanded(
                child: Text(
                  'Reading your handwriting…',
                  style: context.text.titleMedium,
                ),
              ),
            ],
          )
        : TranscriptEditor(
            transcription: t,
            controller: controller,
            onRedo: onRetake,
            redoLabel: 'Use a different photo',
          );

    return LayoutBuilder(
      builder: (context, c) => c.maxWidth < 520
          ? Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [thumb, const SizedBox(height: 12), body],
            )
          : Row(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                thumb,
                const SizedBox(width: 16),
                Expanded(child: body),
              ],
            ),
    );
  }
}

class _DocumentAnswer extends StatelessWidget {
  final List<UploadPage> pages;
  final bool reading;
  final Transcription? transcription;
  final TextEditingController controller;
  final ValueChanged<List<UploadPage>> onPages;
  final VoidCallback onRead, onRescan;

  const _DocumentAnswer({
    required this.pages,
    required this.reading,
    required this.transcription,
    required this.controller,
    required this.onPages,
    required this.onRead,
    required this.onRescan,
  });

  @override
  Widget build(BuildContext context) {
    final t = transcription;
    if (t != null) {
      return TranscriptEditor(
        transcription: t,
        controller: controller,
        onRedo: onRescan,
        redoLabel: 'Change the pages',
        note:
            'Read from ${pages.length} ${pages.length == 1 ? 'file' : 'files'}.',
      );
    }
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        PagePicker(
          pages: pages,
          onChanged: onPages,
          enabled: !reading,
          what: 'your handwritten answer',
        ),
        if (pages.isNotEmpty) ...[
          const SizedBox(height: 12),
          Align(
            alignment: Alignment.centerLeft,
            child: FilledButton.tonalIcon(
              onPressed: reading ? null : onRead,
              icon: reading
                  ? const SizedBox.square(
                      dimension: 18,
                      child: CircularProgressIndicator(strokeWidth: 2.2),
                    )
                  : const Icon(Icons.text_snippet_outlined),
              label: Text(
                reading
                    ? 'Reading your handwriting…'
                    : 'Read ${pages.length == 1 ? 'this file' : 'these ${pages.length} files'}',
              ),
            ),
          ),
          const SizedBox(height: 6),
          Text(
            'You will check the text before it is graded.',
            style: TextStyle(color: context.inkSoft, fontSize: 13),
          ),
        ],
      ],
    );
  }
}

/// The text read from a photo or document, for the writer to check and
/// correct before it is graded. Words the model could not read are [?].
class TranscriptEditor extends StatelessWidget {
  final Transcription transcription;
  final TextEditingController controller;
  final VoidCallback onRedo;
  final String redoLabel;
  final String? note;

  const TranscriptEditor({
    super.key,
    required this.transcription,
    required this.controller,
    required this.onRedo,
    required this.redoLabel,
    this.note,
  });

  @override
  Widget build(BuildContext context) {
    final t = transcription;
    final unresolved = controller.text.contains('[?]');
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Row(
          children: [
            Icon(
              t.unclear
                  ? Icons.info_outline_rounded
                  : Icons.check_circle_outline_rounded,
              size: 18,
              color: t.unclear ? VD.partial : VD.solid,
            ),
            const SizedBox(width: 8),
            Expanded(
              child: Text(
                [
                  ?note,
                  t.unclear
                      ? 'Check the text against your page. Words marked [?] could not be read; type what you wrote.'
                      : 'Check the text matches your page, then grade it.',
                ].join(' '),
                style: TextStyle(color: context.inkSoft, fontSize: 13.5),
              ),
            ),
          ],
        ),
        const SizedBox(height: 10),
        Semantics(
          label: 'Transcribed answer',
          child: TextField(
            controller: controller,
            minLines: 6,
            maxLines: 16,
            decoration: const InputDecoration(),
          ),
        ),
        const SizedBox(height: 6),
        Row(
          children: [
            if (unresolved)
              const Expanded(
                child: Text(
                  'Still has [?]. It will be graded as written.',
                  style: TextStyle(color: VD.partial, fontSize: 12.5),
                ),
              )
            else
              const Spacer(),
            TextButton.icon(
              onPressed: onRedo,
              icon: const Icon(Icons.refresh_rounded, size: 18),
              label: Text(redoLabel),
            ),
          ],
        ),
      ],
    );
  }
}
