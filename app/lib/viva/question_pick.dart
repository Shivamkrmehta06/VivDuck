import '../core/models.dart';

/// One subject's questions, for the subject cards.
class SubjectGroup {
  final String name;
  final List<Question> questions;
  const SubjectGroup(this.name, this.questions);

  int get total => questions.length;
  int get done => questions.where((q) => q.attempted).length;
  int get left => total - done;

  /// Mean best score over the questions tried, or null when none were.
  int? get average {
    final tried = [
      for (final q in questions)
        if (q.bestScore != null) q.bestScore!,
    ];
    return tried.isEmpty
        ? null
        : (tried.reduce((a, b) => a + b) / tried.length).round();
  }

  /// Teachers who set questions here, in order.
  List<String> get authors => {
    for (final q in questions)
      if (q.author != null) q.author!,
  }.toList();

  /// Questions still to attempt first (in the server's order, newest teacher
  /// questions first), then tried ones from the lowest best score up.
  List<Question> get ordered => [
    ...questions.where((q) => !q.attempted),
    ...questions.where((q) => q.attempted).toList()
      ..sort((a, b) => a.bestScore!.compareTo(b.bestScore!)),
  ];

  /// Subjects in the order their first question appears.
  static List<SubjectGroup> of(List<Question> questions) {
    final by = <String, List<Question>>{};
    for (final q in questions) {
      by.putIfAbsent(q.subjectLabel, () => []).add(q);
    }
    return [for (final e in by.entries) SubjectGroup(e.key, e.value)];
  }
}

/// The duck's pick for "Pick for me", with the reason it gives.
typedef QuestionPick = ({Question question, String reason});

/// Something new from the weakest subject that still has questions left;
/// with nothing tried yet, the subject with the most left; with everything
/// tried, the lowest score to try again.
/// Questions in [skip] were already suggested ("Another").
QuestionPick? pickFor(List<Question> all, {Set<String> skip = const {}}) {
  final questions = [
    for (final q in all)
      if (!skip.contains(q.id)) q,
  ];
  final subjects = SubjectGroup.of(questions);
  final open = subjects.where((s) => s.left > 0).toList();
  if (open.isNotEmpty) {
    final tried = open.where((s) => s.average != null).toList()
      ..sort((a, b) => a.average!.compareTo(b.average!));
    if (tried.isNotEmpty) {
      final s = tried.first;
      return (
        question: s.ordered.first,
        reason:
            '${s.name} is your weakest subject so far (${s.average}% on average), and this one is new.',
      );
    }
    open.sort((a, b) => b.left.compareTo(a.left));
    final s = open.first;
    final triedAny = all.any((q) => q.attempted);
    return (
      question: s.ordered.first,
      reason: triedAny
          ? "Something new: you haven't tried ${s.name} yet, and it has the most questions waiting (${s.left})."
          : 'A fresh start: ${s.name} has the most questions waiting for you (${s.left}).',
    );
  }
  final tried = questions.where((q) => q.attempted).toList()
    ..sort((a, b) => a.bestScore!.compareTo(b.bestScore!));
  if (tried.isEmpty) return null;
  return (
    question: tried.first,
    reason:
        "You've tried every question. This was your lowest score (${tried.first.bestScore}%), so it's the best one to try again.",
  );
}
