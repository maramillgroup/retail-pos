#!/usr/bin/env bash
# Подписать файлы обновления с номером сборки (ADR-0105): infra/desktop/sign-update.sh <папка bundle> <версия>
# Tauri при сборке закрепляет в подписи номер из tauri.conf.json («0.1.0»), он у всех сборок один. Программа сверяет
# подписанный номер с предложенным: старый файл не выдать за новый. Ключ — в TAURI_SIGNING_PRIVATE_KEY(_PASSWORD).
set -euo pipefail

bundle="$(cd "$1" && pwd)"
version="${2:?укажите версию, например 0.1.0-b1.22}"
signed=0
for f in "$bundle"/nsis/*.exe "$bundle"/macos/*.app.tar.gz; do
  [ -e "$f" ] || continue
  pnpm --filter @retail/desktop exec tauri signer sign --app-version "$version" "$f" > /dev/null
  signed=$((signed + 1))
done
[ "$signed" -gt 0 ] || { echo "в $bundle нет файлов обновления"; exit 1; }
echo "подписано с версией $version: $signed"
