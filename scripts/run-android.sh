#!/usr/bin/env bash
# Runs the app on every plugged-in Android phone (or emulator), first
# forwarding each device's localhost:8000 to this computer's backend.
# The forwarding is lost whenever a phone reconnects, so run this instead of
# plain `flutter run` (extra flags are passed on, e.g. --release).
set -euo pipefail
cd "$(dirname "$0")/../app"

devices=$(adb devices | awk 'NR > 1 && $2 == "device" { print $1 }')
if [ -z "$devices" ]; then
  echo "No Android device found. Plug the phone in and allow USB debugging." >&2
  exit 1
fi
for d in $devices; do
  adb -s "$d" reverse tcp:8000 tcp:8000
  echo "Forwarding $d localhost:8000 -> this computer"
done

if ! curl -s -m 3 http://localhost:8000/health >/dev/null; then
  echo "Warning: the backend isn't answering on port 8000. Start it with: cd backend && npm run dev" >&2
fi

first=$(echo "$devices" | head -n 1)
exec flutter run -d "$first" "$@"
