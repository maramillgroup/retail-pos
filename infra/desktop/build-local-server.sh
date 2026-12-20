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
ls -l target/"$target"/release/build/postgresql_embedded-*/out/postgresql.tar.gz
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
echo "После сборки: $(ls -l target/"$target"/release/build/postgresql_embedded-*/out/postgresql.tar.gz)"
ls -l target/"$target"/release/deps/libpostgresql_embedded-* || true
cp "target/$target/release/retail-server$exe" "$out/retail-server-$target$exe"
ls -l "$out"
# Архив внутри сервера — урезанный: файл сервера меньше исходного архива PostgreSQL.
size=$(wc -c < "$out/retail-server-$target$exe")
if [ "$size" -gt 80000000 ]; then echo "Сервер на ПК $size байт — урезанная PostgreSQL не попала внутрь" >&2; exit 1; fi
