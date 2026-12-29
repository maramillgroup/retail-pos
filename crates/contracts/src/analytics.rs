//! API «Главной» и «Аналитики» (ТЗ §9.2, §9.6; ADR-0071). Только чтение. Суммы — тиын, проценты — сотые доли,
//! даты — ГГГГ-ММ-ДД, время — RFC 3339. Прибыль, себестоимость и наличные пусты, если у роли нет права.

use serde::{Deserialize, Serialize};
use ts_rs::TS;
use uuid::Uuid;

use crate::stock::QtyByUnit;

/// `period`: `today`, `week`, `quarter`, `year`, `ГГГГ-ММ`, `custom` (с `from` и `to`); пусто — этот месяц.
/// `compare`: `prev` — прошлый такой же период, `year_ago`, `none`. `channel` — канал продажи.
#[derive(Debug, Clone, Default, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct AnalyticsQuery {
    pub period: Option<String>,
    pub from: Option<String>,
    pub to: Option<String>,
    pub compare: Option<String>,
    pub channel: Option<String>,
}

/// `day` / `week` / `month`.
#[derive(Debug, Clone, Default, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct HomeQuery {
    pub period: Option<String>,
}

/// Показанный отрезок и с чем он сравнивается; дни — включительно.
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct Span {
    pub from: String,
    pub to: String,
    pub before_from: Option<String>,
    pub before_to: Option<String>,
    /// Период ещё идёт: прошлый взят до этого же времени, «ЧЧ:ММ».
    pub until: Option<String>,
}

/// Показатель и его изменение к прошлому периоду; пусто — сравнивать не с чем.
#[derive(Debug, Clone, Default, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct Metric {
    #[ts(type = "number")]
    pub value: i64,
    #[ts(type = "number | null")]
    pub delta: Option<i64>,
    /// Сотые доли процента.
    #[ts(type = "number | null")]
    pub change_bp: Option<i64>,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct SalesKpi {
    /// Продажи за вычетом возвратов.
    pub revenue: Metric,
    /// Продано за вычетом возвратов, все единицы вместе.
    pub sold: Metric,
    pub sold_units: Vec<QtyByUnit>,
    pub checks: Metric,
    /// Пусто — чеков не было.
    pub average: Option<Metric>,
}

/// Валовая прибыль — та же, что в «Деньги › Прибыль».
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct ProfitKpi {
    pub gross: Metric,
    /// Маржа, сотые доли процента; пусто — выручки нет.
    pub margin: Option<Metric>,
    /// Выручка за товар без закупочной цены — в прибыль не входит (ADR-0028 п. 4).
    #[ts(type = "number")]
    pub without_cost: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct ChartPoint {
    /// Час «10», день «ГГГГ-ММ-ДД» или месяц «ГГГГ-ММ».
    pub key: String,
    #[ts(type = "number")]
    pub value: i64,
    /// То же место прошлого периода; пусто — сравнения нет.
    #[ts(type = "number | null")]
    pub before: Option<i64>,
    /// Идёт сейчас.
    pub current: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct Chart {
    /// `hour` / `day` / `month`.
    pub step: String,
    pub points: Vec<ChartPoint>,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct NowShift {
    pub id: Uuid,
    pub device: String,
    pub opened_at: String,
    /// Наличные в ящике; пусто — нет права `money.cash.view`.
    #[ts(type = "number | null")]
    pub cash: Option<i64>,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct NowStaff {
    pub user_id: Uuid,
    pub name: String,
    pub started_at: String,
    /// За эту смену; пусто — чужие продажи, а право только на свои чеки.
    #[ts(type = "number | null")]
    pub checks: Option<i64>,
    #[ts(type = "number | null")]
    pub revenue: Option<i64>,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct NowInStore {
    pub shifts: Vec<NowShift>,
    /// Когда закрыли последнюю смену — если открытых нет.
    pub closed_at: Option<String>,
    pub staff: Vec<NowStaff>,
    /// Заказов онлайн в работе; пусто — нет права `sales.orders.manage`.
    #[ts(type = "number | null")]
    pub orders: Option<i64>,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct TopProduct {
    pub product_id: Uuid,
    pub name: String,
    pub unit_code: String,
    #[ts(type = "number")]
    pub sold: i64,
    #[ts(type = "number")]
    pub revenue: i64,
    #[ts(type = "number")]
    pub left: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct HomeEvent {
    pub at: String,
    /// `sale`, `return`, `shift_open`, `shift_close`, `receipt`, `writeoff`, `revalue`, `inventory`.
    pub kind: String,
    pub id: Uuid,
    pub number: Option<i32>,
    pub who: Option<String>,
    /// Чек — сумма (возврат с минусом), открытие смены — наличные на начало.
    #[ts(type = "number | null")]
    pub amount: Option<i64>,
    /// Единиц в чеке или документе.
    #[ts(type = "number | null")]
    pub qty: Option<i64>,
    /// Поставщик приёмки.
    pub note: Option<String>,
}

/// Блок «Главной» во «Внешнем виде» (ТЗ 2.13, ADR-0132): только доступные сотруднику, в его порядке.
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct HomeBlock {
    /// Код блока: `store_kpi`, `profit`, `my_sales`, `revenue_chart`, `now_in_store`, `attention`, `top_products`,
    /// `recent_events`.
    pub code: String,
    pub on: bool,
}

/// Блоки — по роли (ТЗ §5.3) и правам; блока нет — пусто.
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct HomeView {
    pub span: Span,
    /// Коды показанных блоков в порядке сотрудника.
    pub blocks: Vec<String>,
    /// Блок «Уведомления» (модуль notify).
    pub notifications: bool,
    pub kpi: Option<SalesKpi>,
    pub profit: Option<ProfitKpi>,
    /// «Мои продажи»: план и заработок добавит зарплата (В5).
    pub mine: Option<SalesKpi>,
    pub chart: Option<Chart>,
    pub now: Option<NowInStore>,
    pub top: Option<Vec<TopProduct>>,
    pub events: Option<Vec<HomeEvent>>,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct ShareRow {
    /// Название вида товара, код оплаты (`cash`, `card`) или канала; пусто — «Прочее».
    pub key: String,
    #[ts(type = "number")]
    pub amount: i64,
    #[ts(type = "number")]
    pub share_bp: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct HeatDay {
    /// 1 — понедельник.
    pub day: i32,
    /// Чеков продажи по часам `Heat::hours`.
    #[ts(type = "number[]")]
    pub checks: Vec<i64>,
    /// Насыщенность 0–4.
    pub levels: Vec<u8>,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct Heat {
    pub hours: Vec<i32>,
    pub days: Vec<HeatDay>,
    /// Часы пик: день, с какого часа, до какого; пусто — продаж мало.
    pub peak: Option<HeatPeak>,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct HeatPeak {
    pub day: i32,
    pub from: i32,
    pub to: i32,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct OverviewReport {
    pub span: Span,
    pub kpi: SalesKpi,
    pub profit: Option<ProfitKpi>,
    /// Вернули от проданного, единицы, сотые доли процента; пусто — продаж не было.
    pub returns: Option<Metric>,
    pub chart: Chart,
    pub categories: Vec<ShareRow>,
    pub heat: Heat,
    pub payments: Vec<ShareRow>,
    pub channels: Vec<ShareRow>,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct GoodsRow {
    pub product_id: Uuid,
    pub name: String,
    pub article: String,
    pub category: String,
    pub unit_code: String,
    /// `A` / `B` / `C`; пусто — закупочная цена не указана.
    pub group: Option<String>,
    #[ts(type = "number")]
    pub sold: i64,
    #[ts(type = "number")]
    pub revenue: i64,
    #[ts(type = "number | null")]
    pub profit: Option<i64>,
    #[ts(type = "number | null")]
    pub margin_bp: Option<i64>,
    /// Продано из всего принятого за всё время, сотые доли процента.
    #[ts(type = "number | null")]
    pub sell_through_bp: Option<i64>,
    #[ts(type = "number")]
    pub left: i64,
}

/// Залежавшийся товар и совет.
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct IdleRow {
    pub product_id: Uuid,
    pub name: String,
    pub article: String,
    pub unit_code: String,
    pub days: i32,
    pub left: i32,
    /// Себестоимость остатка.
    #[ts(type = "number | null")]
    pub frozen: Option<i64>,
    /// `off_season` / `last_sizes` / `in_season`.
    pub advice: String,
    pub percent: i32,
    #[ts(type = "number")]
    pub price: i64,
    #[ts(type = "number")]
    pub new_price: i64,
    /// Новая цена ниже себестоимости; без права на закупочные цены — всегда нет.
    pub below_cost: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct GoodsReport {
    pub span: Span,
    /// Группы ABC — по прибыли; без права на неё — по выручке.
    pub by_profit: bool,
    pub rows: Vec<GoodsRow>,
    /// Доставка в себестоимости проданного: в прибыль отчётов входит, на товары не разложена.
    #[ts(type = "number")]
    pub delivery: i64,
    /// Залежавшийся — без продаж столько дней и больше.
    pub idle_days: i32,
    pub idle: Vec<IdleRow>,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct StockAge {
    /// `30` / `60` / `90` / `more` — дней с приёмки.
    pub key: String,
    #[ts(type = "number")]
    pub amount: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct StockCost {
    /// Остаток в себестоимости.
    #[ts(type = "number")]
    pub amount: i64,
    /// Средний остаток в себестоимости / себестоимость проданного за день; пусто — продаж не было.
    #[ts(type = "number | null")]
    pub turnover_days: Option<i64>,
    /// Себестоимость списаний за период — как в «Прибыли».
    #[ts(type = "number")]
    pub writeoffs: i64,
    pub ages: Vec<StockAge>,
    /// Продано без остатка (минус на складе): на столько остаток меньше суммы по срокам.
    #[ts(type = "number")]
    pub sold_without_stock: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct StockReport {
    pub span: Span,
    #[ts(type = "number")]
    pub qty: i64,
    pub qty_units: Vec<QtyByUnit>,
    /// Остаток в ценах продажи.
    #[ts(type = "number")]
    pub sale_amount: i64,
    /// На сколько дней хватит остатка при продажах периода; пусто — продаж не было.
    #[ts(type = "number | null")]
    pub days_left: Option<i64>,
    pub cost: Option<StockCost>,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct SizeStat {
    pub label: String,
    #[ts(type = "number")]
    pub sold: i64,
    #[ts(type = "number")]
    pub left: i64,
    /// Насыщенность по проданному, 0–4.
    pub level: u8,
    /// Сколько брать этого размера в закупе из `pack` единиц.
    #[ts(type = "number")]
    pub pack: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct SizeType {
    pub name: String,
    /// По размерам шкалы, в том же порядке; `pack` здесь не считается.
    pub cells: Vec<SizeStat>,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct SizeScaleReport {
    pub name: String,
    pub unit_code: String,
    pub sizes: Vec<SizeStat>,
    pub types: Vec<SizeType>,
}

/// Размер, который продавался за период, а остался один или ни одного.
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct SizeRunningOut {
    pub product_id: Uuid,
    pub name: String,
    pub article: String,
    pub unit_code: String,
    pub size: String,
    #[ts(type = "number")]
    pub sold: i64,
    #[ts(type = "number")]
    pub left: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct SizesReport {
    pub span: Span,
    /// На сколько единиц посчитана раскладка закупа.
    pub pack: i32,
    pub scales: Vec<SizeScaleReport>,
    pub running_out: Vec<SizeRunningOut>,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct SellerRow {
    /// Пусто — чеки без продавца.
    pub user_id: Option<Uuid>,
    pub name: String,
    #[ts(type = "number")]
    pub shifts: i64,
    #[ts(type = "number")]
    pub checks: i64,
    pub revenue: Metric,
    #[ts(type = "number | null")]
    pub average: Option<i64>,
    /// Единиц в чеке, сотые доли.
    #[ts(type = "number | null")]
    pub per_check: Option<i64>,
    /// Скидки от суммы без скидок, сотые доли процента.
    #[ts(type = "number | null")]
    pub discount_bp: Option<i64>,
    #[ts(type = "number")]
    pub returns: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct SellersReport {
    pub span: Span,
    pub rows: Vec<SellerRow>,
}
