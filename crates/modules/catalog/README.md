# Модуль `catalog`

Товары, размеры, штрихкоды, категории, места хранения, поставщики, причины, статьи расходов (ТЗ 3.7, 6.3, 9.4; ADR-0007). ТЗ модуля — [docs/tz/catalog.md](../../../docs/tz/catalog.md).

| | |
| --- | --- |
| Таблицы | units (общий справочник), expense_categories, size_scales, size_values, categories, product_types, suppliers, location_zones, locations, products, product_photos, skus, barcodes, reasons (миграции `12xxxx`) |
| Права | объявляет `stock.products.view`, `stock.products.view_cost`, `stock.products.edit`, `stock.suppliers.manage`, `stock.places.manage` |
| Публичный интерфейс | `setup_defaults` — справочники нового магазина; `create_product` — товар с размерами и штрихкодами (вызывает приход); `lookup_barcode` — вариант по штрихкоду |

| Маршрут `/api/v1/catalog` | Доступ | Что делает |
| --- | --- | --- |
| `GET /references` | `stock.products.view` | единицы, категории с типами, шкалы с размерами, причины, статьи расходов |
| `GET /products/{id}` | `stock.products.view` | карточка товара с размерами и штрихкодами |
| `GET /barcodes/{code}` | `stock.products.view` | вариант по штрихкоду (сканер) |
| `GET /suppliers` | `stock.products.view` | поставщики — нужны и тому, кто заводит черновик прихода |
| `POST /suppliers`, `POST /suppliers/{id}` | `stock.suppliers.manage` | создать, изменить поставщика |
| `GET /locations` | `stock.products.view` | зоны и места магазина |
| `POST /locations/zones`, `POST /locations/racks`, `POST /locations/{id}/disable` | `stock.places.manage` | новая зона, «+ Стеллаж» (места по полкам), «Не использовать» |

Правила:
- **Справочники по умолчанию** создаёт SQL-функция `catalog_setup_defaults`. Она идемпотентна и вызывается при создании магазина. Миграция вызвала её для уже существующих магазинов. Что входит:
  - 6 категорий;
  - 5 шкал: обувь 16–50 с полуразмерами «16,5», одежда буквенная и RU, носки, головные уборы;
  - 25 причин по ТЗ 7.6;
  - 9 статей расходов, «Списания» — системная (решение Б8).
- **Черновой товар** (`products.draft_doc_id`, миграция `120002`): заведён в черновике прихода. В поиске по штрихкоду и продаже не участвует, в карточке — `is_draft`. Действующим становится при проведении (`activate_draft_products`); удалён черновик — удаляется (`delete_draft_products`).
- **Внутренний штрихкод** — EAN-13: «2» + 11 цифр счётчика магазина + контрольная (`domain::barcode`). Счётчик блокируется до конца транзакции. Заводской штрихкод сохраняется как есть.
- **Размеры** — только из шкалы категории. У категории без шкалы — один вариант без размера.
- **Единица товара** — от типа, иначе от категории.
- **Новый тип** создаётся сам при вводе нового названия.
- **Аудит** — создание товара, поставщика, зон и мест пишется в журнал.
- **Отступления от таблиц §6.3:**
  - у `expense_categories` есть `is_system` и `archived_at` — системную статью нельзя удалить;
  - у `suppliers` есть `tax_id_type`, `country_data` (Б10) и `archived_at`;
  - у `categories` и `product_types` есть `archived_at`.
