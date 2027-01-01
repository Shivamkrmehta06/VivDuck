import 'package:flutter/gestures.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:vivduck/core/theme.dart';
import 'package:vivduck/home/home_screen.dart';

void main() {
  Future<void> open(WidgetTester tester, Size size) async {
    tester.view.physicalSize = size;
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.reset);
    await tester.pumpWidget(
      MaterialApp(theme: buildTheme(Brightness.dark), home: const HomeScreen()),
    );
    await tester.pump(const Duration(seconds: 1));
  }

  Future<void> settle(WidgetTester tester) async {
    for (var i = 0; i < 14; i++) {
      await tester.pump(const Duration(milliseconds: 100));
    }
  }

  Future<void> close(WidgetTester tester) async {
    expect(tester.takeException(), isNull);
    await tester.pumpWidget(const SizedBox());
    await tester.pump(const Duration(seconds: 4)); // let the ripple timer end
  }

  final about = find.text('Built for students and teachers');
  final how = find.text('From answer to feedback in three steps');
  final maker = find.text('Shivam Kumar Mehta');

  testWidgets('one push of the wheel turns one page of the home', (
    tester,
  ) async {
    await open(tester, const Size(1280, 800));
    expect(about, findsNothing);

    var clock = const Duration(seconds: 10);
    Future<void> wheel(double dy, {int ms = 1000}) async {
      clock += Duration(milliseconds: ms);
      await tester.sendEventToBinding(
        PointerScrollEvent(
          timeStamp: clock,
          position: const Offset(300, 400),
          scrollDelta: Offset(0, dy),
        ),
      );
    }

    await wheel(60);
    // The trackpad keeps rolling, more and more slowly.
    for (var dy = 50.0; dy > 1; dy *= 0.85) {
      await wheel(dy, ms: 16);
    }
    await settle(tester);
    await wheel(0.8, ms: 16);
    await settle(tester);
    expect(about, findsOneWidget);
    expect(how, findsNothing);

    await wheel(120);
    await settle(tester);
    expect(how, findsOneWidget);
    expect(about, findsNothing);

    await wheel(-120);
    await settle(tester);
    expect(about, findsOneWidget);

    await tester.sendKeyEvent(LogicalKeyboardKey.end);
    await settle(tester);
    expect(maker, findsOneWidget);
    await close(tester);
  });

  testWidgets('a small window scrolls the same pages the usual way', (
    tester,
  ) async {
    await open(tester, const Size(1280, 600));
    expect(about, findsOneWidget);
    expect(maker, findsOneWidget);
    await close(tester);
  });
}
