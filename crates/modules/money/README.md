# module-money — деньги

ТЗ §6.7, §7.3, §7.4, §9.5, ADR-0067. Расходы магазина, «Прибыль и убытки» по месяцам, закрытие месяца. Касса и смены —
модуль `pos`, статьи расходов — `catalog`, доставка в себестоимости партий — `stock` (`services::delivery`).

| Маршрут `/api/v1/money` | Право | Подтверждение |
| --- | --- | --- |
| `GET /expenses`, `/expenses/{id}`, `/expenses/receipts` | `money.expenses.manage` | — |
| `POST /expenses`, `/expenses/{id}`, `/expenses/{id}/delete` | `money.expenses.manage` | PIN — когда меняются деньги в кассе; расход из закрытой смены — только владелец, всегда с PIN |
| `POST /expense-plans/skip`, `/expense-plans/{id}/stop` | `money.expenses.manage` | — |
| `POST /expense-categories`, `/expense-categories/{id}` | `money.expenses.manage` | — |
| `GET /profit` | `money.profit.view` | — |
| `POST /months/{ГГГГ-ММ}/close`, `/reopen` | `money.month.close` | PIN |

- Таблицы: `expenses`, `expense_plans` и `expense_plan_months` («Повторять каждый месяц»), `month_closings`. Все уходят в
  обмен (`sync_track`).
- Списания и изъятия из кассы под статью расхода не копируются: список и прибыль читают `documents` и `cash_operations`.
  Списания в списке расходов — только с правом `stock.products.view_cost`.
- Доставка, привязанная к приёмке, — в `batches.unit_extra` через `batch_deliveries` (модуль `stock`); доля на проданные
  пары — `delivery_to_cogs`, неделимый остаток — `delivery_residual`.
- Прибыль считает `domain::pnl`. Закрытый месяц показывается из `month_closings.pnl_snapshot`; документы и расходы этого
  месяца не меняются.
- Валовая прибыль за любые дни — `services::gross`: ею пользуются «Главная» и «Аналитика» (ADR-0071) и «Прибыль»
  за свои даты: расходов и чистой прибыли в ней нет (ADR-0133).
- Выплату зарплаты записывает модуль `staff` через `services::payroll`: расход с `source = 'payroll'`, отменяется там же (ADR-0070).
- Событий outbox нет. История расхода — `audit_log`, `entity = expenses`.
