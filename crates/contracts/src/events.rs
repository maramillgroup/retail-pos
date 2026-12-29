//! Имена событий шины (ТЗ §3.6: `модуль.сущность.событие`) — общие для отправителя и подписчиков.

/// Документ склада проведён: `{ doc_id, doc_type, number, store_id, lines: [{ sku_id, qty }] }`.
pub const STOCK_DOCUMENT_POSTED: &str = "stock.document.posted";
/// Проведение документа склада отменено — те же поля.
pub const STOCK_DOCUMENT_UNPOSTED: &str = "stock.document.unposted";
/// Смена кассы открыта: `{ shift_id }`.
pub const SHIFT_OPENED: &str = "pos.shift.opened";
/// Внесение или изъятие наличных: `{ op_id }`.
pub const CASH_MOVED: &str = "pos.cash.moved";
/// Заказ отменён: `{ order_id, user_id }`.
pub const ORDER_CANCELLED: &str = "sales.order.cancelled";
/// Цена изменена в карточке товара: `{ product_id, old, new, user_id }`. Цены из документов — в [`STOCK_DOCUMENT_POSTED`].
pub const PRICE_CHANGED: &str = "catalog.price.changed";
/// Расход записан: `{ expense_id }`.
pub const EXPENSE_CREATED: &str = "money.expense.created";
/// Зарплата выплачена: `{ entry_id }`.
pub const SALARY_PAID: &str = "staff.salary.paid";
/// Изменены права роли (`{ role_id, user_id }`) или роль сотрудника (`{ employee_id, user_id }`).
pub const RIGHTS_CHANGED: &str = "auth.rights.changed";
/// Сотрудник просит разрешение: `{ ask_id, to: [user_id] }` — `to` те, кому это разрешено.
pub const PERMISSION_ASKED: &str = "auth.permission.asked";
/// На запрос разрешения ответили или его отменили: `{ ask_id }`.
pub const PERMISSION_ANSWERED: &str = "auth.permission.answered";
/// Компьютер зарегистрирован в магазине: `{ device_id }`.
pub const DEVICE_REGISTERED: &str = "core.device.registered";
