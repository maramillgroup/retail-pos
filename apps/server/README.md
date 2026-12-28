# `apps/server` — сервер учёта для Linux

Подключает модули, миграции и проверку доступа. Команды:

| Команда | Что делает | Переменные |
| --- | --- | --- |
| `retail-server migrate` | применяет миграции всех модулей | `MIGRATE_DATABASE_URL` (роль `retail_owner`) |
| `retail-server migrate-undo` | откатывает все миграции (только сервер разработки) | то же |
| `retail-server create-store <файл.json>` | создаёт пустой магазин с одним владельцем, порядок — `docs/runbook.md` | как у `serve` |
| `retail-server seed-demo <e-mail>` | создаёт демо-магазин: 3 роли, 3 сотрудника, временные PIN и бейджи (только тестовые данные, ADR-0002) | `DATABASE_URL`, `RETAIL_SESSION_SECRET` |
| `retail-server serve` | запускает API на `RETAIL_BIND` | `DATABASE_URL` (роль `retail_app`), `RETAIL_SESSION_SECRET`; `RETAIL_PHONE_DIR` — папка программы для телефона, отдаётся под `/phone/` (ADR-0095), со значком магазина — `/phone/?s=<код>` (ADR-0111) |

Пример переменных — [`.env.example`](../../.env.example). Интеграционные тесты (`tests/`) создают отдельную базу на каждый тест; нужны `TEST_OWNER_DATABASE_URL` и `TEST_APP_DATABASE_URL`.
