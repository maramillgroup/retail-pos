#!/usr/bin/env bash
# Проверка установщика macOS (CI, Apple Silicon): dmg открывается, приложение подписано целиком (ad-hoc),
# в бинарнике обе архитектуры, приложение запускается. Окно Gatekeeper «Всё равно открыть» автоматически не проверить.
set -euo pipefail
DMG="${1:?путь к .dmg}"

mnt="$(mktemp -d)"
hdiutil attach -nobrowse -readonly -mountpoint "$mnt" "$DMG" >/dev/null
trap 'hdiutil detach "$mnt" -quiet || true' EXIT

app="$(find "$mnt" -maxdepth 1 -name '*.app' | head -1)"
[ -n "$app" ] || { echo "в dmg нет .app"; exit 1; }
echo "Приложение: $(basename "$app")"

echo "— Подпись (строгая проверка всего пакета):"
codesign --verify --deep --strict --verbose=2 "$app"
codesign -dv "$app" 2>&1 | grep -E 'Signature=|Identifier=|Format='
codesign -dv "$app" 2>&1 | grep -q 'Signature=adhoc' || { echo "подпись не ad-hoc"; exit 1; }

exe="$app/Contents/MacOS/$(/usr/libexec/PlistBuddy -c 'Print :CFBundleExecutable' "$app/Contents/Info.plist")"
echo "— Архитектуры: $(lipo -archs "$exe")"
lipo -archs "$exe" | grep -q arm64 && lipo -archs "$exe" | grep -q x86_64

echo "— Копия «как после скачивания» (атрибут карантина) и проверка подписи после копирования:"
work="$(mktemp -d)"
ditto "$app" "$work/$(basename "$app")"
copy="$work/$(basename "$app")"
xattr -w com.apple.quarantine "0083;$(printf %x "$(date +%s)");Safari;" "$copy"
codesign --verify --deep --strict "$copy"
echo "   Gatekeeper (ожидается «rejected» без нотаризации, но не «damaged»):"
spctl --assess --type execute -vv "$copy" 2>&1 | sed 's/^/   /' || true

echo "— Запуск на $(uname -m):"
"$exe" & pid=$!
sleep 8
if kill -0 "$pid" 2>/dev/null; then
  echo "   работает через 8 с"
  kill "$pid"
else
  wait "$pid"; echo "   завершилось сразу — ошибка"; exit 1
fi
