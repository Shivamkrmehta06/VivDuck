import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:vivduck/auth/auth_screen.dart';
import 'package:vivduck/core/duck.dart';
import 'package:vivduck/core/pond_stage.dart';
import 'package:vivduck/core/theme.dart';

void main() {
  testWidgets('without 3D, the wide login keeps its drawn, reacting duck', (
    tester,
  ) async {
    tester.view.physicalSize = const Size(1280, 1000);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.reset);
    await tester.pumpWidget(
      MaterialApp(theme: buildTheme(Brightness.dark), home: const AuthScreen()),
    );
    await tester.pump(const Duration(milliseconds: 500));

    final stage = find.byType(PondStage);
    final duck = find.byWidgetPredicate((w) => w is Duck && w.size == 300);
    expect(tester.getSize(stage), const Size(1280, 1000));

    await tester.tap(find.byType(TextFormField).at(1));
    await tester.pump(const Duration(milliseconds: 500));
    expect(tester.widget<Duck>(duck).mood, DuckMood.shy);
    expect(tester.takeException(), isNull);

    await tester.pumpWidget(const SizedBox());
    await tester.pump(const Duration(seconds: 10)); // let its timers end
  });
}
