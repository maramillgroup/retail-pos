# module-analytics — «Главная» и «Аналитика»

ТЗ §5.3, §7.4, §9.2, §9.6, ADR-0071. Только чтение: своих таблиц, событий и миграций нет. Каждый показатель считается по
тем же документам, что и раздел, из которого он взят.

| Маршрут | Право | Что скрыто без права |
| --- | --- | --- |
| `GET /api/v1/home?period=day\|week\|month` | `home.view` | прибыль — `home.profit`; наличные — `money.cash.view`; чужие продажи и чеки — `sales.receipts.view` («свои») |
| `GET /api/v1/analytics/overview`, `/goods`, `/stock`, `/sizes`, `/sellers` | `analytics.view` | прибыль, маржа, себестоимость — `analytics.view_cost` |

- Блоки «Главной» — `roles.home_blocks` сотрудника (`module_auth::home_blocks`).
- Прибыль — `module_money::services::gross` (та же формула и те же запросы, что в «Прибыли»), наличные —
  `module_pos::services::expenses::cash_now`, остаток и залежавшийся товар — `module_stock::services::products::list`.
- Периоды и сравнение — `period.rs`; ABC, раскладка закупа, советы и часы пик — `domain::analytics`.
- План продаж не показывается: в магазине его пока нет, появится вместе с табелем и зарплатой (ADR-0070).
