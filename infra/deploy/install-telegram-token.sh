#!/usr/bin/env bash
# Токен Telegram-бота на сервер (ADR-0046 п. 10): берёт зашифрованный артефакт последнего прогона «Telegram token»
# для этого сервера, расшифровывает закрытым ключом сервера (/etc/retail-pos/telegram-token.key, права 600), пишет
# TELEGRAM_BOT_TOKEN в файл переменных окружения (права 600) и перезапускает сервер. Токен на экран не выводится.
# Запуск: GITHUB_TOKEN=… infra/deploy/install-telegram-token.sh dev
set -euo pipefail

SERVER="${1:?укажите сервер: dev или prod}"
REPO="${REPO:-maramillgroup/retail-pos}"
ENV_FILE=/etc/retail-pos/retail.env
KEY=/etc/retail-pos/telegram-token.key
: "${GITHUB_TOKEN:?нужен GITHUB_TOKEN с доступом к репозиторию}"

work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
chmod 700 "$work"

curl -fsSL -H "Authorization: Bearer $GITHUB_TOKEN" -H "Accept: application/vnd.github+json" \
  "https://api.github.com/repos/$REPO/actions/artifacts?name=telegram-token-$SERVER&per_page=1" > "$work/list.json"
url="$(python3 -I -c 'import json,sys; a=json.load(open(sys.argv[1]))["artifacts"]; print(a[0]["archive_download_url"] if a and not a[0]["expired"] else "")' "$work/list.json")"
[ -n "$url" ] || { echo "Нет свежего артефакта telegram-token-$SERVER — запустите «Telegram token» в Actions" >&2; exit 1; }
curl -fsSL -H "Authorization: Bearer $GITHUB_TOKEN" -o "$work/a.zip" "$url"
python3 -I -c 'import sys,zipfile; zipfile.ZipFile(sys.argv[1]).extract("telegram-token.bin", sys.argv[2])' "$work/a.zip" "$work"

# Расшифровка и запись — без вывода токена; файл окружения остаётся 600.
sudo openssl pkeyutl -decrypt -inkey "$KEY" -pkeyopt rsa_padding_mode:oaep -pkeyopt rsa_oaep_md:sha256 \
  -in "$work/telegram-token.bin" -out "$work/token"
sudo chown "$(id -u)" "$work/token"
grep -qE '^[0-9]{6,12}:[A-Za-z0-9_-]{30,}$' "$work/token" || { echo "Расшифровано не то — токен не записан" >&2; exit 1; }
sudo cp -p "$ENV_FILE" "$ENV_FILE.bak-$(date +%Y%m%d%H%M)"
sudo python3 -I - "$ENV_FILE" "$work/token" <<'PY'
import os, sys
env, src = sys.argv[1], sys.argv[2]
token = open(src).read().strip()
lines = [l for l in open(env).read().splitlines() if not l.startswith("TELEGRAM_BOT_TOKEN=")]
lines.append("TELEGRAM_BOT_TOKEN=" + token)
st = os.stat(env)
with open(env, "w") as f:
    f.write("\n".join(lines) + "\n")
os.chmod(env, 0o600)
os.chown(env, st.st_uid, st.st_gid)
PY
shred -u "$work/token" 2>/dev/null || rm -f "$work/token"
sudo systemctl restart retail-pos
echo "Токен Telegram-бота записан в $ENV_FILE (права 600), сервер перезапущен"
