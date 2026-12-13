# retail-pos — учёт для магазинов одежды и обуви

Облачная касса, склад по размерам и местам, управленческий учёт (SaaS). Пилот — магазин обуви в Казахстане.

- ТЗ: [`docs/tz`](docs/tz/README.md), решения: [`docs/adr`](docs/adr/README.md), правила для исполнителя: [`CLAUDE.md`](CLAUDE.md).
- Стек: Rust (сервер, логика, офлайн-касса), PostgreSQL 16, приложение для ПК — Tauri 2 + TypeScript/React.

Установка приложения ПК и первый запуск на Mac и Windows — [`apps/desktop/README.md`](apps/desktop/README.md).

**Лицензия:** все права защищены ([`LICENSE`](LICENSE)). Код открыт только для просмотра; использовать и распространять его без письменного разрешения владельца нельзя.

## Состав (веха В0)

| Папка | Что внутри |
| --- | --- |
| `crates/domain` | чистая логика учёта (пока `Money`) |
| `crates/contracts` | коды прав 5.2, меню, типы API |
| `crates/platform` | БД с изоляцией магазинов, маршруты с правами, сессии, миграции |
| `crates/modules/core`, `auth` | платформа магазина; вход по PIN и бейджу |
| `crates/modules/{billing,fx,storefront,nkt,marking,multistore,mailing}` | модули этапа 2 — заглушки (ADR-0007) |
| `apps/server` | сервер для Linux |
| `infra/db` | роли PostgreSQL |

## Сборка и проверка

```bash
# один раз: роли и база (ADR-0009)
sudo -u postgres psql -v ON_ERROR_STOP=1 -v owner_password=… -v app_password=… -f infra/db/roles.sql
sudo -u postgres psql -c "ALTER ROLE retail_owner CREATEDB"
sudo -u postgres createdb -O retail_owner retail

cargo fmt --all -- --check
SQLX_OFFLINE=true cargo clippy --workspace --all-targets -- -D warnings
TEST_OWNER_DATABASE_URL=postgres://retail_owner:…@127.0.0.1/postgres \
TEST_APP_DATABASE_URL=postgres://retail_app:…@127.0.0.1/postgres \
SQLX_OFFLINE=true cargo test --workspace

# запуск (переменные — .env.example)
retail-server migrate && retail-server seed-demo owner@example.test && retail-server serve
```

После изменения SQL-запросов: `cargo sqlx prepare --workspace` (нужна база с миграциями в `DATABASE_URL`), каталог `.sqlx` коммитится.
