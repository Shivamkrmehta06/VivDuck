import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:vivduck/auth/profile_screen.dart';
import 'package:vivduck/core/auth.dart';
import 'package:vivduck/home/home_screen.dart';

void main() {
  setUp(() => SharedPreferences.setMockInitialValues({}));

  testWidgets('phone home: Profile opens from the account menu', (
    tester,
  ) async {
    tester.view.physicalSize = const Size(390, 844);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.reset);
    await tester.runAsync(
      () => Auth.instance.register(
        name: 'Phone Tester',
        email: 'phone@example.com',
        password: 'long-enough',
        role: UserRole.student,
      ),
    );
    await tester.pumpWidget(const MaterialApp(home: HomeScreen()));
    await tester.pump(const Duration(seconds: 2));
    await tester.tap(find.text('PT'));
    await tester.pump(const Duration(seconds: 1));
    expect(find.text('Profile'), findsOneWidget);
    // The phone home animates every frame, so give the menu a few frames to
    // finish opening before tapping an item.
    for (var i = 0; i < 5; i++) {
      await tester.pump(const Duration(milliseconds: 200));
    }
    await tester.tap(find.text('Profile'));
    await tester.pump(const Duration(seconds: 1));
    await tester.pump(const Duration(seconds: 1));
    expect(find.byType(ProfileScreen), findsOneWidget);
    await tester.pumpWidget(const SizedBox());
    await tester.pump(const Duration(seconds: 5));
  });
}
