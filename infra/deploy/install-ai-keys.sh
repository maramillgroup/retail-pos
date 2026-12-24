#!/usr/bin/env bash
# Ключи служб ИИ на сервер (ADR-0069): берёт зашифрованный артефакт последнего прогона «AI keys» для этого сервера,
# расшифровывает закрытым ключом сервера (/etc/retail-pos/telegram-token.key, права 600), пишет ANTHROPIC_API_KEY и
# YANDEX_SPEECH_API_KEY в файл переменных окружения (права 600) и перезапускает сервер. Ключа, которого в артефакте
# нет, не касается. Ключи на экран не выводятся.
# Запуск: GITHUB_TOKEN=… infra/deploy/install-ai-keys.sh dev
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
  "https://api.github.com/repos/$REPO/actions/artifacts?name=ai-keys-$SERVER&per_page=1" > "$work/list.json"
url="$(python3 -I -c 'import json,sys; a=json.load(open(sys.argv[1]))["artifacts"]; print(a[0]["archive_download_url"] if a and not a[0]["expired"] else "")' "$work/list.json")"
[ -n "$url" ] || { echo "Нет свежего артефакта ai-keys-$SERVER — запустите «AI keys» в Actions" >&2; exit 1; }
curl -fsSL -H "Authorization: Bearer $GITHUB_TOKEN" -o "$work/a.zip" "$url"

sudo cp -p "$ENV_FILE" "$ENV_FILE.bak-$(date +%Y%m%d%H%M)"
for name in ANTHROPIC_API_KEY YANDEX_SPEECH_API_KEY; do
  python3 -I -c 'import sys,zipfile
z = zipfile.ZipFile(sys.argv[1])
if sys.argv[2] in z.namelist(): z.extract(sys.argv[2], sys.argv[3])' "$work/a.zip" "$name.bin" "$work"
  if [ ! -f "$work/$name.bin" ]; then echo "$name: в артефакте нет, прежний не тронут"; continue; fi
  sudo openssl pkeyutl -decrypt -inkey "$KEY" -pkeyopt rsa_padding_mode:oaep -pkeyopt rsa_oaep_md:sha256 \
    -in "$work/$name.bin" -out "$work/key"
  sudo chown "$(id -u)" "$work/key"
  grep -qE '^[A-Za-z0-9_-]{20,250}$' "$work/key" || { echo "$name: расшифровано не то — ключ не записан" >&2; exit 1; }
  sudo python3 -I - "$ENV_FILE" "$work/key" "$name" <<'PY'
import os, sys
env, src, name = sys.argv[1:4]
key = open(src).read().strip()
lines = [l for l in open(env).read().splitlines() if not l.startswith(name + "=")]
lines.append(name + "=" + key)
st = os.stat(env)
with open(env, "w") as f:
    f.write("\n".join(lines) + "\n")
os.chmod(env, 0o600)
os.chown(env, st.st_uid, st.st_gid)
PY
  shred -u "$work/key" 2>/dev/null || rm -f "$work/key"
  echo "$name записан в $ENV_FILE (права 600)"
done
sudo systemctl restart retail-pos
echo "Сервер перезапущен"
