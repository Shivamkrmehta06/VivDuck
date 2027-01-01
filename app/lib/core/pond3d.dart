/// The 3D pond (app/scene) behind the home page's headline. It runs in
/// browsers only; elsewhere this is an empty box that never becomes ready.
library;

export 'pond3d_stub.dart' if (dart.library.js_interop) 'pond3d_web.dart';
