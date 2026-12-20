#!/usr/bin/env bash
# Сервер на ПК (ADR-0044 п. 1) для установщика: retail-server со встроенной PostgreSQL 16 рядом с программой
# (Tauri externalBin `binaries/retail-server-<платформа>`). Запуск — из корня репозитория, в сборке установщиков.
set -euo pipefail
export SQLX_OFFLINE=true
# Та же основная версия PostgreSQL, что на сервере учёта.
export POSTGRESQL_VERSION="^16"
out=apps/desktop/src-tauri/binaries
mkdir -p "$out"
case "$(uname -s)" in
  Darwin)
    # Универсальная сборка Tauri собирает каждую архитектуру отдельно — ей нужны и файлы по архитектурам.
    for t in aarch64-apple-darwin x86_64-apple-darwin; do
      cargo build --release -p retail-server --features local-bundled --target "$t"
      cp "target/$t/release/retail-server" "$out/retail-server-$t"
    done
    lipo -create -output "$out/retail-server-universal-apple-darwin" \
      target/aarch64-apple-darwin/release/retail-server target/x86_64-apple-darwin/release/retail-server
    ;;
  MINGW* | MSYS* | CYGWIN*)
    cargo build --release -p retail-server --features local-bundled
    cp target/release/retail-server.exe "$out/retail-server-x86_64-pc-windows-msvc.exe"
    ;;
  *)
    echo "сервер ПК собирается только для macOS и Windows" >&2
    exit 1
    ;;
esac
ls -l "$out"
