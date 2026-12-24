# module-sales — продажи

ТЗ §3.7, §4.4, §6.6, §9.3. Покупатели, согласия и страница регистрации (ADR-0066); акции (ADR-0065); заказы онлайн (ADR-0072).

- Таблицы: `customers`, `customer_consents`, `promotions`, `promotion_items`, `orders`, `order_lines`,
  `order_counters`; представление `stock_reserves` — резерв по невыданным заказам. Номера миграций: покупатели — 150001–150009, акции — 150010–150019,
  заказы — с 150020.
- Чеки — таблицы `pos`: модуль их только читает и от `pos` не зависит.
- Акции: `GET/POST /promos`, `POST /promos/preview`, `GET/POST /promos/{id}`, `POST /promos/{id}/finish` — право
  `sales.promos.manage`; `POST /promo-prices` — цены по действующим акциям для этикеток и карточки товара.
- `PromoDiscounts` реализует `contracts::discounts::CartDiscounts` — скидки чека для кассы; правила — `domain::promo`.
- Заказы: `GET/POST /orders`, `POST /orders/quote`, `GET/POST /orders/{id}`, `POST /orders/{id}/status`, `/paid`, `/pick`,
  `/cancel` — право `sales.orders.manage`. Выдача — чеком `pos` с `order_id`; статус «Выдан» ставит обработчик события чека.
