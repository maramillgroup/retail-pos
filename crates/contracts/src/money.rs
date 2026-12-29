//! API раздела «Деньги» (ТЗ §9.5; ADR-0067): расходы, повторяющиеся расходы, «Прибыль и убытки», закрытие месяца.
//! Даты — ГГГГ-ММ-ДД, месяцы — ГГГГ-ММ, суммы — тиын.

use serde::{Deserialize, Serialize};
use ts_rs::TS;
use uuid::Uuid;

use crate::Many;

use crate::api::Confirmation;

/// Отбор списка расходов: период по дате расхода или один месяц учёта (`month`, из «Прибыли»).
#[derive(Debug, Clone, Default, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct ExpenseQuery {
    pub from: Option<String>,
    pub to: Option<String>,
    pub month: Option<String>,
    #[serde(default)]
    #[ts(type = "string | null")]
    pub category: Many<Uuid>,
    /// `cash` / `own` / `bank`.
    #[serde(default)]
    #[ts(type = "string | null")]
    pub method: Many<String>,
    pub q: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct ExpenseRow {
    pub id: Uuid,
    /// `manual` / `payroll` — записан в «Деньгах»; `cash_out` — изъятие в кассе; `writeoff` — списание;
    /// `inventory` — недостача инвентаризации. Последние три исправляются там, где созданы.
    pub source: String,
    pub date: String,
    /// Месяц, в расходы которого входит.
    pub month: String,
    pub category_id: Option<Uuid>,
    pub category: String,
    #[ts(type = "number")]
    pub amount: i64,
    /// `cash` — из кассы, `own` — наличные не из кассы, `bank` — счёт; у списаний пусто.
    pub method: Option<String>,
    pub comment: Option<String>,
    /// Приёмка, к которой привязана доставка: сумма — в себестоимости, а не в расходах месяца.
    pub receipt: Option<ExpenseReceipt>,
    /// Номер списания, инвентаризации или смены.
    pub source_number: Option<i32>,
    /// Документ или смена, где создан.
    pub source_id: Option<Uuid>,
    pub author: Option<String>,
    pub photo_id: Option<Uuid>,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct ExpenseReceipt {
    pub id: Uuid,
    pub number: i32,
    pub date: String,
    pub supplier: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct ExpenseCategory {
    pub id: Uuid,
    pub name: String,
    /// `opex` / `payroll` / `tax` / `delivery` / `writeoff`.
    pub group: String,
    /// Скрыта: в новых расходах не предлагается, прежние остаются.
    pub hidden: bool,
    pub is_system: bool,
}

/// «Ежемесячный расход»: повторяющийся расход, который в этом месяце ещё не внесли и не пропустили.
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct ExpenseDue {
    pub plan_id: Uuid,
    pub month: String,
    /// День месяца, когда платят.
    pub date: String,
    pub category_id: Uuid,
    pub category: String,
    #[ts(type = "number")]
    pub amount: i64,
    pub method: String,
    pub comment: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct ExpenseList {
    pub rows: Vec<ExpenseRow>,
    /// Из найденного: расходы месяца, доставка в себестоимости, списания.
    #[ts(type = "number")]
    pub total: i64,
    #[ts(type = "number")]
    pub to_cost: i64,
    #[ts(type = "number")]
    pub writeoffs: i64,
    pub categories: Vec<ExpenseCategory>,
    pub due: Vec<ExpenseDue>,
    /// Наличные в кассе этого компьютера, а если на нём смена закрыта — другой открытой; пусто — открытых смен нет.
    #[ts(type = "number | null")]
    pub cash_now: Option<i64>,
    /// Номер смены, чьи это наличные, если она открыта на другом компьютере или телефоне.
    pub cash_shift: Option<i32>,
    /// Текущий месяц магазина и его расходы.
    pub month: String,
    #[ts(type = "number")]
    pub month_expenses: i64,
    /// Чистая прибыль текущего месяца; пусто — нет права `money.profit.view`.
    #[ts(type = "number | null")]
    pub month_profit: Option<i64>,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct ExpenseEvent {
    pub at: String,
    /// `create` / `update` / `delete`.
    pub action: String,
    pub author: Option<String>,
    /// Исправлен после закрытия смены, из которой взяли деньги.
    pub after_shift: bool,
    pub changes: Vec<ExpenseChange>,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct ExpenseChange {
    /// `category` / `amount` / `date` / `month` / `method` / `receipt` / `comment` / `photo`.
    pub field: String,
    pub old: Option<String>,
    pub new: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct ExpenseView {
    pub row: ExpenseRow,
    pub version: i32,
    /// Почему расход нельзя изменить или удалить; пусто — можно.
    pub locked: Option<String>,
    /// Деньги взяты из уже закрытой смены: владелец исправит, итоги смены не изменятся.
    pub after_shift: bool,
    pub history: Vec<ExpenseEvent>,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct ExpenseInput {
    /// Создаёт программа: повторная отправка — тот же расход.
    pub id: Uuid,
    /// При изменении — версия, которую видел сотрудник.
    pub version: Option<i32>,
    pub category_id: Uuid,
    #[ts(type = "number")]
    pub amount: i64,
    pub date: String,
    /// Пусто — месяц даты.
    pub month: Option<String>,
    pub method: String,
    pub receipt_id: Option<Uuid>,
    pub comment: Option<String>,
    pub photo_id: Option<Uuid>,
    /// «Повторять каждый месяц» (только новый расход).
    #[serde(default)]
    pub repeat: bool,
    /// Внесён из «Ежемесячный расход».
    pub plan: Option<PlanMonth>,
    /// PIN-код или бейдж — если платили из кассы.
    pub confirmation: Option<Confirmation>,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct PlanMonth {
    pub plan_id: Uuid,
    pub month: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct ExpenseDelete {
    pub confirmation: Option<Confirmation>,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct ExpenseCategoryInput {
    pub name: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct ExpenseCategoryHide {
    pub hidden: bool,
}

/// `period`: `ГГГГ-ММ`, `quarter`, `year` или свои даты `ГГГГ-ММ-ДД..ГГГГ-ММ-ДД`; `compare` (для одного месяца): `prev2`, `year_ago`, `none`.
#[derive(Debug, Clone, Default, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct ProfitQuery {
    pub period: Option<String>,
    pub compare: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct ProfitExpense {
    pub category_id: Uuid,
    pub name: String,
    #[ts(type = "number")]
    pub amount: i64,
}

/// Столбец «Прибыли и убытков» (ТЗ §7.4).
#[derive(Debug, Clone, Default, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct ProfitMonth {
    /// Пусто — итог за период.
    pub month: String,
    #[ts(type = "number")]
    pub sales: i64,
    #[ts(type = "number")]
    pub returns: i64,
    /// Продажи за вычетом возвратов.
    #[ts(type = "number")]
    pub revenue: i64,
    #[ts(type = "number")]
    pub cogs: i64,
    /// Выручка за товар без закупочной цены: в прибыль не входит (ADR-0028 п. 4).
    #[serde(default)]
    #[ts(type = "number")]
    pub without_cost: i64,
    #[ts(type = "number")]
    pub gross: i64,
    /// Сотые доли процента; пусто — выручки нет.
    #[ts(type = "number | null")]
    pub gross_margin_bp: Option<i64>,
    pub expenses: Vec<ProfitExpense>,
    #[ts(type = "number")]
    pub expenses_total: i64,
    #[ts(type = "number")]
    pub writeoffs: i64,
    #[ts(type = "number")]
    pub net: i64,
    #[ts(type = "number | null")]
    pub net_margin_bp: Option<i64>,
    /// Чеков продажи и скидки в них.
    #[serde(default)]
    #[ts(type = "number")]
    pub checks: i64,
    #[serde(default)]
    #[ts(type = "number")]
    pub discounts: i64,
    /// Выручка на один чек (ТЗ §7.4); пусто — чеков нет.
    #[serde(default)]
    #[ts(type = "number | null")]
    pub avg_check: Option<i64>,
    /// Когда закрыт (RFC 3339); пусто — открыт.
    pub closed_at: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct ProfitReport {
    /// Столбцы по возрастанию месяца.
    pub months: Vec<ProfitMonth>,
    /// Показатели выбранного периода (без месяцев сравнения).
    pub total: ProfitMonth,
    /// Свои даты не из целых месяцев (ADR-0132): один столбец, расходы и чистая прибыль не считаются и равны нулю.
    #[serde(default)]
    pub partial: bool,
    /// Выручка к прошлому месяцу, сотые доли процента; пусто — сравнивать не с чем.
    #[ts(type = "number | null")]
    pub revenue_change_bp: Option<i64>,
    /// Месяц, который сейчас можно закрыть, и последний закрытый — его можно открыть снова.
    pub can_close: Option<String>,
    /// Что с зарплатой закрываемого месяца (замечание 710): `open` — не закрыта, `unpaid` — закрыта, но выплачена не вся;
    /// пусто — напоминать не о чем.
    pub close_payroll: Option<String>,
    pub can_reopen: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct MonthClose {
    pub confirmation: Option<Confirmation>,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct MonthReopen {
    pub reason: String,
    pub confirmation: Option<Confirmation>,
}
