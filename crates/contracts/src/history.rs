//! API вкладок «История» (ADR-0135): действия сотрудников по разделам. Названия, подписи и значения собирает сервер на
//! языке запроса — программа на компьютере и телефоне их только показывает. Суммы строк — тиын.

use serde::{Deserialize, Serialize};
use ts_rs::TS;
use uuid::Uuid;

use crate::Many;

/// Отбор: период — `ГГГГ-ММ-ДД`, несколько значений — через «;».
#[derive(Debug, Clone, Default, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(default)]
pub struct HistoryQuery {
    pub from: Option<String>,
    pub to: Option<String>,
    /// Подразделы: `checks`, `receipts`…
    #[ts(type = "string | null")]
    pub section: Many<String>,
    /// Типы операций: `sale`, `refund`, `post`…
    #[ts(type = "string | null")]
    pub op: Many<String>,
    #[ts(type = "string | null")]
    pub user: Many<Uuid>,
    /// `pin`, `badge`, `face`, `none`.
    #[ts(type = "string | null")]
    pub confirm: Many<String>,
    #[ts(type = "string | null")]
    pub device: Many<Uuid>,
    pub important: Option<bool>,
    pub q: Option<String>,
    /// Сколько строк уже показано.
    pub offset: Option<i32>,
    /// Строк за раз: по умолчанию 100, не больше 1000.
    pub limit: Option<i32>,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct HistoryRow {
    pub id: Uuid,
    pub at: String,
    /// Тип операции: «Продажа», «Проведение».
    pub op: String,
    /// Что сделано: «Проведена приёмка № 1-48».
    pub title: String,
    /// Вторая строка: кого касается, сколько, причина.
    pub note: Option<String>,
    #[ts(type = "number | null")]
    pub amount: Option<i64>,
    /// Подраздел: «Приёмка».
    pub section: String,
    /// Он же кодом: `receipts`.
    pub section_code: String,
    /// Пусто — программа сама.
    pub user: Option<String>,
    /// `pin`, `badge`, `face`, `none`.
    pub confirm: String,
    pub device: Option<String>,
    pub important: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct HistoryOption {
    pub code: String,
    pub name: String,
}

/// Группа операций в фильтре «Тип операции».
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct HistoryOpGroup {
    pub code: String,
    pub name: String,
    pub ops: Vec<HistoryOption>,
}

/// Что показать в фильтрах; в списке — только то, что открыто сотруднику.
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct HistoryOptions {
    pub sections: Vec<HistoryOption>,
    pub ops: Vec<HistoryOpGroup>,
    /// Пусто — сотрудник видит только свои действия.
    pub users: Vec<HistoryOption>,
    pub devices: Vec<HistoryOption>,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct HistoryList {
    pub rows: Vec<HistoryRow>,
    /// Всего записей по фильтрам.
    pub total: i32,
    /// Поиск просмотрел только последние записи: их больше, чем он читает за раз.
    pub partial: bool,
    pub options: HistoryOptions,
}

/// Строка карточки: подпись и значение.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct HistoryFact {
    pub label: String,
    pub value: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct HistoryItem {
    pub name: String,
    pub qty: String,
    #[ts(type = "number | null")]
    pub sum: Option<i64>,
}

/// «Что», «Было», «Стало»; пусто — значения не было или нет.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct HistoryChange {
    pub label: String,
    pub old: Option<String>,
    pub new: Option<String>,
}

/// Что открыть из карточки: `check`, `receipt`, `writeoff`, `revalue`, `inventory`, `product`, `customer`, `order`,
/// `promo`, `supplier`, `shift`, `expense`, `employee`, `role`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct HistoryLink {
    pub kind: String,
    pub id: Uuid,
}

/// Карточка операции: состав одинаков у всех, пустые части не показываются.
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct HistoryCard {
    pub row: HistoryRow,
    /// «Продажи › Чеки».
    pub path: String,
    pub object: Option<String>,
    pub reason: Option<String>,
    pub facts: Vec<HistoryFact>,
    pub items: Vec<HistoryItem>,
    /// Товаров больше, чем хранит запись.
    pub items_more: i32,
    pub changes: Vec<HistoryChange>,
    /// Почему изменений нет: новая запись или данные не менялись.
    pub no_changes: Option<String>,
    pub role: Option<String>,
    /// Кто подтвердил; пусто — подтверждения не требовалось.
    pub confirmed_user: Option<String>,
    /// `windows`, `macos`, `android`, `ios`.
    pub platform: Option<String>,
    /// Операция без связи: когда попала на сервер.
    pub received_at: Option<String>,
    pub related: Vec<HistoryRow>,
    pub link: Option<HistoryLink>,
}
