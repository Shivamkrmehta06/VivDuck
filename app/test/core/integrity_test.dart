import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:vivduck/core/integrity.dart';
import 'package:vivduck/core/models.dart';

void main() {
  test('each question carries one of the server\'s trap phrases', () {
    expect(trapPhrases, contains(trapPhraseFor('binary_search')));
    expect(trapPhraseFor('binary_search'), trapPhraseFor('binary_search'));
    expect(trapNote('q_1'), contains(trapPhraseFor('q_1')));
    expect(hasTrapPhrase('It uses the  Lily Pad\nmethod.'), isTrue);
    expect(hasTrapPhrase('A lily grows on a pad.'), isFalse);
  });

  test('integrity reasons are for teachers only', () {
    const base = Review(
      needsReview: true,
      reasons: [ReviewReason('pasted', 'The answer was pasted.')],
    );
    final r = withIntegrity(base, aiTrap: true, away: (count: 3, ms: 42000));
    expect(r.reasons.map((x) => x.code), ['pasted', 'ai_trap', 'left_app']);
    expect(r.reasons.last.message, contains('3 times (42 s'));
    expect(r.forStudent.reasons.map((x) => x.code), ['pasted']);
    expect(
      withIntegrity(Review.none, aiTrap: true).forStudent.needsReview,
      isFalse,
    );
    expect(
      withIntegrity(
        Review.none,
        aiTrap: false,
        away: (count: 1, ms: 5000),
      ).needsReview,
      isFalse,
    );
  });

  test('follow-up time limits match the server', () {
    const q = 'What happens if the value appears three times in the list?';
    // Values from backend/ai/scoring.js followUpLimit.
    expect(
      [
        followUpLimit('probe', q),
        followUpLimit('what_if', q),
        followUpLimit('trap', q),
        followUpLimit('probe', q, marks: 20),
        followUpLimit('what_if', 'x ' * 500, marks: 100),
        followUpLimit('probe', 'Why?', marks: 1),
      ],
      [75, 105, 90, 105, 180, 60],
    );
  });

  test('time away is sent with the answer', () {
    final j = CreateSessionRequest(
      studentName: 'A',
      question: Question.custom('Explain photosynthesis.'),
      answerText: 'x',
      away: (count: 2, ms: 9000),
    ).toJson();
    expect(j['away'], {'count': 2, 'ms': 9000});
    expect(
      CreateSessionRequest(
        studentName: 'A',
        question: Question.custom('Explain photosynthesis.'),
        answerText: 'x',
      ).toJson().containsKey('away'),
      isFalse,
    );
  });

  testWidgets('leaving the app counts only while active and over 2 s', (
    tester,
  ) async {
    final t = AwayTracker()..attach();
    addTearDown(t.dispose);
    void go(AppLifecycleState s) =>
        tester.binding.handleAppLifecycleStateChanged(s);

    // Inactive: not counted.
    go(AppLifecycleState.inactive);
    go(AppLifecycleState.resumed);
    t.active = true;
    // A blip: not counted.
    go(AppLifecycleState.inactive);
    go(AppLifecycleState.resumed);
    expect(t.away, (count: 0, ms: 0));

    await tester.runAsync(() async {
      go(AppLifecycleState.inactive);
      go(AppLifecycleState.hidden);
      await Future<void>.delayed(const Duration(milliseconds: 2100));
      go(AppLifecycleState.inactive);
      go(AppLifecycleState.resumed);
    });
    expect(t.away.count, 1);
    expect(t.away.ms, greaterThanOrEqualTo(2000));
    expect(t.take().count, 1);
    expect(t.away, (count: 0, ms: 0));
  });
}
