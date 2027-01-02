//! Инвентаризация и «На проверке» (ТЗ §6.4, §7.1, §9.4; ADR-0052): `/api/v1/stock/inventories`,
//! `/api/v1/stock/inventory-reviews`. Числящееся количество и суммы уходят только с правом сверки.

use serde::{Deserialize, Serialize};
use ts_rs::TS;
use uuid::Uuid;

use crate::Many;

use crate::api::Confirmation;
use crate::stock::{PersonRef, QtyByUnit};

#[derive(Debug, Clone, Default, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct InventoryFilter {
    pub from: Option<String>,
    pub to: Option<String>,
    /// `full`, `partial`.
    #[serde(default)]
    #[ts(type = "string | null")]
    pub kind: Many<String>,
    /// `draft`, `counting`, `review`, `posted`, `reviews` — проведена, но есть расхождения «На проверке».
    #[serde(default)]
    #[ts(type = "string | null")]
    pub status: Many<String>,
    /// `shortage`, `surplus`, `regrade`, `none`.
    #[serde(default)]
    #[ts(type = "string | null")]
    pub diff: Many<String>,
    #[serde(default)]
    #[ts(type = "string | null")]
    pub location_id: Many<Uuid>,
    #[serde(default)]
    #[ts(type = "string | null")]
    pub user_id: Many<Uuid>,
    pub q: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct InventoryList {
    pub rows: Vec<InventoryRow>,
    pub count: i32,
    /// Недостача найденных инвентаризаций по себестоимости.
    #[ts(type = "number | null")]
    pub shortage: Option<i64>,
    /// Места магазина — для фильтра.
    pub places: Vec<PlaceRef>,
    pub authors: Vec<PersonRef>,
    /// Строк «На проверке»; без права сверки — 0.
    pub reviews: i32,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct PlaceRef {
    pub id: Uuid,
    pub code: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct InventoryRow {
    pub id: Uuid,
    /// Право провести инвентаризацию действует на эту: область «все» или начал сам (ADR-0137).
    pub decides: bool,
    pub number: i32,
    pub kind: String,
    pub status: String,
    pub created_at: String,
    pub posted_at: Option<String>,
    /// «Весь склад», «A1–A4», «A1, A2».
    pub places: String,
    pub places_done: i32,
    /// Сколько мест нужно посчитать; у частичной — сколько начато.
    pub places_total: i32,
    /// Посчитано товара.
    pub qty: Vec<QtyByUnit>,
    pub has_shortage: bool,
    pub has_surplus: bool,
    /// По себестоимости, со знаком; без права на закупочную цену — пусто.
    #[ts(type = "number | null")]
    pub shortage: Option<i64>,
    #[ts(type = "number | null")]
    pub surplus: Option<i64>,
    pub regrade: Vec<QtyByUnit>,
    /// Строк, которые ещё «На проверке»: сумма уже видна, остатки пока прежние.
    pub reviews_open: i32,
    pub author: String,
    pub comment: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct InventoryView {
    pub id: Uuid,
    /// Право провести инвентаризацию действует на эту: область «все» или начал сам (ADR-0137).
    pub decides: bool,
    pub number: i32,
    pub kind: String,
    pub status: String,
    pub created_at: String,
    /// Начало первого места и «Место готово» последнего.
    pub started_at: Option<String>,
    pub finished_at: Option<String>,
    pub posted_at: Option<String>,
    pub author: String,
    /// Для программ до ADR-0137, всегда пусто: считают с любого устройства.
    pub elsewhere: Option<String>,
    /// Кто ещё работает с ней на других устройствах: «Татьяна А. («Windows»)».
    pub others: Vec<String>,
    /// «Весь склад», «A1–A4», «A1, A2».
    pub places_text: String,
    pub places: Vec<InventoryPlace>,
    pub places_done: i32,
    pub places_total: i32,
    /// Места, где сменился сотрудник: кто с какого по какое время считал.
    pub handovers: Vec<InventoryHandover>,
    /// Посчитано всего.
    pub qty: Vec<QtyByUnit>,
    /// Кто считает на этом компьютере.
    pub counter: Option<PersonRef>,
    pub current: Option<InventoryCurrent>,
    /// Сверка и отчёт — только с правом сверки.
    pub review: Option<InventoryReview>,
    /// Списание, которым оформлена недостача.
    pub writeoffs: Vec<DocLink>,
    /// Строк этой инвентаризации «На проверке» и срок решения.
    pub reviews_open: i32,
    pub reviews_due: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct DocLink {
    pub id: Uuid,
    pub number: i32,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct InventoryPlace {
    pub location_id: Uuid,
    pub code: String,
    /// `todo`, `done`, `current` — считают на этом компьютере, `busy` — считает другой сотрудник.
    pub state: String,
    pub qty: Vec<QtyByUnit>,
    pub by: Option<String>,
    pub by_id: Option<Uuid>,
}

/// Смена сотрудника на месте: по порядку все, кто его считал.
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct InventoryHandover {
    pub location_id: Uuid,
    pub code: String,
    pub turns: Vec<InventoryTurn>,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct InventoryTurn {
    pub name: String,
    pub from: String,
    /// Последнее сканирование или «Место готово»; пусто — считает сейчас.
    pub to: Option<String>,
    /// Место освободили: посчитанное этим сотрудником не учитывается.
    pub released: bool,
    /// Кто освободил место.
    pub released_by: Option<String>,
    /// Только с правом сверки: следующий сотрудник считает вслепую.
    pub qty: Option<Vec<QtyByUnit>>,
}

/// Место, которое считают на этом компьютере. Числящегося количества здесь нет: счёт — вслепую.
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct InventoryCurrent {
    pub location_id: Uuid,
    pub location_code: String,
    /// Номер другой незаконченной инвентаризации, где это место уже посчитано (замечание 540).
    pub also_in: Option<i32>,
    pub lines: Vec<InventoryLine>,
    pub qty: Vec<QtyByUnit>,
    /// Размер последнего сканирования.
    pub last_sku: Option<Uuid>,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct InventoryLine {
    pub sku_id: Uuid,
    pub product_id: Uuid,
    pub name: String,
    pub article: String,
    pub size_label: Option<String>,
    pub unit_code: String,
    pub qty: i32,
    /// Количество внесено вручную.
    pub manual: bool,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct InventoryReview {
    pub rows: Vec<InventoryDiff>,
    /// Найдено в другом месте: при проведении обновится только место.
    pub moved: Vec<InventoryMoved>,
    /// Лежит не на своём месте, а основное место не посчитано: не расхождение, нужно посчитать основное.
    pub suggest: Vec<InventoryMoved>,
    pub shortage_qty: Vec<QtyByUnit>,
    pub surplus_qty: Vec<QtyByUnit>,
    pub regrade_qty: Vec<QtyByUnit>,
    #[ts(type = "number | null")]
    pub shortage: Option<i64>,
    #[ts(type = "number | null")]
    pub surplus: Option<i64>,
}

/// Расхождение размера. Пересортица — две строки: чего не хватает и что лишнее, `pair_*` — размер в зачёте.
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct InventoryDiff {
    /// `shortage`, `surplus`, `regrade`.
    pub kind: String,
    pub sku_id: Uuid,
    pub product_id: Uuid,
    pub name: String,
    pub article: String,
    pub size_label: Option<String>,
    pub unit_code: String,
    pub place_code: Option<String>,
    pub qty_book: i32,
    pub qty_fact: i32,
    pub qty_diff: i32,
    /// По себестоимости, со знаком; пересортица — 0, без права на закупочную цену — пусто.
    #[ts(type = "number | null")]
    pub cost_diff: Option<i64>,
    pub pair_sku_id: Option<Uuid>,
    pub pair_size: Option<String>,
    /// Зачёт с размером `pair_sku_id` снят при сверке; его можно вернуть.
    pub regrade_off: bool,
    /// Строку «На проверке» отклонили: сосчитано так, но остаток прежний (ADR-0085).
    pub rejected: bool,
    /// Размер продали или вернули во время счёта: его пересчитывают, иначе при проведении он уйдёт «На проверку»
    /// (ADR-0147). Только при сверке.
    pub sold: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct InventoryMoved {
    pub sku_id: Uuid,
    pub product_id: Uuid,
    pub name: String,
    pub size_label: Option<String>,
    pub unit_code: String,
    /// Основное место.
    pub from_id: Option<Uuid>,
    pub from: Option<String>,
    pub to: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct InventoryStart {
    /// `full`, `partial`.
    pub kind: String,
    /// Владелец начинает полную, хотя касса с открытой сменой без связи: отметка остаётся в документе.
    #[serde(default)]
    pub force: bool,
    pub confirmation: Option<Confirmation>,
}

/// Начать заново отменённый счёт.
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct InventoryRestart {
    #[serde(default)]
    pub force: bool,
    pub confirmation: Option<Confirmation>,
}

/// Провести. `force` — владелец проводит полную, хотя касса передала не все продажи: отметка остаётся в документе.
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct InventoryPost {
    #[serde(default)]
    pub force: bool,
    pub confirmation: Option<Confirmation>,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct InventoryPlaceInput {
    pub location_id: Uuid,
    /// «Исправить» посчитанное место: новый счёт начинается с того, что на нём уже посчитано.
    #[serde(default)]
    #[ts(optional, as = "Option<bool>")]
    pub keep: bool,
}

/// «Очистить»: посчитанное на этих местах не учитывается, места снова «не начато».
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct InventoryClear {
    pub places: Vec<Uuid>,
}

/// Освободить место: `user_id` — кто его считает, как видно в окне. Пока окно открыто, он мог закончить.
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct InventoryRelease {
    pub location_id: Uuid,
    pub user_id: Uuid,
    pub confirmation: Option<Confirmation>,
}

/// Штрихкод товара или метка места.
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct InventoryScan {
    pub code: String,
}

/// Товар без штрихкода или цифры с «Листа счёта»: количество вручную.
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct InventoryAdd {
    pub sku_id: Uuid,
    pub qty: i32,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct InventorySku {
    pub sku_id: Uuid,
    /// Сколько убрать; без него — весь размер.
    #[serde(default)]
    #[ts(optional)]
    pub qty: Option<i32>,
}

/// Вернуться от сверки к счёту. `skus` — «Пересчитать выбранные»: места, где их посчитали, и основные считаются
/// заново; `places` — эти места заново. Без них посчитанное остаётся, можно досчитать остальные места.
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct InventoryRecount {
    pub skus: Vec<Uuid>,
    pub places: Vec<Uuid>,
}

/// Снять зачёт пересортицы (`off`) или вернуть его.
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct InventoryRegrade {
    pub sku_from: Uuid,
    pub sku_to: Uuid,
    pub off: bool,
}

/// Почему счёт сейчас не начать — до бейджа и PIN-кода (замечание 480).
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct InventoryBlock {
    pub message: String,
    /// Незаконченная инвентаризация, которую можно открыть на этом компьютере.
    pub document: Option<DocLink>,
}

/// Товар в поиске при счёте — без остатка.
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct InventoryFound {
    pub sku_id: Uuid,
    pub name: String,
    pub article: String,
    pub size_label: Option<String>,
    pub unit_code: String,
}

/// Строка печатных форм «Лист счёта» и «Инвентаризационная опись».
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct InventorySheetRow {
    pub place: String,
    pub name: String,
    pub article: String,
    pub size_label: Option<String>,
    pub unit_code: String,
    /// Посчитано; в «Листе счёта» — пусто.
    pub qty: Option<i32>,
    #[ts(type = "number | null")]
    pub sale_price: Option<i64>,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct InventoryReviewList {
    pub rows: Vec<InventoryReviewRow>,
    pub count: i32,
    pub overdue: i32,
    /// Почему подтвердить сейчас нельзя: идёт счёт. Программа показывает до PIN-кода (замечание 539).
    pub blocked: Option<InventoryBlock>,
}

/// Строка «На проверке». Пересортица — одной строкой: `size_label` ↔ `pair_size`.
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct InventoryReviewRow {
    pub id: Uuid,
    pub kind: String,
    pub sku_id: Uuid,
    pub product_id: Uuid,
    pub name: String,
    pub article: String,
    pub size_label: Option<String>,
    pub pair_size: Option<String>,
    pub unit_code: String,
    pub place_code: Option<String>,
    pub qty_book: i32,
    pub qty_fact: i32,
    pub qty_diff: i32,
    #[ts(type = "number | null")]
    pub cost_diff: Option<i64>,
    pub due_at: String,
    /// «Срок вышел»: 14 дней прошли, решения нет.
    pub overdue: bool,
    pub inventory_id: Uuid,
    pub inventory_number: i32,
    pub counted_by: String,
}

/// Выбранные строки «На проверке»: подтвердить или отклонить.
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct InventoryReviewConfirm {
    pub ids: Vec<Uuid>,
    pub confirmation: Option<Confirmation>,
}
