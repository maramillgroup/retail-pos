# Модель данных: общие правила и владельцы таблиц

> Производный файл: собран дословно из эталона [`TZ_etap1.md`](TZ_etap1.md).
> Версия: документ Claude Docs https://claude.ai/artifact/NhQLwxfiUmEDuBRe7utS2A, ревизия 896, выгружено 29.12.2026.
> При любом расхождении действует эталон. ТЗ правится в документе Claude Docs, затем выгружается сюда и файл пересобирается.

## 6.1. СУБД и общие правила хранения

| Параметр | Решение |
| --- | --- |
| Сервер | PostgreSQL 16+, кодировка UTF-8, collation `ru-KZ-x-icu` |
| ПК (офлайн) | PostgreSQL внутри программы: полная копия данных магазина и очередь неотправленных операций (outbox); схема та же, что на сервере (3.3) |
| Первичный ключ | `id uuid` (UUID v7 — упорядочен по времени, генерируется на клиенте или сервере) |
| Тенант | `tenant_id uuid NOT NULL` во всех таблицах данных магазина; row-level security по `tenant_id` |
| Магазин | `store_id uuid NOT NULL` в документах, остатках, сменах, чеках (этап 1 — один магазин на тенанта) |
| Деньги | `bigint` в минимальных единицах валюты магазина (тенге: 1 ₸ = 100 тиын; евро: 1 € = 100 центов); в таблицах ниже «тиын» = минимальная единица валюты; в интерфейсе — по локали: «24 000 ₸», «24.000 €» |
| Количество | `integer` в единицах товара (шт, пара, комплект); дробных количеств нет |
| Проценты | `numeric(5,2)`, диапазон 0–100, единица % |
| Дата и время | `timestamptz` (хранение в UTC); отображение в часовом поясе магазина; формат «30.11.2026 17:52» |
| Дата без времени | `date`; формат «30.11.2026» |
| Перечисления | `text` + `CHECK (... IN (...))`; значения — латиницей в коде, подписи — в i18n |
| Свободные атрибуты | `jsonb` только для характеристик товара и настроек; всё, по чему считаются отчёты, — отдельные колонки |
| Служебные колонки (во всех таблицах, далее не повторяются) | `created_at timestamptz`, `created_by uuid → users`, `updated_at timestamptz`, `updated_by uuid → users`, `version integer` (оптимистическая блокировка) |
| Удаление | справочники — архивирование (`archived_at timestamptz`); документы — только черновики удаляются физически; проведённые не удаляются; регистры — append-only |
| Номера документов | `integer`, свой счёт по типу документа у каждого компьютера магазина («№ 2‑48»: второй компьютер, 48-й документ; решение 24.12.2026, раздел 3.3); номер присваивается при создании черновика |
| Связи | внешние ключи с `ON DELETE RESTRICT`; каскад только для строк документа при удалении черновика |
| Валюта | tenants.currency (ISO 4217) — базовая валюта учёта; в documents, pos\_checks, expenses — currency char(3) и fx\_rate numeric(18,8) (курс к базовой на дату); этап 1 — всегда KZT и 1; отчёты — в базовой валюте |
| Страновые поля | идентификаторы — tax\_id + tax\_id\_type; реквизиты, специфичные для страны, — в country\_data jsonb (колонка в tenants и suppliers) по схеме пакета страны; таблицы государственных систем (НКТ, ИС МПТ) принадлежат модулям nkt и marking; обмен с госсистемами — адаптер в пакете страны |

Обозначения в таблицах ниже: PK — первичный ключ, FK — внешний ключ, UQ — уникальность, NN — NOT NULL, «?» — допускается NULL.

tenant\_id есть во всех таблицах данных магазина, даже если в описании таблицы ниже он не указан (правило 6.1); служебные колонки не повторяются.

## Владельцы таблиц

Собрано автоматически из столбца «Таблицы» реестра модулей [§3.7 «Реестр модулей»](TZ_etap1.md#37-реестр-модулей) и описаний таблиц раздела 6. Описание каждой таблицы — в файле её модуля.

| Таблица | Модуль-владелец (реестр 3.7) | Описание в разделе |
| --- | --- | --- |
| `ai_dialogs` | assistant | §6.9 |
| `ai_drafts` | assistant | §6.9 |
| `ai_messages` | assistant | §6.9 |
| `ai_usage` | assistant | §6.9 |
| `audit_log` | core | §6.2 |
| `backups` | backup | §6.13 |
| `badges` | auth | §6.2 |
| `barcodes` | catalog | §6.3 |
| `batches` | stock | §6.5 |
| `campaign_recipients` | mailing | §6.11 |
| `campaigns` | mailing | §6.11 |
| `carts` | storefront | §6.11 |
| `cash_moves` | pos | §6.5 |
| `cash_operations` | pos | §6.6 |
| `categories` | catalog | §6.3 |
| `currencies` | fx | §6.11 |
| `customer_consents` | sales | §6.6 |
| `customers` | sales | §6.6 |
| `devices` | core | §6.2 |
| `document_lines` | stock | §6.4 |
| `documents` | stock | §6.4 |
| `expense_categories` | catalog | §6.3 |
| `expenses` | money | §6.7 |
| `files` | core | §6.2 |
| `fiscal_jobs` | fiscal | §6.6 |
| `fx_rates` | fx | §6.11 |
| `inventory_counts` | stock | §6.4 |
| `inventory_results` | stock | §6.4 |
| `inventory_scans` | stock | §6.4 |
| `invoices` | billing | §6.11 |
| `kb_articles` | assistant | §6.9 |
| `label_templates` | print | §6.10 |
| `location_zones` | catalog | §6.3 |
| `locations` | catalog | §6.3 |
| `marking_codes` | marking | §6.11 |
| `month_closings` | money | §6.7 |
| `notifications` | notify | §6.13 |
| `ntin_cache` | nkt | §6.11 |
| `order_lines` | sales | §6.6 |
| `orders` | sales | §6.6 |
| `outbox` | core | §6.13 |
| `pay_schemes` | staff | §6.8 |
| `payroll_entries` | staff | §6.8 |
| `pos_check_lines` | pos | §6.6 |
| `pos_check_payments` | pos | §6.6 |
| `pos_checks` | pos | §6.6 |
| `price_history` | stock | §6.5 |
| `print_defaults` | print | §6.10 |
| `printers` | print | §6.10 |
| `product_photos` | catalog | §6.3 |
| `product_types` | catalog | §6.3 |
| `products` | catalog | §6.3 |
| `promotion_items` | sales | §6.6 |
| `promotions` | sales | §6.6 |
| `push_tokens` | notify | §6.11 |
| `reasons` | catalog | §6.3 |
| `role_permissions` | auth | §6.2 |
| `roles` | auth | §6.2 |
| `settings` | core | §6.2 |
| `shift_staff` | pos | §6.6 |
| `shifts` | pos | §6.6 |
| `size_scales` | catalog | §6.3 |
| `size_values` | catalog | §6.3 |
| `skus` | catalog | §6.3 |
| `staff_profiles` | staff | §6.8 |
| `stock_balances` | stock | §6.5 |
| `stock_moves` | stock | §6.5 |
| `storefront_settings` | storefront | §6.11 |
| `stores` | core | §6.2 |
| `subscriptions` | billing | §6.11 |
| `suppliers` | catalog | §6.3 |
| `sync_batches` | sync | §6.13 |
| `tenant_modules` | core | §6.13 |
| `tenant_plans` | billing | §6.11 |
| `tenants` | core | §6.2 |
| `ticket_messages` | assistant | §6.9 |
| `tickets` | assistant | §6.9 |
| `transfer_lines` | multistore | §6.11 |
| `transfers` | multistore | §6.11 |
| `units` | catalog | §6.3 |
| `user_prefs` | core | §6.2 |
| `users` | auth | §6.2 |

## 6.12. Индексы и целостность

| Таблица | Индекс / ограничение | Назначение |
| --- | --- | --- |
| barcodes | UQ (tenant\_id, code) | поиск по скану за O(log n) |
| products | GIN trigram (name, article) | поиск по подстроке |
| customers | UQ (tenant\_id, phone) | поиск по телефону в кассе |
| stock\_moves | (store\_id, sku\_id, at) | остатки и оборот |
| pos\_checks | (store\_id, at), (shift\_id), (customer\_id) | списки, смены, покупки клиента |
| documents | UQ (store\_id, doc\_type, number); (store\_id, doc\_type, doc\_date) | нумерация, списки |
| batches | (sku\_id, received\_at) WHERE qty\_left > 0 | FIFO |
| audit\_log | (tenant\_id, entity, entity\_id, at) | история записи |
| Все | CHECK на перечисления и знаки сумм; FK `ON DELETE RESTRICT` | целостность |
| Проведение | `SELECT … FOR UPDATE` на `stock_balances` строк документа | защита от гонок при одновременных продажах |
