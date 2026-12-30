# Модуль `core`

Тенанты, магазины, устройства, настройки, файлы, аудит, реестр модулей, outbox (ТЗ 3.7). ТЗ модуля — [docs/tz/core.md](../../../docs/tz/core.md).

| | |
| --- | --- |
| Таблицы | tenants, stores, devices, settings, user_prefs, files, audit_log, tenant_modules, outbox, device_links, desktop_release (миграции `10xxxx`) |
| Маршруты | `GET /api/v1/core/health` — `Public`; `GET /api/v1/core/desktop-release` — `Public`: новая версия программы, `204` — предлагать нечего (ADR-0105); `GET /api/v1/core/changes/{version}` — `Public`: страница изменений (ADR-0140) |
| Публичный интерфейс | `devices::{register, verify, store_of}`, `audit::record`, `tenants::{create, store_name, main_store}` |
| Функции базы | `app_lower`, `app_fold`, `app_code`, `app_match` — сравнение и поиск без учёта регистра при любой локали базы; `lower()` и `ILIKE` для названий не использовать |
| Логотип | `stores.logo_file_id`, `logo_source_id`, `logo_crop`; `GET/POST /api/v1/core/company/logo` — право «Компания» (ADR-0089) |
| Запуск программы | `stores.start_animation`, `name_font`; `GET/POST /api/v1/core/company/look` — право «Компания»; допустимые значения — `contracts::api::START_ANIMATIONS`, `NAME_FONTS` |
| Права | объявляет `settings.company`, `settings.modules` (экраны — веха В8) |
| События | нет (появятся вместе с модулями, которые их публикуют) |
