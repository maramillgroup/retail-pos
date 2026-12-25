# module-pos — Касса

Смены, сотрудники на смене, чеки продажи и возврата, оплата, внесение и изъятие, закрытие смены (ТЗ §6.6, §9.1;
ADR-0038). Склад — через публичный API `module-stock` (`services::sales`: продажа по партиям FIFO, возврат в те же
партии); расчёт чека — `domain::pos`; события — через outbox.

## Таблицы

| Таблица | Что хранит |
| --- | --- |
| `shifts` | смены кассы: наличные на начало, должно быть, посчитано, расхождение с причиной, размен на завтра, Z-отчёт внешней кассы; на кассе одна открытая |
| `shift_staff` | кто на смене (источник табеля); одна открытая запись на сотрудника |
| `pos_counters` | номера смен и чеков магазина |
| `pos_checks` | чеки продажи и возврата; `id` создаёт компьютер (повторная отправка — тот же чек), номер — сервер; `held` — отложенный; `share_by` — общая продажа без продавца (ADR-0080) |
| `pos_check_lines` | строки: цена, скидка, её вид и акция (ADR-0065), сумма, себестоимость FIFO, возвращено; продажа без остатка — кто одобрил |
| `pos_check_payments` | наличные (получено, сдача) и карта; смешанная — две строки |
| `pos_approvals` | подтверждения ручной скидки и продажи без остатка до оплаты: чек, товар, сумма или количество, кто подтвердил (ADR-0054) |
| `cash_operations` | внесение и изъятие с причиной и PIN; `staff_id` — кому выдан аванс (ADR-0070); `corrected_amount` — расход исправлен после закрытия смены, итоги смены его не учитывают (ADR-0067) |

## Маршруты `/api/v1/pos`

| Маршрут | Право |
| --- | --- |
| `GET /state`, `POST /quote`, `POST /approvals`, `POST /checks`, `GET /checks`, `GET /checks/{id}`, `POST /checks/{id}/delete-held`, `POST /staff`, `POST /staff/{user}/end` | `pos.sell` |
| `POST /shifts/open`, `GET /shifts/current/report`, `POST /shifts/current/close` | `pos.shift.open_close` |
| `POST /returns` | `pos.return` (PIN) |
| `GET /cash-ops/payees` | `pos.cash_in_out` |
| `POST /cash-ops` | `pos.cash_in_out` (PIN) |
| `GET /promos`, `GET /promos/{id}` — продажи по акциям за вычетом возвратов | `sales.promos.manage` |

`POST /approvals` проверяет подтверждение до применения; PIN-код не хранится. Ручная скидка — PIN сотрудника с `pos.discount.manual`; продажа без остатка — PIN сотрудника с `pos.sell.no_stock`
(владелец и управляющий, ADR-0038 п. 8).

## События

`pos.check.created` (продажа и возврат), `pos.shift.closed`.
