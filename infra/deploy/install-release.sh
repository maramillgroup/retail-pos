#!/usr/bin/env bash
# Установка готового релиза сервера учёта (собран в GitHub Actions, release-server.yml).
# На сервере ничего не компилируется. Запуск: GITHUB_TOKEN=… infra/deploy/install-release.sh server-v0.1.0-dev.1
# Шаги: скачать бинарник и sha256 → проверить сумму → миграции → переключить current → перезапуск → проверка /health.
# Если сервер после перезапуска не отвечает, current возвращается на прежний релиз.
set -euo pipefail

TAG="${1:?укажите метку релиза, например server-v0.1.0-dev.1}"
REPO="${REPO:-maramillgroup/retail-pos}"
ROOT=/opt/retail-pos
ENV_FILE=/etc/retail-pos/retail.env
HEALTH_URL="${HEALTH_URL:-http://172.18.0.1:8080/api/v1/core/health}"
: "${GITHUB_TOKEN:?нужен GITHUB_TOKEN с доступом к репозиторию}"

api() { curl -fsSL -H "Authorization: Bearer $GITHUB_TOKEN" -H "Accept: application/vnd.github+json" "https://api.github.com/repos/$REPO/$1"; }
download() { curl -fsSL -H "Authorization: Bearer $GITHUB_TOKEN" -H "Accept: application/octet-stream" -o "$2" "https://api.github.com/repos/$REPO/releases/assets/$1"; }

work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT

api "releases/tags/$TAG" > "$work/release.json"
asset_id() { python3 -I -c 'import json,sys; d=json.load(open(sys.argv[1])); print(next(a["id"] for a in d["assets"] if a["name"]==sys.argv[2]))' "$work/release.json" "$1"; }
download "$(asset_id retail-server)" "$work/retail-server"
download "$(asset_id retail-server.sha256)" "$work/retail-server.sha256"
(cd "$work" && sha256sum -c retail-server.sha256)
# Страница для телефона (ADR-0095) — в той же папке релиза: при возврате на прежний релиз возвращается и она.
phone="$(asset_id retail-phone.tar.gz 2>/dev/null || true)"
if [ -n "$phone" ]; then
  download "$phone" "$work/retail-phone.tar.gz"
  download "$(asset_id retail-phone.tar.gz.sha256)" "$work/retail-phone.tar.gz.sha256"
  (cd "$work" && sha256sum -c retail-phone.tar.gz.sha256)
fi

dest="$ROOT/releases/$TAG"
sudo install -d -o root -g root -m 755 "$dest"
sudo install -o root -g root -m 755 "$work/retail-server" "$dest/retail-server"
if [ -n "$phone" ]; then
  sudo install -d -o root -g root -m 755 "$dest/phone"
  sudo tar -C "$dest/phone" --no-same-owner --no-same-permissions -xzf "$work/retail-phone.tar.gz"
fi

echo "Миграции…"
sudo -u retail bash -c "set -a; . '$ENV_FILE'; set +a; '$dest/retail-server' migrate"

previous="$(readlink -f "$ROOT/current" 2>/dev/null || true)"
sudo ln -sfn "$dest" "$ROOT/current"
sudo systemctl restart retail-pos

for _ in $(seq 1 20); do
  if curl -fsS -m 2 "$HEALTH_URL" >/dev/null 2>&1; then
    echo "Установлен $TAG: $(curl -fsS -m 2 "$HEALTH_URL")"
    exit 0
  fi
  sleep 1
done

echo "Сервер не ответил после перезапуска — возврат на прежний релиз" >&2
if [ -n "$previous" ]; then
  sudo ln -sfn "$previous" "$ROOT/current"
  sudo systemctl restart retail-pos
fi
exit 1
