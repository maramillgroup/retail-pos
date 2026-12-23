//! API персонала (ТЗ §9.7; ADR-0050): список и карточка сотрудников, временный PIN-код, бейджи, доступ.

use serde::{Deserialize, Serialize};
use ts_rs::TS;
use uuid::Uuid;

use crate::api::Confirmation;

/// Строка списка «Сотрудники» и «Основное» карточки. Даты — ГГГГ-ММ-ДД, время — RFC 3339.
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct Employee {
    pub user_id: Uuid,
    pub first_name: String,
    pub last_name: Option<String>,
    pub position: Option<String>,
    pub role_id: Uuid,
    pub role_name: String,
    /// `owner` / `manager` / `seller` / `custom`.
    pub role_code: String,
    pub phone: Option<String>,
    pub whatsapp: Option<String>,
    pub hired_at: Option<String>,
    pub note: Option<String>,
    /// Только с правом `staff.personal.view`; без него сервер отдаёт пустое поле.
    pub birth_date: Option<String>,
    /// Наибольшая ручная скидка в кассе, сотые доли процента; пусто — скидка выключена (ADR-0055).
    pub discount_max_bp: Option<i32>,
    pub on_shift: bool,
    pub login_at: Option<String>,
    /// Название компьютера последнего входа.
    pub login_device: Option<String>,
    /// Когда выпущен действующий бейдж; пусто — бейджа нет.
    pub badge_at: Option<String>,
    pub pin_temporary: bool,
    pub closed_at: Option<String>,
    /// Причина закрытия доступа: `fired`, `leave`, `violation` или свои слова.
    pub closed_reason: Option<String>,
}

/// Роль для выбора в карточке и в фильтре.
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct StaffRole {
    pub id: Uuid,
    pub code: String,
    pub name: String,
    /// Ручная скидка нового сотрудника с этой ролью; пусто — выключена.
    pub discount_max_bp: Option<i32>,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct EmployeeList {
    pub rows: Vec<Employee>,
    pub roles: Vec<StaffRole>,
}

/// Карточка сотрудника: показатели текущего месяца, смены и история.
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct EmployeeView {
    pub employee: Employee,
    /// Только с правом `staff.personal.view`.
    pub personal_tax_id: Option<String>,
    /// Текущий месяц магазина, ГГГГ-ММ.
    pub month: String,
    pub month_shifts: i32,
    pub month_minutes: i32,
    /// Продажи сотрудника за месяц за вычетом возвратов, тиын.
    #[ts(type = "number")]
    pub month_sales: i64,
    pub month_checks: i32,
    pub shifts: Vec<EmployeeShift>,
    pub history: Vec<EmployeeEvent>,
}

/// Смена сотрудника; `ended_at` пусто — работает сейчас.
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct EmployeeShift {
    pub shift_id: Uuid,
    pub started_at: String,
    pub ended_at: Option<String>,
    pub minutes: i32,
    pub checks: i32,
    #[ts(type = "number")]
    pub sales: i64,
}

/// Строка «Истории» сотрудника.
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct EmployeeEvent {
    pub at: String,
    /// `create` / `update` / `pin_reset` / `pin_change` / `badge` / `close` / `open`.
    pub event: String,
    pub author: String,
    /// `pin` / `badge` / `none`.
    pub confirmed_by: String,
    /// Что изменено; личные данные — без значений.
    pub changes: Vec<EmployeeChange>,
    /// Код причины — у `close`.
    pub reason: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct EmployeeChange {
    /// `first_name`, `last_name`, `phone`, `role`, `position`, `whatsapp`, `hired_at`, `note`, `discount`, `personal`.
    pub field: String,
    pub old: Option<String>,
    pub new: Option<String>,
}

/// Новый сотрудник и «Изменить». `birth_date` и `personal_tax_id` без права `staff.personal.view` не меняются.
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct EmployeeInput {
    pub first_name: String,
    pub last_name: Option<String>,
    pub position: Option<String>,
    pub role_id: Uuid,
    pub phone: Option<String>,
    pub whatsapp: Option<String>,
    pub hired_at: Option<String>,
    pub note: Option<String>,
    /// Наибольшая ручная скидка, сотые доли процента (1–10000); пусто — выключена.
    pub discount_max_bp: Option<i32>,
    #[serde(default)]
    pub birth_date: Option<String>,
    #[serde(default)]
    pub personal_tax_id: Option<String>,
}

/// Временный PIN-код показывается один раз и нигде не хранится.
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct NewEmployee {
    pub user_id: Uuid,
    pub temporary_pin: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct TemporaryPin {
    pub temporary_pin: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct StaffConfirm {
    pub confirmation: Option<Confirmation>,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct CloseAccess {
    /// `fired`, `leave`, `violation` или свои слова («Другое»), до 500 знаков.
    pub reason: String,
    pub confirmation: Option<Confirmation>,
}

/// Печать бейджей: каждому сотруднику выпускается новый код, прежний сразу перестаёт работать.
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct BadgesRequest {
    pub user_ids: Vec<Uuid>,
    pub confirmation: Option<Confirmation>,
}

/// Бейдж для печати: магазин, имя, должность (нет — роль), штрихкод.
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct Badge {
    pub user_id: Uuid,
    pub shop: String,
    pub name: String,
    pub position: String,
    pub code: String,
}
