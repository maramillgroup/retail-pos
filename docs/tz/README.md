# ТЗ по разделам и модулям

**Эталон — [`TZ_etap1.md`](TZ_etap1.md)** — Версия: документ Claude Docs https://claude.ai/artifact/NhQLwxfiUmEDuBRe7utS2A, ревизия 896, выгружено 29.12.2026. Остальные файлы папки собраны из него дословно
(целые разделы, таблицы и строки таблиц) и нужны для работы над одним модулем без чтения всего документа.

Правила:

1. При любом расхождении действует эталон `TZ_etap1.md`.
2. Живой эталон — документ Claude Docs по ссылке в строке версии: ТЗ правится там (по решению заказчика, с записью в [`docs/adr`](../adr/README.md)). После правок документ выгружается в `TZ_etap1.md` (меняется только оформление оглавления и строки версии), затем файлы этой папки пересобираются.
3. Противоречия внутри ТЗ не решаются догадкой — вопрос заказчику (ТЗ §12.2). Найденные при разборе — [99-contradictions.md](99-contradictions.md).

## Файлы

| Файл | Содержание |
| --- | --- |
| [00-common.md](00-common.md) | Общие сведения, этапы, вопросы и риски |
| [01-architecture.md](01-architecture.md) | Архитектура и технологии |
| [02-nfr.md](02-nfr.md) | Нефункциональные требования |
| [03-access.md](03-access.md) | Роли и права доступа |
| [04-data-model.md](04-data-model.md) | Модель данных: общие правила и владельцы таблиц |
| [05-accounting.md](05-accounting.md) | Учётная модель (crates/domain) |
| [06-ui.md](06-ui.md) | Интерфейс и адаптивность (ui-kit, каркас приложения) |
| [07-process.md](07-process.md) | Порядок разработки и приёмки |
| [08-stage2.md](08-stage2.md) | Этап 2: состав и требования верхнего уровня |
| [core.md](core.md) | Модуль `core` — платформа: тенанты, магазины, устройства, настройки, файлы, аудит, шина событий, реестр модулей |
| [auth.md](auth.md) | Модуль `auth` — вход по бейджу и PIN, сессии, роли и права, подтверждение действий |
| [catalog.md](catalog.md) | Модуль `catalog` — товары, размеры, штрихкоды, категории, поставщики, справочники причин |
| [stock.md](stock.md) | Модуль `stock` — места хранения, складские документы, проведение, регистры, FIFO, инвентаризация |
| [fiscal.md](fiscal.md) | Модуль `fiscal` — очередь фискализации; адаптер ККМ — из пакета страны |
| [pos.md](pos.md) | Модуль `pos` — Касса: смены, чеки, оплата, возврат, внесение и изъятие, сотрудники на смене |
| [sales.md](sales.md) | Модуль `sales` — акции, покупатели, согласия, заказы онлайн, страница регистрации |
| [money.md](money.md) | Модуль `money` — расходы, закрытие месяца, P&L |
| [staff.md](staff.md) | Модуль `staff` — карточки сотрудников, схемы оплаты, табель, начисления и выплаты |
| [analytics.md](analytics.md) | Модуль `analytics` — отчёты и Главная; только чтение |
| [search.md](search.md) | Модуль `search` — общий поиск Ctrl K |
| [print.md](print.md) | Модуль `print` — принтеры, шаблоны чеков, этикеток и форм А4, PDF, Excel |
| [assistant.md](assistant.md) | Модуль `assistant` — ИИ-чат, инструменты, база знаний, обращения |
| [sync.md](sync.md) | Модуль `sync` — приём офлайн-очередей, выдача кэша справочников |
| [backup.md](backup.md) | Модуль `backup` — резервные копии тенанта, восстановление, полная выгрузка |
| [notify.md](notify.md) | Модуль `notify` — push, e-mail, оповещения владельцу |
| [country-kz.md](country-kz.md) | Пакет страны `country-kz` — Казахстан |
| [nkt.md](nkt.md) | Модуль `nkt` — Национальный каталог товаров |
| [marking.md](marking.md) | Модуль `marking` — маркировка, ИС МПТ |
| [multistore.md](multistore.md) | Модуль `multistore` — несколько магазинов, перемещения |
| [storefront.md](storefront.md) | Модуль `storefront` — сайт и интернет-магазин |
| [mailing.md](mailing.md) | Модуль `mailing` — рассылки WhatsApp |
| [billing.md](billing.md) | Модуль `billing` — тарифы, подписка, лимиты |
| [fx.md](fx.md) | Модуль `fx` — валюты и курсы |
| [mobile.md](mobile.md) | Программа для телефона `apps/mobile` |
| [99-contradictions.md](99-contradictions.md) | Противоречия и неясности, найденные при разборе (ждут решения заказчика) |

## Где какой раздел

Общие файлы `00`–`08` содержат разделы целиком; файлы модулей — выдержки со ссылкой на раздел эталона.

| Раздел эталона | Где лежит |
| --- | --- |
| 1.1. Назначение системы | [00-common.md](00-common.md) |
| 1.2. Цели и измеримые результаты | [00-common.md](00-common.md), [pos.md](pos.md) |
| 1.3. Термины и сокращения | [00-common.md](00-common.md) |
| 1.4. Основные принципы | [00-common.md](00-common.md) |
| 1.5. Нормативная база | [00-common.md](00-common.md), [country-kz.md](country-kz.md) |
| 2.1. Этап 1 — состав | [00-common.md](00-common.md) |
| 2.2. Этап 2 — состав | [00-common.md](00-common.md), [08-stage2.md](08-stage2.md), [fx.md](fx.md) |
| 2.3. Что закладывается в этапе 1 под этап 2 | [00-common.md](00-common.md), [catalog.md](catalog.md), [core.md](core.md), [fx.md](fx.md), [marking.md](marking.md), [nkt.md](nkt.md) |
| 3.1. Компоненты системы | [01-architecture.md](01-architecture.md) |
| 3.2. Рекомендуемый технологический стек | [01-architecture.md](01-architecture.md) |
| 3.3. Синхронизация и офлайн-режим | [01-architecture.md](01-architecture.md), [fiscal.md](fiscal.md), [pos.md](pos.md), [stock.md](stock.md), [sync.md](sync.md) |
| 3.4. Внешние интеграции | [01-architecture.md](01-architecture.md), [fiscal.md](fiscal.md), [notify.md](notify.md) |
| 3.5. Оборудование | [01-architecture.md](01-architecture.md), [print.md](print.md) |
| 3.6. Модульная архитектура | [01-architecture.md](01-architecture.md), [core.md](core.md) |
| 3.7. Реестр модулей | [01-architecture.md](01-architecture.md), [04-data-model.md](04-data-model.md), [analytics.md](analytics.md), [assistant.md](assistant.md), [auth.md](auth.md), [backup.md](backup.md), [billing.md](billing.md), [catalog.md](catalog.md), [core.md](core.md), [country-kz.md](country-kz.md), [fiscal.md](fiscal.md), [fx.md](fx.md), [mailing.md](mailing.md), [marking.md](marking.md), [money.md](money.md), [multistore.md](multistore.md), [nkt.md](nkt.md), [notify.md](notify.md), [pos.md](pos.md), [print.md](print.md), [sales.md](sales.md), [search.md](search.md), [staff.md](staff.md), [stock.md](stock.md), [storefront.md](storefront.md), [sync.md](sync.md) |
| 3.8. Структура репозитория | [01-architecture.md](01-architecture.md), [stock.md](stock.md) |
| 3.9. Пакеты стран и языковые пакеты | [01-architecture.md](01-architecture.md), [country-kz.md](country-kz.md) |
| 4.1. Производительность | [02-nfr.md](02-nfr.md), [search.md](search.md) |
| 4.2. Надёжность и резервирование | [02-nfr.md](02-nfr.md), [backup.md](backup.md) |
| 4.3. Информационная безопасность | [02-nfr.md](02-nfr.md), [assistant.md](assistant.md), [auth.md](auth.md) |
| 4.4. Персональные данные | [02-nfr.md](02-nfr.md), [sales.md](sales.md) |
| 4.5. Совместимость и окружение | [02-nfr.md](02-nfr.md) |
| 4.6. Сопровождаемость | [02-nfr.md](02-nfr.md) |
| 5.1. Модель доступа | [03-access.md](03-access.md), [auth.md](auth.md) |
| 5.2. Матрица прав по умолчанию | [03-access.md](03-access.md), [analytics.md](analytics.md), [assistant.md](assistant.md), [auth.md](auth.md), [backup.md](backup.md), [catalog.md](catalog.md), [core.md](core.md), [money.md](money.md), [pos.md](pos.md), [print.md](print.md), [sales.md](sales.md), [staff.md](staff.md), [stock.md](stock.md) |
| 5.3. Блоки Главной по ролям | [03-access.md](03-access.md), [analytics.md](analytics.md) |
| 6.1. СУБД и общие правила хранения | [04-data-model.md](04-data-model.md) |
| 6.2. Платформа, пользователи, доступ | [auth.md](auth.md), [core.md](core.md) |
| 6.3. Каталог: товары, размеры, штрихкоды, места | [catalog.md](catalog.md) |
| 6.4. Складские документы | [stock.md](stock.md) |
| 6.5. Регистры (движения, партии, себестоимость) | [pos.md](pos.md), [stock.md](stock.md) |
| 6.6. Продажи: смены, чеки, акции, покупатели, заказы | [fiscal.md](fiscal.md), [pos.md](pos.md), [sales.md](sales.md) |
| 6.7. Финансы | [money.md](money.md) |
| 6.8. Персонал | [staff.md](staff.md) |
| 6.9. Помощник | [assistant.md](assistant.md) |
| 6.10. Печать | [print.md](print.md) |
| 6.11. Таблицы этапа 2 (создаются в этапе 1 пустыми) | [billing.md](billing.md), [fx.md](fx.md), [mailing.md](mailing.md), [marking.md](marking.md), [multistore.md](multistore.md), [nkt.md](nkt.md), [notify.md](notify.md), [storefront.md](storefront.md) |
| 6.12. Индексы и целостность | [04-data-model.md](04-data-model.md), [search.md](search.md) |
| 6.13. Служебные таблицы платформы | [backup.md](backup.md), [core.md](core.md), [notify.md](notify.md), [sync.md](sync.md) |
| 7.1. Жизненный цикл документа | [05-accounting.md](05-accounting.md) |
| 7.2. Действие документов на регистры | [05-accounting.md](05-accounting.md) |
| 7.3. Себестоимость (FIFO по партиям) | [05-accounting.md](05-accounting.md) |
| 7.4. Показатели и формулы | [05-accounting.md](05-accounting.md), [analytics.md](analytics.md), [money.md](money.md) |
| 7.5. Скидки | [05-accounting.md](05-accounting.md), [sales.md](sales.md) |
| 7.6. Предустановленные причины | [05-accounting.md](05-accounting.md), [catalog.md](catalog.md) |
| 7.7. Нумерация и форматы | [05-accounting.md](05-accounting.md), [catalog.md](catalog.md) |
| 8.1. Каркас окна | [06-ui.md](06-ui.md), [notify.md](notify.md) |
| 8.2. Дизайн-токены | [06-ui.md](06-ui.md) |
| 8.3. Компоненты | [06-ui.md](06-ui.md) |
| 8.4. Таблицы | [06-ui.md](06-ui.md) |
| 8.5. Адаптивность | [06-ui.md](06-ui.md), [pos.md](pos.md) |
| 8.6. Состояния экрана | [06-ui.md](06-ui.md) |
| 8.7. Терминология интерфейса | [06-ui.md](06-ui.md) |
| 8.8. Клавиатура и сканер | [06-ui.md](06-ui.md), [auth.md](auth.md), [pos.md](pos.md) |
| 9.1. Касса (модуль `pos`) | [pos.md](pos.md) |
| 9.2. Главная (модуль `analytics`) | [analytics.md](analytics.md), [notify.md](notify.md) |
| 9.3. Продажи (модуль `sales`, чеки — `pos`) | [pos.md](pos.md), [sales.md](sales.md) |
| 9.4. Склад (модули `catalog`, `stock`) | [catalog.md](catalog.md), [print.md](print.md), [stock.md](stock.md) |
| 9.5. Финансы (модуль `money`) | [money.md](money.md) |
| 9.6. Аналитика (модуль `analytics`) | [analytics.md](analytics.md) |
| 9.7. Персонал (модули `staff`, `auth`) | [auth.md](auth.md), [staff.md](staff.md) |
| 9.8. Помощник (модуль `assistant`) | [assistant.md](assistant.md) |
| 9.9. Настройки (модуль `core` + модули-владельцы ключей) | [assistant.md](assistant.md), [auth.md](auth.md), [backup.md](backup.md), [core.md](core.md), [fiscal.md](fiscal.md), [print.md](print.md), [sales.md](sales.md) |
| 9.10. Общий поиск (модуль `search`) | [search.md](search.md) |
| 9.11. Программа для телефона (`apps/mobile`) | [mobile.md](mobile.md) |
| 10.1. «Поделиться» | [print.md](print.md) |
| 10.2. Печатные формы | [country-kz.md](country-kz.md), [pos.md](pos.md), [print.md](print.md), [sales.md](sales.md), [staff.md](staff.md) |
| 10.3. Принтеры и чек | [fiscal.md](fiscal.md), [print.md](print.md) |
| 10.4. Этикетки, бейджи, метки | [print.md](print.md) |
| 10.5. Excel | [backup.md](backup.md), [print.md](print.md) |
| 11.1. Мобильное приложение (`apps/mobile`) | [08-stage2.md](08-stage2.md) |
| 11.2. Изменение пачкой | [08-stage2.md](08-stage2.md) |
| 11.3. Национальный каталог товаров (`nkt`) | [08-stage2.md](08-stage2.md), [nkt.md](nkt.md) |
| 11.4. Маркировка (`marking`) | [08-stage2.md](08-stage2.md), [marking.md](marking.md) |
| 11.5. Сайт и интернет-магазин (`storefront`, `apps/site`) | [08-stage2.md](08-stage2.md), [storefront.md](storefront.md) |
| 11.6. Несколько магазинов (`multistore`) | [08-stage2.md](08-stage2.md), [multistore.md](multistore.md) |
| 11.7. Прочие модули этапа 2 | [08-stage2.md](08-stage2.md), [billing.md](billing.md), [mailing.md](mailing.md) |
| 12.1. Вехи этапа 1 | [07-process.md](07-process.md), [analytics.md](analytics.md), [assistant.md](assistant.md), [auth.md](auth.md), [backup.md](backup.md), [catalog.md](catalog.md), [core.md](core.md), [country-kz.md](country-kz.md), [fiscal.md](fiscal.md), [money.md](money.md), [notify.md](notify.md), [pos.md](pos.md), [print.md](print.md), [sales.md](sales.md), [search.md](search.md), [staff.md](staff.md), [stock.md](stock.md), [sync.md](sync.md) |
| 12.2. Правила для исполнителя (файл `CLAUDE.md`) | [07-process.md](07-process.md) |
| 12.3. Тестирование | [07-process.md](07-process.md), [assistant.md](assistant.md), [sync.md](sync.md) |
| 12.4. Эталонный набор данных для приёмки | [07-process.md](07-process.md) |
| 12.5. Критерии готовности задачи (Definition of Done) | [07-process.md](07-process.md) |
| 12.6. Проверка перед сдачей | [07-process.md](07-process.md) |
| 12.7. Порядок разработки экрана | [07-process.md](07-process.md) |
| 13.1. Открытые вопросы | [00-common.md](00-common.md), [analytics.md](analytics.md), [assistant.md](assistant.md), [core.md](core.md), [country-kz.md](country-kz.md), [fiscal.md](fiscal.md), [print.md](print.md), [sales.md](sales.md), [staff.md](staff.md), [sync.md](sync.md) |
| 13.2. Риски | [00-common.md](00-common.md), [assistant.md](assistant.md), [country-kz.md](country-kz.md), [fiscal.md](fiscal.md), [marking.md](marking.md), [nkt.md](nkt.md), [pos.md](pos.md), [print.md](print.md), [sync.md](sync.md) |
| 14.1. Макеты экранов | [00-common.md](00-common.md), [analytics.md](analytics.md), [assistant.md](assistant.md), [auth.md](auth.md), [catalog.md](catalog.md), [core.md](core.md), [money.md](money.md), [pos.md](pos.md), [print.md](print.md), [sales.md](sales.md), [staff.md](staff.md), [stock.md](stock.md) |
| 14.2. История решений | [00-common.md](00-common.md) |
