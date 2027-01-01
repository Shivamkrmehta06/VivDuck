import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:vivduck/auth/auth_screen.dart';
import 'package:vivduck/core/auth.dart';
import 'package:vivduck/core/theme.dart';

void main() {
  const signedIn = {
    'token': 'tok_1',
    'user': {
      'id': 'u_1',
      'name': 'Riya',
      'email': 'riya@example.com',
      'role': 'student',
    },
  };

  /// Opens the login screen on a server that answers with [answer].
  void screen(
    String name,
    Size size,
    (int, Map<String, dynamic>) Function(String path, Map body) answer,
    Future<void> Function(WidgetTester tester, List<String> calls) run,
  ) => testWidgets(name, (tester) async {
    SharedPreferences.setMockInitialValues({});
    Auth.instance.backend = HttpAuthBackend('http://vivduck.test');
    tester.view.physicalSize = size;
    tester.view.devicePixelRatio = 1;
    addTearDown(() {
      tester.view.reset();
      Auth.instance.backend = MockAuthBackend();
    });
    final calls = <String>[];
    await http.runWithClient(
      () async {
        await tester.pumpWidget(
          MaterialApp(
            theme: buildTheme(Brightness.dark),
            home: const AuthScreen(next: Scaffold(body: Text('inside'))),
          ),
        );
        await tester.pump(const Duration(milliseconds: 500));
        await run(tester, calls);
        expect(tester.takeException(), isNull);
        await Auth.instance.logout();
        await tester.pumpWidget(const SizedBox());
        await tester.pump(const Duration(seconds: 10)); // let timers end
      },
      () => MockClient((req) async {
        calls.add('${req.url.path} ${req.body}');
        final (status, body) = answer(
          req.url.path,
          jsonDecode(req.body) as Map,
        );
        return http.Response(jsonEncode(body), status);
      }),
    );
  });

  Future<void> wait(WidgetTester tester) async {
    for (var i = 0; i < 8; i++) {
      await tester.pump(const Duration(milliseconds: 100));
    }
  }

  Future<void> tap(WidgetTester tester, String text) async {
    await tester.ensureVisible(find.text(text).last);
    await tester.tap(find.text(text).last);
    await wait(tester);
  }

  final fields = find.byType(TextFormField);
  Map<String, dynamic> challenge(String id) => {
    'challenge_id': id,
    'email': 'riya@example.com',
  };

  Future<void> logIn(WidgetTester tester) async {
    await tester.enterText(fields.at(0), 'riya@example.com');
    await tester.enterText(fields.at(1), 'first-pass');
    await tap(tester, 'Log in');
  }

  screen(
    'logging in asks for the emailed code',
    const Size(1280, 1000),
    (path, body) => switch (path) {
      '/auth/login' => (202, challenge('c_1')),
      '/auth/resend' => (202, challenge('c_2')),
      _ when body['code'] == '123456' => (200, signedIn),
      _ => (401, {'error': "That code isn't right."}),
    },
    (tester, calls) async {
      await logIn(tester);
      expect(find.text('Check your email'), findsOneWidget);
      expect(find.textContaining('riya@example.com'), findsOneWidget);
      expect(Auth.instance.signedIn, isFalse);

      await tester.enterText(fields, '000000');
      await wait(tester);
      expect(find.text("That code isn't right."), findsOneWidget);
      expect(find.text('Enter all 6 digits'), findsNothing);
      expect(tester.widget<TextFormField>(fields).controller!.text, isEmpty);

      for (var i = 0; i < 60; i++) {
        await tester.pump(const Duration(seconds: 1));
      }
      await tap(tester, 'Send a new code');
      expect(find.textContaining('New code in'), findsOneWidget);

      await tester.enterText(fields, '123 456'); // as pasted
      await wait(tester);
      expect(calls.last, contains('"challenge_id":"c_2","code":"123456"'));
      expect(Auth.instance.user!.name, 'Riya');
      await tester.pump(const Duration(seconds: 2));
      await wait(tester);
      expect(find.text('inside'), findsOneWidget);
    },
  );

  screen(
    'a forgotten password is replaced with the emailed code',
    const Size(390, 844),
    (path, body) =>
        path == '/auth/forgot' ? (202, challenge('c_9')) : (200, signedIn),
    (tester, calls) async {
      await tap(tester, 'Forgot password?');
      await tap(tester, 'Send the code');
      expect(find.text('Enter your email'), findsOneWidget);
      expect(calls, isEmpty);

      await tester.enterText(fields, 'Riya@Example.com');
      await tap(tester, 'Send the code');
      expect(calls.single, contains('"email":"riya@example.com"'));

      await tester.enterText(fields.at(0), '123456');
      await tester.enterText(fields.at(1), 'short');
      await tap(tester, 'Save and sign in');
      expect(find.text('Use at least 8 characters'), findsOneWidget);
      expect(calls, hasLength(1));

      await tester.enterText(fields.at(1), 'second-pass');
      await tap(tester, 'Save and sign in');
      expect(
        calls.last,
        '/auth/reset {"challenge_id":"c_9","code":"123456","new_password":"second-pass"}',
      );
      expect(Auth.instance.signedIn, isTrue);
      await tester.pump(const Duration(seconds: 2));
    },
  );

  screen(
    'going back from the code keeps what was typed',
    const Size(1280, 1000),
    (path, body) => (202, challenge('c_1')),
    (tester, calls) async {
      await logIn(tester);
      await tap(tester, 'Back');
      expect(find.text('Forgot password?'), findsOneWidget);
      expect(
        tester.widget<TextFormField>(fields.at(0)).controller!.text,
        'riya@example.com',
      );
    },
  );
}
