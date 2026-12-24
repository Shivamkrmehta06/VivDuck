#!/usr/bin/env bash
# Vercel's build step: the build machine has no Flutter, so fetch it (same
# version as the Dockerfile), then build the web app.
set -euo pipefail
cd "$(dirname "$0")/.."

if ! command -v flutter >/dev/null; then
  version=$(sed -n 's/^ARG FLUTTER_VERSION=//p' Dockerfile)
  git clone --quiet --depth 1 --branch "$version" https://github.com/flutter/flutter.git /tmp/flutter
  export PATH="/tmp/flutter/bin:$PATH"
  # The build runs as root on files another user owns.
  git config --global --add safe.directory /tmp/flutter
fi
flutter config --no-analytics >/dev/null
cd app
flutter pub get
flutter build web --release
