import 'package:flutter_test/flutter_test.dart';
import 'package:vivduck/core/models.dart';
import 'package:vivduck/viva/question_pick.dart';

Question q(String id, String subject, {int? best, String? author}) => Question(
  id: id,
  title: id,
  subject: subject,
  prompt: 'Explain $id.',
  marks: 10,
  points: 4,
  origin: author == null ? 'sample' : 'teacher',
  author: author,
  bestScore: best,
);

void main() {
  test('questions are grouped by subject with what is left', () {
    final groups = SubjectGroup.of([
      q('h1', 'History', author: 'Ms Rao'),
      q('a1', 'Algorithms', best: 80),
      q('h2', 'History', best: 40, author: 'Mr Lee'),
      q('g1', ''),
    ]);
    expect(groups.map((g) => g.name), ['History', 'Algorithms', 'General']);
    final history = groups.first;
    expect([history.total, history.done, history.left], [2, 1, 1]);
    expect(history.average, 40);
    expect(history.authors, ['Ms Rao', 'Mr Lee']);
    expect(history.ordered.map((x) => x.id), ['h1', 'h2']);
    expect(groups[1].left, 0);
    expect(groups[2].average, isNull);
  });

  test('the duck picks something new from the weakest subject', () {
    final qs = [
      q('a1', 'Algorithms', best: 90),
      q('a2', 'Algorithms'),
      q('h1', 'History', best: 35),
      q('h2', 'History'),
    ];
    final p = pickFor(qs)!;
    expect(p.question.id, 'h2');
    expect(p.reason, contains('History is your weakest subject'));
    // "Another" skips what was already suggested.
    expect(pickFor(qs, skip: {'h2'})!.question.id, 'a2');
  });

  test('with nothing tried, the subject with the most waiting', () {
    final p = pickFor([
      q('a1', 'Algorithms'),
      q('h1', 'History'),
      q('h2', 'History'),
    ])!;
    expect(p.question.subjectLabel, 'History');
    expect(p.reason, contains('fresh start'));
    // Once something is done elsewhere, it is "something new" instead.
    final next = pickFor([
      q('a1', 'Algorithms', best: 70),
      q('h1', 'History'),
      q('h2', 'History'),
    ])!;
    expect(next.reason, contains("haven't tried History yet"));
  });

  test('with everything tried, the lowest score to try again', () {
    final p = pickFor([
      q('a1', 'Algorithms', best: 70),
      q('h1', 'History', best: 30),
    ])!;
    expect(p.question.id, 'h1');
    expect(p.reason, contains('lowest score (30%)'));
    expect(pickFor(const []), isNull);
  });
}
