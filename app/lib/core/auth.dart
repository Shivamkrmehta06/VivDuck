import 'dart:convert';
import 'dart:math';

import 'package:flutter/foundation.dart';
import 'package:flutter/services.dart' show rootBundle;
import 'package:http/http.dart' as http;
import 'package:shared_preferences/shared_preferences.dart';

import 'api.dart';

enum UserRole { student, teacher }

class AppUser {
  final String id;
  final String name;
  final String email;
  final UserRole role;

  const AppUser({
    required this.id,
    required this.name,
    required this.email,
    required this.role,
  });

  /// How to greet the user: their first name, or the whole name when it
  /// starts with a title ("Ms. Rivera", not "Ms.").
  String get firstName {
    final parts = name.trim().split(RegExp(r'\s+'));
    return parts.first.endsWith('.') && parts.length > 1
        ? parts.take(2).join(' ')
        : parts.first;
  }

  bool get isTeacher => role == UserRole.teacher;

  /// Up to two initials for the avatar: "Ms. Rivera" → "MR".
  String get initials => name
      .split(' ')
      .where((p) => p.isNotEmpty)
      .take(2)
      .map((p) => p[0].toUpperCase())
      .join();

  /// The shared demo logins, which can't be renamed or have their password
  /// changed (contract 11).
  bool get isDemoAccount => id.startsWith('u_demo_');

  AppUser copyWith({String? name}) =>
      AppUser(id: id, name: name ?? this.name, email: email, role: role);

  factory AppUser.fromJson(Map<String, dynamic> j) => AppUser(
    id: j['id'] as String,
    name: j['name'] as String,
    email: j['email'] as String,
    role: j['role'] == 'teacher' ? UserRole.teacher : UserRole.student,
  );

  Map<String, dynamic> toJson() => {
    'id': id,
    'name': name,
    'email': email,
    'role': role.name,
  };
}

/// What a login or signup leads to: signed in, or a code to enter first.
sealed class AuthStep {
  const AuthStep();

  factory AuthStep.fromJson(Map<String, dynamic> j) => j.containsKey('token')
      ? AuthResult.fromJson(j)
      : PendingCode(j['challenge_id'] as String, j['email'] as String);
}

/// A 6-digit code was emailed to [email] (contract 12).
class PendingCode extends AuthStep {
  final String id;
  final String email;
  const PendingCode(this.id, this.email);
}

class AuthResult extends AuthStep {
  final String token;
  final AppUser user;
  const AuthResult(this.token, this.user);

  factory AuthResult.fromJson(Map<String, dynamic> j) => AuthResult(
    j['token'] as String,
    AppUser.fromJson(j['user'] as Map<String, dynamic>),
  );
}

abstract class AuthBackend {
  Future<AuthStep> login(String email, String password);
  Future<AuthStep> register({
    required String name,
    required String email,
    required String password,
    required UserRole role,
    String? inviteCode,
  });

  /// Contract 12.
  Future<AuthStep> verify(PendingCode pending, String code);
  Future<AuthStep> resend(PendingCode pending);
  Future<AuthStep> forgot(String email);
  Future<AuthStep> reset(PendingCode pending, String code, String password);

  /// Contract 11. [token] and [user] are the signed-in session.
  Future<AppUser> updateName(String token, AppUser user, String name);
  Future<void> changePassword(
    String token,
    AppUser user,
    String current,
    String next,
  );
}

/// Holds the signed-in user and persists the session across restarts.
class Auth extends ValueNotifier<AppUser?> {
  Auth._(this._backend) : super(null);

  static final Auth instance = Auth._(
    apiBaseUrl.isEmpty ? MockAuthBackend() : HttpAuthBackend(apiBaseUrl),
  );

  static const _kToken = 'vd.token';
  static const _kUser = 'vd.user';

  AuthBackend _backend;

  @visibleForTesting
  set backend(AuthBackend b) => _backend = b;

  String? _token;

  String? get token => _token;
  AppUser? get user => value;
  bool get signedIn => value != null;

  /// Restore a saved session. Safe to call when storage is unavailable.
  Future<void> restore() async {
    try {
      final prefs = await SharedPreferences.getInstance();
      final raw = prefs.getString(_kUser);
      _token = prefs.getString(_kToken);
      if (raw != null && _token != null) {
        value = AppUser.fromJson(jsonDecode(raw) as Map<String, dynamic>);
      }
    } catch (_) {
      // No storage (private window etc.) — start signed out.
    }
  }

  /// Null once signed in, else the emailed code to ask for.
  Future<PendingCode?> login(String email, String password) async =>
      _take(await _backend.login(email.trim().toLowerCase(), password));

  /// Null once signed in, else the emailed code to ask for.
  Future<PendingCode?> register({
    required String name,
    required String email,
    required String password,
    required UserRole role,
    String? inviteCode,
  }) async => _take(
    await _backend.register(
      name: name.trim(),
      email: email.trim().toLowerCase(),
      password: password,
      role: role,
      inviteCode: inviteCode?.trim(),
    ),
  );

  Future<PendingCode?> verify(PendingCode pending, String code) async =>
      _take(await _backend.verify(pending, code));

  Future<PendingCode?> resend(PendingCode pending) async =>
      _take(await _backend.resend(pending));

  Future<PendingCode?> forgot(String email) async =>
      _take(await _backend.forgot(email.trim().toLowerCase()));

  Future<PendingCode?> reset(
    PendingCode pending,
    String code,
    String password,
  ) async => _take(await _backend.reset(pending, code, password));

  bool get isDemo => _backend is MockAuthBackend;

  Future<AppUser> updateName(String name) async {
    final user = await _backend.updateName(_token ?? '', value!, name.trim());
    value = user;
    try {
      final prefs = await SharedPreferences.getInstance();
      await prefs.setString(_kUser, jsonEncode(user.toJson()));
    } catch (_) {}
    return user;
  }

  Future<void> changePassword(String current, String next) =>
      _backend.changePassword(_token ?? '', value!, current, next);

  /// One-tap demo accounts (demo mode only; empty against a real backend).
  Future<List<({String email, String password, UserRole role})>>
  demoAccounts() async {
    final b = _backend;
    return b is MockAuthBackend ? b.demoAccounts() : const [];
  }

  Future<void> logout() async {
    _token = null;
    value = null;
    try {
      final prefs = await SharedPreferences.getInstance();
      await prefs.remove(_kToken);
      await prefs.remove(_kUser);
    } catch (_) {}
  }

  Future<PendingCode?> _take(AuthStep step) async {
    switch (step) {
      case PendingCode():
        return step;
      case AuthResult():
        await _save(step);
        return null;
    }
  }

  Future<void> _save(AuthResult r) async {
    _token = r.token;
    value = r.user;
    try {
      final prefs = await SharedPreferences.getInstance();
      await prefs.setString(_kToken, r.token);
      await prefs.setString(_kUser, jsonEncode(r.user.toJson()));
    } catch (_) {}
  }
}

class HttpAuthBackend implements AuthBackend {
  final String base;
  HttpAuthBackend(this.base);

  Future<AuthStep> _post(String path, Map<String, dynamic> body) async =>
      AuthStep.fromJson(await _send('POST', path, body));

  Future<Map<String, dynamic>> _send(
    String method,
    String path,
    Map<String, dynamic> body, {
    String? token,
  }) async {
    http.Response res;
    try {
      final req =
          http.Request(
              method,
              Uri.parse('${base.replaceAll(RegExp(r'/$'), '')}$path'),
            )
            ..headers['Content-Type'] = 'application/json'
            ..body = jsonEncode(body);
      if (token != null) req.headers['Authorization'] = 'Bearer $token';
      res = await req
          .send()
          .then(http.Response.fromStream)
          .timeout(const Duration(seconds: 30));
    } catch (_) {
      throw ApiException(unreachableMessage('pond'));
    }
    Map<String, dynamic>? json;
    try {
      json = jsonDecode(res.body) as Map<String, dynamic>;
    } catch (_) {}
    if (res.statusCode >= 200 && res.statusCode < 300 && json != null) {
      return json;
    }
    throw ApiException(
      json?['error'] as String? ?? 'Something went wrong (${res.statusCode}).',
      status: res.statusCode,
    );
  }

  @override
  Future<AuthStep> login(String email, String password) =>
      _post('/auth/login', {'email': email, 'password': password});

  @override
  Future<AuthStep> verify(PendingCode pending, String code) =>
      _post('/auth/verify', {'challenge_id': pending.id, 'code': code});

  @override
  Future<AuthStep> resend(PendingCode pending) =>
      _post('/auth/resend', {'challenge_id': pending.id});

  @override
  Future<AuthStep> forgot(String email) =>
      _post('/auth/forgot', {'email': email});

  @override
  Future<AuthStep> reset(PendingCode pending, String code, String password) =>
      _post('/auth/reset', {
        'challenge_id': pending.id,
        'code': code,
        'new_password': password,
      });

  @override
  Future<AuthStep> register({
    required String name,
    required String email,
    required String password,
    required UserRole role,
    String? inviteCode,
  }) => _post('/auth/register', {
    'name': name,
    'email': email,
    'password': password,
    'role': role.name,
    if (inviteCode != null && inviteCode.isNotEmpty) 'invite_code': inviteCode,
  });

  @override
  Future<AppUser> updateName(String token, AppUser user, String name) async =>
      AppUser.fromJson(
        (await _send('PATCH', '/auth/me', {'name': name}, token: token))['user']
            as Map<String, dynamic>,
      );

  @override
  Future<void> changePassword(
    String token,
    AppUser user,
    String current,
    String next,
  ) => _send('POST', '/auth/password', {
    'current_password': current,
    'new_password': next,
  }, token: token);
}

/// Demo-mode accounts: seeded from assets/fixtures/demo_accounts.json, plus
/// anything registered this run (kept in memory only).
class MockAuthBackend implements AuthBackend {
  final _rand = Random();
  List<_MockAccount>? _accounts;
  List<_MockAccount> _seeded = const [];

  Future<List<_MockAccount>> _load() async {
    if (_accounts != null) return _accounts!;
    final raw = await rootBundle.loadString(
      'assets/fixtures/demo_accounts.json',
    );
    final list = (jsonDecode(raw) as Map<String, dynamic>)['accounts'] as List;
    _seeded = [
      for (final a in list.cast<Map<String, dynamic>>())
        _MockAccount(AppUser.fromJson(a), a['password'] as String),
    ];
    return _accounts = [..._seeded];
  }

  String _token() => 'tok_${_rand.nextInt(0x7fffffff).toRadixString(16)}';

  @override
  Future<AuthResult> login(String email, String password) async {
    await Future.delayed(const Duration(milliseconds: 700));
    final accounts = await _load();
    final match = accounts.where(
      (a) => a.user.email == email && a.password == password,
    );
    if (match.isEmpty) {
      throw const ApiException(
        "That email and password don't match.",
        status: 401,
      );
    }
    return AuthResult(_token(), match.first.user);
  }

  @override
  Future<AuthResult> register({
    required String name,
    required String email,
    required String password,
    required UserRole role,
    String? inviteCode,
  }) async {
    await Future.delayed(const Duration(milliseconds: 900));
    final accounts = await _load();
    if (name.isEmpty || !email.contains('@') || password.length < 8) {
      throw const ApiException('request body is invalid', status: 400);
    }
    if (accounts.any((a) => a.user.email == email)) {
      throw const ApiException(
        'An account with this email already exists.',
        status: 409,
      );
    }
    final user = AppUser(
      id: 'u_${_rand.nextInt(0xFFFF).toRadixString(16)}',
      name: name,
      email: email,
      role: role,
    );
    accounts.add(_MockAccount(user, password));
    return AuthResult(_token(), user);
  }

  // Demo mode sends no email, so it never asks for a code.
  static const _noEmail = ApiException("Demo mode doesn't send emails.");

  @override
  Future<AuthStep> verify(PendingCode pending, String code) => throw _noEmail;
  @override
  Future<AuthStep> resend(PendingCode pending) => throw _noEmail;
  @override
  Future<AuthStep> forgot(String email) => throw _noEmail;
  @override
  Future<AuthStep> reset(PendingCode pending, String code, String password) =>
      throw _noEmail;

  static const _demoLocked = ApiException(
    "Demo accounts are shared, so their name and password can't be changed.",
    status: 403,
  );

  Future<_MockAccount> _account(AppUser user) async {
    if (user.isDemoAccount) throw _demoLocked;
    final match = (await _load()).where((a) => a.user.id == user.id);
    if (match.isEmpty) {
      throw const ApiException('Please sign in first.', status: 401);
    }
    return match.first;
  }

  @override
  Future<AppUser> updateName(String token, AppUser user, String name) async {
    await Future.delayed(const Duration(milliseconds: 400));
    if (name.isEmpty) {
      throw const ApiException('Please enter your name.', status: 400);
    }
    final a = await _account(user);
    a.user = a.user.copyWith(name: name);
    return a.user;
  }

  @override
  Future<void> changePassword(
    String token,
    AppUser user,
    String current,
    String next,
  ) async {
    await Future.delayed(const Duration(milliseconds: 500));
    if (next.length < 8) {
      throw const ApiException(
        'The new password needs at least 8 characters.',
        status: 400,
      );
    }
    final a = await _account(user);
    if (a.password != current) {
      throw const ApiException(
        "Your current password isn't right.",
        status: 401,
      );
    }
    a.password = next;
  }

  /// Demo accounts for the one-tap buttons on the login screen.
  Future<List<({String email, String password, UserRole role})>>
  demoAccounts() async {
    await _load();
    return [
      for (final a in _seeded)
        (email: a.user.email, password: a.password, role: a.user.role),
    ];
  }
}

class _MockAccount {
  AppUser user;
  String password;
  _MockAccount(this.user, this.password);
}
