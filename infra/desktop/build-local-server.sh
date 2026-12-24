#!/usr/bin/env bash
# Сервер на ПК (ADR-0044 п. 1) для установщика: retail-server со встроенной PostgreSQL 16 рядом с программой
# (Tauri externalBin `binaries/retail-server-<платформа>`). Запуск — из корня репозитория, в сборке установщиков.
# PostgreSQL урезана до нужного (ADR-0047 п. 5, infra/desktop/trim-postgresql.py) и перед встраиванием проверяется
# запуском: initdb, сервер, pg_dump / pg_restore. macOS — только Apple Silicon.
set -euo pipefail
export SQLX_OFFLINE=true
# Та же основная версия PostgreSQL, что на сервере учёта.
export POSTGRESQL_VERSION="^16"
out=apps/desktop/src-tauri/binaries
mkdir -p "$out"
case "$(uname -s)" in
  Darwin) target=aarch64-apple-darwin; exe="" ;;
  MINGW* | MSYS* | CYGWIN*) target=x86_64-pc-windows-msvc; exe=".exe" ;;
  *)
    echo "сервер ПК собирается только для macOS и Windows" >&2
    exit 1
    ;;
esac

build() { cargo build --release -p retail-server --features local-bundled --target "$target"; }

# 1. Первая сборка скачивает архив PostgreSQL в папку сборки postgresql_embedded.
build
archive=$(ls -t target/"$target"/release/build/postgresql_embedded-*/out/postgresql.tar.gz | head -1)
echo "Архив PostgreSQL: $archive ($(du -h "$archive" | cut -f1))"

# 2. Урезать (повторный запуск ничего не меняет: удалять уже нечего).
"$(command -v python3 || command -v python)" infra/desktop/trim-postgresql.py "$archive"

# 3. Проверка урезанной: создать базу, запустить сервер, сделать и прочитать копию.
check=$(mktemp -d)
tar -xzf "$archive" -C "$check"
pg=$(ls -d "$check"/postgresql-*)
"$pg/bin/initdb$exe" -D "$check/data" -U postgres -A trust -E UTF8 --no-instructions >/dev/null
"$pg/bin/pg_ctl$exe" -D "$check/data" -o "-p 55439 -c listen_addresses=localhost" -w -l "$check/log" start
"$pg/bin/pg_dump$exe" -h localhost -p 55439 -U postgres -Fc -f "$check/copy.dump" postgres
"$pg/bin/pg_restore$exe" --list "$check/copy.dump" >/dev/null
"$pg/bin/pg_ctl$exe" -D "$check/data" -w stop
rm -rf "$check"
echo "Урезанная PostgreSQL: initdb, сервер, pg_dump, pg_restore — работают"

# 4. Сборка с урезанным архивом внутри. Cargo не следит за файлами сторонних библиотек — отметку о сборке самой
#    postgresql_embedded убираем, она пересобирается с новым архивом (папку сборочного скрипта с архивом не трогаем).
for d in target/"$target"/release/.fingerprint/postgresql_embedded-*; do
  if ls "$d" | grep -q '^lib-postgresql_embedded'; then rm -rf "$d"; fi
done
build
cp "target/$target/release/retail-server$exe" "$out/retail-server-$target$exe"
ls -l "$out"
# Сервер ПК целиком: база создаётся, все миграции проходят, API отвечает (b1.12 и b1.13: в урезанной PostgreSQL не было
# pg_trgm — сервер ПК не запускался, программа молча работала напрямую с сервером учёта).
# Второй запуск на той же базе: программы PostgreSQL распаковываются один раз (замечание 477).
run=$(mktemp -d)
for n in 1 2; do
  rm -f "$run/stop"
  while [ ! -e "$run/stop" ]; do sleep 1; done | "$out/retail-server-$target$exe" local --data "$run/data" >"$run/log" 2>&1 &
  for _ in $(seq 1 90); do
    if grep -q RETAIL_LOCAL_LISTEN "$run/log"; then break; fi
    sleep 1
  done
  touch "$run/stop"
  wait $! || true
  if ! grep -q RETAIL_LOCAL_LISTEN "$run/log"; then
    tail -20 "$run/log" >&2
    echo "Сервер ПК не запустился (запуск $n)" >&2
    exit 1
  fi
  if [ "$n" = 1 ]; then touch "$run/data/pg-bin/first"; fi
done
if [ ! -e "$run/data/pg-bin/first" ]; then echo "Программы PostgreSQL распакованы второй раз" >&2; exit 1; fi
rm -rf "$run"
echo "Сервер ПК: база, миграции, API — работают"
# Windows (ADR-0074): серверу внешняя Visual C++ Runtime не нужна, а PostgreSQL берёт свою, из папки программы, — и после
# обновления прежней сборки, распаковавшей базу без неё.
if [ -n "$exe" ]; then
  "$(command -v python3 || command -v python)" infra/desktop/trim-postgresql.py --static "$out/retail-server-$target$exe"
  powershell -NoProfile -ExecutionPolicy Bypass -File infra/desktop/check-local-server.ps1 \
    -Exe "$(cygpath -w "$PWD/$out/retail-server-$target$exe")" -Data "$(cygpath -w "$(mktemp -d -p "$(cygpath -u "${RUNNER_TEMP:-$TMP}")")")" -Upgrade
fi
# Архив внутри сервера — урезанный, байт в байт. По размеру файла не узнать: сервер растёт вместе с программой.
"$(command -v python3 || command -v python)" - "$archive" "$out/retail-server-$target$exe" <<'PY'
import sys

archive, server = (open(p, "rb").read() for p in sys.argv[1:3])
if archive not in server:
    sys.exit("Урезанная PostgreSQL не попала внутрь сервера ПК")
PY
