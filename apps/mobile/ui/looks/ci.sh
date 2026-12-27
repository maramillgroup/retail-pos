#!/usr/bin/env bash
# Проверка вида в CI: свежая база с демо-магазином и осмотр всех экранов одним браузером.
# Браузеры — по очереди и каждый на своей базе: сотрудник не бывает на смене в двух кассах сразу.
#   looks/ci.sh android|iphone
set -euo pipefail
cd "$(dirname "$0")/../../../.."
export PGPASSWORD=postgres SEED_FILE="${RUNNER_TEMP:-/tmp}/seed-looks.txt"
pkill -x retail-server || true
psql -q -h 127.0.0.1 -U postgres -v ON_ERROR_STOP=1 -c "DROP DATABASE IF EXISTS retail_e2e WITH (FORCE)" -c "CREATE DATABASE retail_e2e OWNER retail_owner"
./target/debug/retail-server migrate
./target/debug/retail-server seed-demo owner@e2e.test --goods > "$SEED_FILE"
nohup ./target/debug/retail-server serve > "${RUNNER_TEMP:-/tmp}/server-looks-$1.log" 2>&1 &
for _ in $(seq 1 30); do curl -fsS -o /dev/null http://127.0.0.1:8080/api/v1/core/health 2>/dev/null && break; sleep 1; done
pnpm --filter @retail/mobile-ui exec playwright test -c looks.config.ts --project="$1"
