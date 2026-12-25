# module-staff — персонал

ТЗ §6.8, §9.7, решения владельца 23.12.2026, ADR-0050. Список и карточка сотрудников, временные PIN-коды, бейджи,
закрытие доступа. Учётная запись, PIN-код и бейдж — таблицы `auth`; здесь — кадровые данные `staff_profiles` и правила.

| Маршрут `/api/v1/staff` | Право | Подтверждение |
| --- | --- | --- |
| `GET /employees`, `GET /employees/{id}` | `staff.view` | — |
| `POST /employees`, `POST /employees/{id}` | `staff.edit` | — |
| `POST /employees/{id}/pin`, `POST /badges` | `staff.badges` | по отметке «PIN» у роли |
| `POST /employees/{id}/close`, `/open` | `staff.access.close` и роль «Владелец» | по отметке «PIN» у роли |

- Временный PIN-код создаёт программа, ответ отдаёт его один раз; в базе — только хеш.
- Каждая печать бейджа выпускает новый код, прежний сразу перестаёт работать; коды — только после подтверждения.
- PIN-код и бейдж владельца меняет только он сам; карточку владельца и роль «Владелец» — только владелец.
- Дата рождения и ИИН — с правом `staff.personal.view`; без него сервер их не отдаёт и при сохранении не меняет.
- Ручная скидка — `discount_max_bp` в карточке (ADR-0055); начальное значение по роли; свою меняет только владелец.
- История карточки — `audit_log`, `entity = users`, подробности — `diff.event`. Личные данные — без значений.

## Табель и зарплата (ADR-0070)

Таблицы: `pay_schemes`, `timesheet_days` (исправленные дни), `payroll_entries` (премии, удержания, выплаты, начисления
закрытых месяцев), `payroll_closings`. Читает `shift_staff`, `pos_checks`, `cash_operations` модуля `pos`; формулы — `domain::payroll`.

| Маршрут `/api/v1/staff` | Право | Подтверждение |
| --- | --- | --- |
| `GET /timesheet`, `GET /timesheet/{user}/{day}` | `staff.timesheet.view`; «только свои» — своя строка | — |
| `POST /timesheet/{user}/{day}` | `staff.payroll.pay` | по отметке «PIN» у роли |
| `POST /employees/{id}/schemes`, `…/{scheme}/delete` | `staff.edit`; свою — только владелец | — |
| `POST /payroll/entries` (выплата, премия, удержание) | `staff.payroll.pay` | из кассы — всегда, остальное — по отметке |
| `POST /payroll/entries/{id}/cancel` | `staff.payroll.pay` | по отметке «PIN» у роли |
| `POST /payroll/months/{month}/close`, `/reopen` | `staff.payroll.pay` | по отметке «PIN» у роли |

- Продажи сотрудника — из представления `pos_check_sellers`: личный чек целиком, общий — его долей (ADR-0080).
- Начисления открытого месяца не хранятся, а считаются; при закрытии записываются в `payroll_entries`.
- Выплата создаёт расход через `module_money::services::payroll`; номер расхода — номер записи.
- История: `audit_log`, `entity = users`, `diff.event` = `scheme`, `scheme_delete`, `timesheet`, `advance`, `payout`, `bonus`,
  `deduction`, `pay_cancel`; закрытие месяца — `entity = payroll_closings`.
