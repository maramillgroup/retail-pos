#!/usr/bin/env bash
# Предложить компьютерам новую версию программы (ADR-0105): infra/deploy/publish-desktop.sh desktop-v0.1.0-b1.22
# Берёт описание сборки из релиза GitHub и публикует его на этом сервере учёта; магазины получают уведомление.
# Сервер учёта к этому времени уже обновлён (docs/runbook.md). Больше не предлагать: publish-desktop.sh off
set -euo pipefail

TAG="${1:?укажите метку релиза, например desktop-v0.1.0-b1.22, или off}"
REPO="${REPO:-maramillgroup/retail-pos}"
ENV_FILE=/etc/retail-pos/retail.env
server() { sudo -u retail bash -c "set -a; . '$ENV_FILE'; set +a; exec /opt/retail-pos/current/retail-server \"\$@\"" retail "$@"; }

if [ "$TAG" = off ]; then
  server desktop-release off
  exit
fi
file="$(mktemp --suffix=.json)"
trap 'rm -f "$file"' EXIT
curl -fsSL -o "$file" "https://github.com/$REPO/releases/download/$TAG/desktop-update.json"
chmod 644 "$file"
# Файлы на месте: иначе магазины получили бы уведомление о том, чего не скачать.
python3 -I -c 'import json,sys; [print(p["url"]) for p in json.load(open(sys.argv[1]))["platforms"].values()]' "$file" |
  while read -r url; do curl -fsSIL -o /dev/null "$url"; done
server desktop-release set "$file"
