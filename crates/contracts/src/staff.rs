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
    /// Владелец, который зарегистрировал магазин: вход по e-mail и паролю. Его роль и доступ не меняются (ADR-0115).
    pub registered: bool,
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
    /// Схема оплаты сегодня и «К выплате» — только с правом на табель всех сотрудников.
    pub scheme: Option<PayScheme>,
    #[ts(type = "number | null")]
    pub due: Option<i64>,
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
    /// Зарплата; пусто — нет права на табель всех сотрудников.
    pub pay: Option<EmployeePay>,
    /// Действия в кассе: что сотрудник делает сам, а что — с разрешением (ADR-0119).
    #[serde(default)]
    pub rights: Vec<EmployeeRight>,
}

/// Действие в кассе у сотрудника: `allow` — сам, `ask` — с разрешением другого, `deny` — нельзя.
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct EmployeeRight {
    pub code: String,
    pub mode: String,
    /// Предел при `allow`: у скидки — сотые доли процента, у возврата — тиын; пусто — без предела.
    #[ts(type = "number | null")]
    pub max: Option<i64>,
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
    /// `create` / `update` / `pin_reset` / `pin_change` / `badge` / `close` / `open`; зарплата — `scheme` /
    /// `scheme_delete` / `timesheet` / `pay_cancel` (только с правом на табель всех).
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
    /// `first_name`, `last_name`, `phone`, `role`, `position`, `whatsapp`, `hired_at`, `note`, `discount`, `personal`;
    /// зарплата — `valid_from`, `day`, `work`, `amount`.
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

/// Схема оплаты (ТЗ §6.8; ADR-0070). Суммы — тиын, проценты — сотые доли; пустое поле — такой оплаты нет.
#[derive(Debug, Clone, Default, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct PayScheme {
    /// При записи создаёт программа.
    pub id: Uuid,
    /// Действует с, ГГГГ-ММ-ДД.
    pub valid_from: String,
    #[ts(type = "number | null")]
    pub shift_rate: Option<i64>,
    #[ts(type = "number | null")]
    pub hour_rate: Option<i64>,
    #[ts(type = "number | null")]
    pub monthly_salary: Option<i64>,
    pub percent_bp: Option<i32>,
    /// `own` — с личных продаж, `store` — с продаж магазина.
    pub percent_base: String,
    #[ts(type = "number | null")]
    pub plan_amount: Option<i64>,
    #[ts(type = "number | null")]
    pub plan_bonus: Option<i64>,
    /// Процент на продажи сверх плана вместо обычного.
    pub plan_percent_bp: Option<i32>,
    /// Процент с сопутствующих товаров и категории, которые ими считаются.
    pub goods_percent_bp: Option<i32>,
    pub goods_categories: Vec<Uuid>,
}

/// Строка расчёта месяца.
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct PayLine {
    /// `shifts` / `hours` / `salary` / `sales_percent` / `plan_percent` / `plan_bonus` / `goods_percent`.
    pub kind: String,
    /// Ставка (тиын) или процент (сотые доли).
    #[ts(type = "number")]
    pub rate: i64,
    /// Смены, минуты, дни или сумма продаж.
    #[ts(type = "number")]
    pub base: i64,
    #[ts(type = "number")]
    pub amount: i64,
}

/// Премия, удержание, выплата; в карточке — и начисление закрытого месяца (`accrual`).
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct PayEntry {
    pub id: Uuid,
    pub date: String,
    /// За какой месяц, ГГГГ-ММ.
    pub month: String,
    /// `bonus` / `deduction` / `advance` / `payout` / `accrual`.
    pub kind: String,
    /// Со знаком: выплачено и удержано — минус.
    #[ts(type = "number")]
    pub amount: i64,
    /// `cash` / `own` / `bank`; у премий и удержаний пусто.
    pub method: Option<String>,
    pub comment: Option<String>,
    pub author: Option<String>,
    /// Выдано изъятием в кассе — отменить здесь нельзя.
    pub till: bool,
}

/// Зарплата в карточке сотрудника: текущий месяц, схемы (новые сверху) и записи.
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct EmployeePay {
    #[ts(type = "number")]
    pub accrued: i64,
    #[ts(type = "number")]
    pub paid: i64,
    #[ts(type = "number")]
    pub due: i64,
    pub schemes: Vec<PayScheme>,
    pub entries: Vec<PayEntry>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct TimesheetQuery {
    /// ГГГГ-ММ; пусто — текущий месяц магазина.
    pub month: Option<String>,
}

/// Табель месяца и начисления (макет Timesheet).
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct Timesheet {
    pub month: String,
    /// Сегодня по часам магазина.
    pub today: String,
    pub rows: Vec<TimesheetRow>,
    pub closed_at: Option<String>,
    /// Месяц, который сейчас можно закрыть, и последний закрытый — его можно открыть снова.
    pub can_close: Option<String>,
    /// Сколько дней месяца `can_close` ещё не проверено: отметка дольше 16 часов.
    pub can_close_check: i32,
    pub can_reopen: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct TimesheetRow {
    pub user_id: Uuid,
    pub name: String,
    pub role_id: Uuid,
    pub role_name: String,
    pub position: Option<String>,
    /// Только дни, где есть отметка или исправление.
    pub days: Vec<TimesheetDay>,
    pub shifts: i32,
    pub minutes: i32,
    /// Действующая в конце месяца (в текущем — сегодня).
    pub scheme: Option<PayScheme>,
    pub lines: Vec<PayLine>,
    pub entries: Vec<PayEntry>,
    /// Долг за прошлые месяцы; минус — переплата.
    #[ts(type = "number")]
    pub carry: i64,
    #[ts(type = "number")]
    pub accrued: i64,
    #[ts(type = "number")]
    pub paid: i64,
    #[ts(type = "number")]
    pub due: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct TimesheetDay {
    pub date: String,
    /// `work` / `sick` / `off`.
    pub kind: String,
    pub minutes: i32,
    /// Ещё на смене.
    pub open: bool,
    pub corrected: bool,
    /// По отметкам дольше 16 часов — вероятно, смену забыли закрыть: часы нужно проверить до начисления.
    pub check: bool,
}

/// Клетка табеля: отметки кассы и исправление.
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct TimesheetDayView {
    pub marks: Vec<TimesheetMark>,
    pub fix: Option<TimesheetFix>,
    pub fixed_by: Option<String>,
    pub fixed_at: Option<String>,
    /// Почему день нельзя исправить; пусто — можно.
    pub locked: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct TimesheetMark {
    /// ЧЧ:ММ по часам магазина.
    pub from: String,
    /// Окончил в другой день — с датой: ДД.ММ.ГГГГ ЧЧ:ММ.
    pub to: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct TimesheetFix {
    /// `work` / `sick` / `off`; `marks` — вернуть отметки кассы.
    pub kind: String,
    /// ЧЧ:ММ — у `work`.
    pub from: Option<String>,
    pub to: Option<String>,
    pub reason: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct TimesheetFixInput {
    pub fix: TimesheetFix,
    pub confirmation: Option<Confirmation>,
}

/// Выплата, премия или удержание.
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct PayInput {
    /// Создаёт программа: повторная отправка — та же запись.
    pub id: Uuid,
    pub user_id: Uuid,
    pub month: String,
    /// `pay` / `bonus` / `deduction`.
    pub kind: String,
    /// Без знака, больше нуля.
    #[ts(type = "number")]
    pub amount: i64,
    /// У выплаты: `cash` / `own` / `bank`.
    pub method: Option<String>,
    /// У премии и удержания — обязательная причина.
    pub comment: Option<String>,
    pub confirmation: Option<Confirmation>,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct PayrollReopen {
    pub reason: String,
    pub confirmation: Option<Confirmation>,
}
