# Модуль `core`

Тенанты, магазины, устройства, настройки, файлы, аудит, реестр модулей, outbox (ТЗ 3.7). ТЗ модуля — [docs/tz/core.md](../../../docs/tz/core.md).

| | |
| --- | --- |
| Таблицы | tenants, stores, devices, settings, user_prefs, files, audit_log, tenant_modules, outbox, device_links (миграции `10xxxx`) |
| Маршруты | `GET /api/v1/core/health` — `Public` |
| Публичный интерфейс | `devices::{register, verify, store_of}`, `audit::record`, `tenants::{create, store_name, main_store}` |
| Функции базы | `app_lower`, `app_fold`, `app_code`, `app_match` — сравнение и поиск без учёта регистра при любой локали базы; `lower()` и `ILIKE` для названий не использовать |
| Права | объявляет `settings.company`, `settings.modules` (экраны — веха В8) |
| События | нет (появятся вместе с модулями, которые их публикуют) |
