import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:vivduck/core/duck.dart';
import 'package:vivduck/core/pond.dart';
import 'package:vivduck/core/theme.dart';
import 'package:vivduck/home/home_screen.dart';

void main() {
  testWidgets('without 3D, a wide home page keeps the drawn pond and duck', (
    tester,
  ) async {
    tester.view.physicalSize = const Size(1280, 800);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.reset);
    await tester.pumpWidget(
      MaterialApp(theme: buildTheme(Brightness.dark), home: const HomeScreen()),
    );
    await tester.pump(const Duration(seconds: 1));

    expect(find.byType(PondBackground), findsOneWidget);
    final duck = find.byWidgetPredicate((w) => w is Duck && w.size == 280);
    expect(duck, findsOneWidget);
    final fade = tester.widget<AnimatedOpacity>(
      find.ancestor(of: duck, matching: find.byType(AnimatedOpacity)).first,
    );
    expect(fade.opacity, 1);
    expect(find.text('What if the list were not sorted?'), findsOneWidget);
    expect(tester.takeException(), isNull);

    await tester.pumpWidget(const SizedBox());
    await tester.pump(const Duration(seconds: 4)); // let the ripple timer end
  });
}
