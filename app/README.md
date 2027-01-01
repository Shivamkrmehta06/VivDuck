# VivDuck client

The Flutter client supports web, Android and iOS. Students submit written answers and complete a short viva. Teachers review the evidence, inspect class summaries and enter their own marks.

## Try the app with sample data

From the repository root, run

```sh
cd app
flutter pub get
flutter run -d chrome --dart-define=API_BASE_URL=mock
```

Choose the demo student to try a question or the demo teacher to see the sample dashboard. Mock mode reads bundled fixtures. It does not call Gemini or save work on the server.

## Development

- [Build and device setup](BUILD.md) covers server addresses, supported inputs and account flows.
- [Application architecture](../docs/Architecture.md) describes the grading and review workflow.
- [Root README](../README.md) includes the Express API setup and the complete test commands.

The web pond runs from the checked-in bundle at `web/scene/pond.js`. After editing the [Three.js source](scene/src), run `npm ci && npm test && npm run build` inside `app/scene` and commit the updated bundle with the source. The Flutter client can display a drawn pond when 3D is unavailable.
