//! Запросы и ответы API `/api/v1/stock` (веха В1): приход, списание, переоценка.
//! Суммы — целые минимальные единицы валюты (тиын); даты — `ГГГГ-ММ-ДД`.

use serde::{Deserialize, Serialize};
use ts_rs::TS;
use uuid::Uuid;

use crate::Many;

use crate::api::Confirmation;

/// Строка документа в запросе сохранения черновика. Какие поля нужны — зависит от вида документа:
/// приход — `unit_cost`, `sale_price`, `location_id`; списание — `reason_id`; переоценка — `new_price`.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct LineInput {
    pub sku_id: Uuid,
    /// Переоценка: не задаётся — берётся текущий остаток.
    pub qty: Option<i32>,
    #[ts(type = "number | null")]
    pub unit_cost: Option<i64>,
    #[ts(type = "number | null")]
    pub sale_price: Option<i64>,
    #[ts(type = "number | null")]
    pub new_price: Option<i64>,
    pub location_id: Option<Uuid>,
    pub reason_id: Option<Uuid>,
    pub reason_text: Option<String>,
    pub comment: Option<String>,
    /// Списание: фото брака (`POST /core/files`), до 4 (ADR-0019).
    #[serde(default)]
    pub photo_file_ids: Vec<Uuid>,
}

/// Сохранение черновика целиком (автосохранение, ТЗ 7.1). `base` — каким программа получила документ: сервер берёт из
/// запроса только то, что сотрудник изменил, чужие правки остаются (ADR-0137). Программы до ADR-0137 `base` не
/// присылают: у них при чужой правке — конфликт по `version`.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct DocumentInput {
    pub version: Option<i32>,
    pub doc_date: String,
    pub supplier_id: Option<Uuid>,
    pub supplier_doc_no: Option<String>,
    pub supplier_doc_date: Option<String>,
    pub reason_id: Option<Uuid>,
    pub comment: Option<String>,
    pub lines: Vec<LineInput>,
    #[serde(default)]
    #[ts(optional)]
    pub base: Option<Box<DocumentInput>>,
}

/// Размер нового товара в приходе.
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct NewProductSize {
    pub size_value_id: Option<Uuid>,
    pub qty: i32,
    pub factory_barcode: Option<String>,
    pub ntin: Option<String>,
    pub gtin: Option<String>,
}

/// «Форма товара» в приходе (ТЗ 9.4): новый товар и строки прихода по его размерам.
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct NewProductInput {
    pub version: i32,
    pub name: String,
    /// Артикул магазина; пусто — следующий номер назначит программа (ADR-0083).
    #[serde(default)]
    pub article: String,
    /// Заводской артикул; может повторяться.
    #[serde(default)]
    pub factory_article: Option<String>,
    /// Товары с тем же заводским артикулом сотрудник видел и выбрал новую карточку.
    #[serde(default)]
    pub new_card: bool,
    pub category_id: Uuid,
    pub type_name: String,
    pub gender: String,
    pub season: String,
    pub color: Option<String>,
    pub material: Option<String>,
    pub brand: Option<String>,
    pub country: Option<String>,
    pub description: Option<String>,
    /// Свои характеристики: «Высота каблука» — «7 см».
    #[serde(default)]
    pub attributes: Vec<AttributeInput>,
    /// Фото, загруженные заранее (`POST /core/files`), до 4.
    #[serde(default)]
    pub photo_file_ids: Vec<Uuid>,
    /// Закупочная цена за единицу; пусто — «закупка не указана» (ADR-0028, решение к b1.2 п. 24).
    #[ts(type = "number | null")]
    pub unit_cost: Option<i64>,
    #[ts(type = "number")]
    pub sale_price: i64,
    pub location_id: Option<Uuid>,
    pub sizes: Vec<NewProductSize>,
    /// Единица измерения — выбирает только владелец; не указана — по типу или категории (ТЗ 6.3).
    #[serde(default)]
    #[ts(optional)]
    pub unit_code: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct PostRequest {
    pub confirmation: Option<Confirmation>,
}

/// Отмена проведения: причина обязательна (ТЗ 7.1).
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct UnpostRequest {
    pub confirmation: Option<Confirmation>,
    pub reason: String,
}

/// Можно ли отменить проведение: окно отмены проверяет это при открытии (ADR-0017).
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct UnpostCheck {
    pub allowed: bool,
    /// Почему нельзя: «Товар из этого прихода уже продан или списан — отменить проведение нельзя».
    pub reason: Option<String>,
    /// Что будет с ценами (ADR-0036 п. 5): «Цена «Ботильоны» вернётся: 25 000 → 24 000 ₸»; «Цену «…» после этого
    /// прихода меняли (Переоценка № 5) — останется 22 000 ₸».
    pub notes: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct LineView {
    pub id: Uuid,
    pub line_no: i16,
    pub sku_id: Uuid,
    pub product_id: Uuid,
    pub name: String,
    pub article: String,
    pub size_label: Option<String>,
    pub unit_code: String,
    pub qty: i32,
    /// Без права видеть закупочную цену — пусто (кроме черновика прихода, где её вводят).
    #[ts(type = "number | null")]
    pub unit_cost: Option<i64>,
    #[ts(type = "number")]
    pub sale_price: i64,
    #[ts(type = "number | null")]
    pub new_price: Option<i64>,
    pub location_id: Option<Uuid>,
    pub reason_id: Option<Uuid>,
    pub reason_text: Option<String>,
    /// Себестоимость строки — после проведения.
    #[ts(type = "number | null")]
    pub cost_amount: Option<i64>,
    /// Сумма строки для таблицы: приход — сумма закупа; списание — себестоимость (после проведения);
    /// переоценка — изменение в ценах продажи (`qty × (стало − было)`).
    #[ts(type = "number | null")]
    pub amount: Option<i64>,
    pub comment: Option<String>,
    /// Код места строки или товара: «B3».
    pub location_code: Option<String>,
    /// Списание: поставщик партии — подставляется сам (ТЗ 9.4).
    pub supplier_name: Option<String>,
    /// Списание: фото брака, до 4.
    pub photo_file_ids: Vec<Uuid>,
    /// Черновик списания: остаток этого размера на складе сейчас — для «на складе N» (ADR-0019 п. 1).
    pub available: Option<i32>,
    /// Черновик списания: сколько из этого остатка отложено для заказов онлайн и для каких (замечание 708).
    pub reserved: i32,
    pub reserved_for: Vec<String>,
    /// Главное фото товара — миниатюра в строке.
    pub product_photo_id: Option<Uuid>,
    /// Переоценка: изменение цены в сотых долях процента: −2000 = −20 %.
    #[ts(type = "number | null")]
    pub change_bp: Option<i64>,
    /// Приход: закупочная цена не указана (загрузка из Excel, ADR-0028 п. 4).
    pub cost_unknown: bool,
    /// Товар заведён в этом черновике — удалится вместе с ним (замечание 105 к b1.6).
    pub new_in_draft: bool,
    /// Цена товара в каталоге сейчас — окно «Провести приход» говорит, у скольких товаров она изменится
    /// (замечание 222 к b1.7).
    #[ts(type = "number | null")]
    pub catalog_price: Option<i64>,
    /// Приход по фото накладной: в чём распознавание не уверено (ADR-0069); проверено — пусто.
    pub doubt: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct DocumentView {
    pub id: Uuid,
    pub doc_type: String,
    /// Номер выдаётся при первом сохранении с товаром; до этого — пусто («Новый приход», замечание 34 к b1.2).
    #[ts(type = "number | null")]
    pub number: Option<i32>,
    pub doc_date: String,
    pub status: String,
    pub supplier_id: Option<Uuid>,
    pub supplier_name: Option<String>,
    pub supplier_doc_no: Option<String>,
    pub supplier_doc_date: Option<String>,
    pub reason_id: Option<Uuid>,
    pub comment: Option<String>,
    pub total_qty: i32,
    /// «10 пар» под заголовком; разные единицы — раздельно.
    pub qty_units: Vec<QtyByUnit>,
    #[ts(type = "number | null")]
    pub total_cost: Option<i64>,
    #[ts(type = "number")]
    pub total_sale: i64,
    #[ts(type = "number | null")]
    pub total_sale_new: Option<i64>,
    /// Переоценка: «Изменение в ценах продажи» = стало − было.
    #[ts(type = "number | null")]
    pub total_change: Option<i64>,
    /// Приход: наценка в сотых долях процента (`(продажа − закуп) / закуп`), если видна себестоимость.
    #[ts(type = "number | null")]
    pub markup_bp: Option<i64>,
    pub posted_at: Option<String>,
    pub unposted_at: Option<String>,
    pub unpost_reason: Option<String>,
    /// Для программ до ADR-0137, всегда пусто: документ меняют на любом устройстве.
    pub elsewhere: Option<String>,
    /// Кто ещё работает с документом на других устройствах: «Татьяна А. («Windows»)».
    pub others: Vec<String>,
    pub labels_printed_at: Option<String>,
    /// Сколько этикеток напечатано после проведения — «Напечатано этикеток: 1 из 4» (замечание 1019).
    #[ts(type = "number")]
    pub labels_printed_count: i64,
    /// Последнее сохранение — «Сохранено · 17:52».
    pub updated_at: String,
    pub author: String,
    pub version: i32,
    /// Черновик, который этот сотрудник может править и удалять: право черновика и, при области «свои», — автор
    /// (замечание 134 к b1.6).
    pub editable: bool,
    /// Право провести и право отменить проведение действуют на этот документ: область «все» или автор (ADR-0137).
    pub can_post: bool,
    pub can_unpost: bool,
    pub lines: Vec<LineView>,
}

/// Строка списка документов (ТЗ 9.4).
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct DocumentSummary {
    pub id: Uuid,
    /// Черновик, который этот сотрудник может удалить, и проведённый, который может отменить (ADR-0137).
    pub editable: bool,
    pub can_unpost: bool,
    pub doc_type: String,
    /// Номер выдаётся при первом сохранении с товаром; до этого — пусто («Новый приход», замечание 34 к b1.2).
    #[ts(type = "number | null")]
    pub number: Option<i32>,
    pub doc_date: String,
    pub status: String,
    pub supplier_name: Option<String>,
    /// «Типы товаров» (приход) или «Товары» (списание, переоценка) через запятую.
    pub products: String,
    /// Списание: причины через запятую.
    pub reasons: String,
    /// Списание: сколько разных причин в строках; больше одной — в списке «Разные» (ADR-0018).
    pub reason_count: i32,
    pub total_qty: i32,
    #[ts(type = "number | null")]
    pub total_cost: Option<i64>,
    #[ts(type = "number")]
    pub total_sale: i64,
    #[ts(type = "number | null")]
    pub total_sale_new: Option<i64>,
    pub labels_printed: bool,
    pub source: String,
    pub author: String,
    /// Создан — «20.11, 11:40» в списке.
    pub created_at: String,
    /// Разных товаров: «2 товара · 10 пар».
    pub product_count: i32,
    pub qty_units: Vec<QtyByUnit>,
    /// Приход: «Ботильоны 6 пар · Туфли 4 пары».
    pub type_qty: Vec<TypeQty>,
    /// Списание, переоценка: «Ботильоны замша, чёрные · 38, 40 × 2» — строка на товар.
    pub items: Vec<String>,
    /// Списание: фото дефектов.
    pub photo_count: i32,
    /// Приход: номер накладной поставщика.
    pub supplier_doc_no: Option<String>,
    pub posted_at: Option<String>,
    pub comment: Option<String>,
    /// Приход: наценка в сотых долях процента, если видна себестоимость.
    #[ts(type = "number | null")]
    pub markup_bp: Option<i64>,
    /// Переоценка: изменение суммы в сотых долях процента.
    #[ts(type = "number | null")]
    pub change_bp: Option<i64>,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct TypeQty {
    pub name: String,
    pub unit_code: String,
    pub qty: i32,
}

/// Размер найденного товара с остатком в магазине.
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct StockSku {
    pub sku_id: Uuid,
    pub size_value_id: Option<Uuid>,
    pub size_label: Option<String>,
    pub barcode: Option<String>,
    pub qty: i32,
    /// Из остатка отложено для заказов онлайн.
    pub reserved: i32,
}

/// Товар из поиска «Уже есть в базе?» с остатками по размерам (ТЗ 9.4).
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct StockProduct {
    pub product_id: Uuid,
    pub name: String,
    pub article: String,
    /// Заводской артикул (ADR-0083); пусто — не указан.
    pub factory_article: Option<String>,
    pub category: String,
    pub product_type: String,
    pub material: Option<String>,
    pub brand: Option<String>,
    #[ts(type = "number")]
    pub sale_price: i64,
    pub unit_code: String,
    pub location_code: Option<String>,
    pub skus: Vec<StockSku>,
    /// Средняя себестоимость остатка товара по партиям (ADR-0022); без права «видеть себестоимость» или без
    /// остатка — пусто.
    #[ts(type = "number | null")]
    pub avg_cost: Option<i64>,
    /// Последняя закупочная цена — от неё наценка (замечание 7 к b1.2); без права или «закупка не указана» — пусто.
    #[ts(type = "number | null")]
    pub last_cost: Option<i64>,
}

/// Новая цена переоценки: по проценту (`change_bp`) или по сумме (`new_price`) — одно из двух (ADR-0022 п. 3).
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct RevaluePriceInput {
    /// Цена сейчас, тиын.
    #[ts(type = "number")]
    pub sale_price: i64,
    #[ts(type = "number | null")]
    pub new_price: Option<i64>,
    /// Изменение в сотых долях процента: −2000 = −20 %.
    #[ts(type = "number | null")]
    pub change_bp: Option<i64>,
}

/// Пересчёт сервера: сумма до целых тенге и процент изменения.
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct RevaluePrice {
    #[ts(type = "number")]
    pub new_price: i64,
    #[ts(type = "number | null")]
    pub change_bp: Option<i64>,
}

/// Строка «Истории» документа (журнал аудита без автосохранений).
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct HistoryEntry {
    pub at: String,
    /// `create` / `post` / `unpost` / `delete` / `print`.
    pub action: String,
    pub author: String,
    /// `pin` / `badge` / `none`.
    pub confirmed_by: String,
    pub comment: Option<String>,
    /// Сколько этикеток напечатано — у `print`; в «Комментарии» показывается «5 пар» (макет ReceiptDone).
    pub labels: Option<i32>,
    /// На какой принтер — у `print`; окно печати системы принтер не сообщает, тогда пусто.
    pub printer: Option<String>,
}

/// Этикетка варианта (ТЗ 10.4, ADR-0025). `old_price` — «было» переоценки (только уценка, ADR-0023).
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct LabelItem {
    pub sku_id: Uuid,
    pub product_id: Uuid,
    pub color: Option<String>,
    /// `winter` / `demi` / `summer` / `all`.
    pub season: String,
    /// Размеры товара по сетке; `in_stock` — есть ли на складе («Размеры в наличии»).
    pub sizes: Vec<LabelSize>,
    pub name: String,
    pub article: String,
    /// Заводской артикул (ADR-0083); пусто — не указан.
    pub factory_article: Option<String>,
    pub size_label: Option<String>,
    pub barcode: Option<String>,
    pub location_code: Option<String>,
    pub material: Option<String>,
    pub brand: Option<String>,
    #[ts(type = "number")]
    pub price: i64,
    #[ts(type = "number | null")]
    pub old_price: Option<i64>,
    pub qty: i32,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct LabelSize {
    pub label: String,
    pub in_stock: bool,
}

/// Поля этикетки вида, запомненные для магазина (ADR-0025 п. 5): `kind` — `classic`, `bigPrice`, `box`, `promo`,
/// `showcase`, `shop`, `compact`, `mini`; `fields` — `shop`, `name`, `sku`, `factory`, `color`, `mat`, `maker`, `season`,
/// `size`, `price`, `range`, `place`, `code`.
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct LabelFields {
    pub kind: String,
    pub fields: Vec<String>,
}

/// Отметка «этикетки напечатаны» и сколько напечатано.
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct LabelsPrinted {
    pub count: i32,
    /// Принтер этикеток компьютера; печать через окно системы — нет.
    #[serde(default)]
    pub printer: Option<String>,
}

/// Фильтры списка документов (панель «воронки», ТЗ 9.4). Пусто — без фильтра.
#[derive(Debug, Clone, Default, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct DocumentFilter {
    /// Период, `ГГГГ-ММ-ДД`.
    pub from: Option<String>,
    pub to: Option<String>,
    /// `draft` / `posted`.
    #[serde(default)]
    #[ts(type = "string | null")]
    pub status: Many<String>,
    #[serde(default)]
    #[ts(type = "string | null")]
    pub supplier_id: Many<Uuid>,
    /// `printed` / `not_printed`.
    pub labels: Option<String>,
    /// `manual` / `excel` / `photo_ai`.
    #[serde(default)]
    #[ts(type = "string | null")]
    pub source: Many<String>,
    #[serde(default)]
    #[ts(type = "string | null")]
    pub author_id: Many<Uuid>,
    #[serde(default)]
    #[ts(type = "string | null")]
    pub reason_id: Many<Uuid>,
    /// Списание: `with` — с фото дефекта, `without` — без фото.
    pub photos: Option<String>,
    /// Номер, поставщик, товар, артикул, причина, комментарий.
    pub q: Option<String>,
    /// Сколько строк уже получено: список приходит порциями, новые сверху (замечание 1012).
    pub offset: Option<i32>,
}

/// Количество в одной единице: «64 пары · 12 шт» (ТЗ 7.7: разные единицы — раздельно).
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct QtyByUnit {
    pub unit_code: String,
    pub qty: i32,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct PersonRef {
    pub id: Uuid,
    pub name: String,
}

/// Список документов с итогами по найденному: «Найдено: 6 приходов · 64 пары · сумма закупа 1 051 000 ₸».
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct DocumentList {
    /// Очередная порция; остальные — запросом с `offset`.
    pub rows: Vec<DocumentSummary>,
    /// Найдено всего; итоги ниже — по всем найденным.
    pub count: i32,
    /// Количество — только проведённых (замечание 121 к b1.6).
    pub qty: Vec<QtyByUnit>,
    /// Сумма закупа (приход) или себестоимость (списание) проведённых; без права — пусто.
    #[ts(type = "number | null")]
    pub total_cost: Option<i64>,
    /// Найдено черновиков и их сумма закупа / расчёт себестоимости — отдельной цифрой (замечание 121 к b1.6).
    pub draft_count: i32,
    #[ts(type = "number | null")]
    pub draft_cost: Option<i64>,
    #[ts(type = "number")]
    pub total_sale: i64,
    /// Переоценка: изменение в ценах продажи.
    #[ts(type = "number | null")]
    pub total_change: Option<i64>,
    /// Авторы документов этого вида — для фильтра «Автор».
    pub authors: Vec<PersonRef>,
}

/// Диапазон размеров нового товара по умолчанию — из прошлого прихода этого типа (ТЗ 9.4).
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct SizeRange {
    pub from_id: Uuid,
    pub to_id: Uuid,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct AttributeInput {
    pub name: String,
    pub value: String,
}

/// Фильтры списка поставщиков (макет Suppliers, ADR-0016). Пусто — без фильтра.
#[derive(Debug, Clone, Default, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct SupplierFilter {
    /// Название, БИН, контакт, телефон.
    pub q: Option<String>,
    #[serde(default)]
    #[ts(type = "string | null")]
    pub city: Many<String>,
    /// `year` — были приходы за 12 месяцев, `none` — не было.
    pub receipts: Option<String>,
}

/// Строка списка поставщиков: реквизиты и приходы по магазину (только проведённые).
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct SupplierRow {
    pub supplier: crate::catalog::SupplierView,
    /// Проведённых приходов всего.
    pub receipts: i32,
    /// Закуп за последние 12 месяцев; без права видеть себестоимость — пусто.
    #[ts(type = "number | null")]
    pub year_cost: Option<i64>,
    /// Дата последнего проведённого прихода, `ГГГГ-ММ-ДД`.
    pub last_receipt: Option<String>,
    /// Остаток его товара в магазине — по партиям его приходов.
    pub stock_qty: i32,
    /// Сколько продано из поступившего, в целых процентах; приходов не было — пусто.
    pub sold_percent: Option<i32>,
}

/// «Найдено: 4 поставщика · закуп за год 4 812 000 ₸».
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct SupplierList {
    pub rows: Vec<SupplierRow>,
    pub count: i32,
    #[ts(type = "number | null")]
    pub year_cost: Option<i64>,
    /// Города поставщиков для фильтра.
    pub cities: Vec<String>,
}

/// Фильтры списка мест (макет Places, ADR-0016). Пусто — без фильтра.
#[derive(Debug, Clone, Default, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct PlaceFilter {
    /// Код места или описание.
    pub q: Option<String>,
    #[serde(default)]
    #[ts(type = "string | null")]
    pub zone_id: Many<Uuid>,
    /// `with` — с товаром, `empty` — пустые, `unused` — убранные из работы (без него их нет в списке).
    #[serde(default)]
    #[ts(type = "string | null")]
    pub goods: Many<String>,
    /// `stale` — не проверялись больше 30 дней, `never` — ни разу.
    #[serde(default)]
    #[ts(type = "string | null")]
    pub counted: Many<String>,
}

/// Строка списка мест: место, зона и что на нём лежит (остаток товара, у которого это место).
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct PlaceRow {
    pub place: crate::catalog::LocationView,
    pub zone_id: Uuid,
    pub zone_letter: String,
    pub zone_name: String,
    /// Разных товаров с остатком.
    pub products: i32,
    pub qty: i32,
    /// Остаток на месте в ценах продажи.
    #[ts(type = "number")]
    pub amount: i64,
}

/// «Мест: 21 · с товаром 9 · пустых 12».
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct PlaceList {
    pub rows: Vec<PlaceRow>,
    pub count: i32,
    pub with_goods: i32,
    pub empty: i32,
}

/// Товар на месте: «Ботильоны замша, чёрные · арт. 3712 · 36, 38, 39 · 3».
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct PlaceGoods {
    pub product_id: Uuid,
    pub name: String,
    pub article: String,
    pub sizes: Vec<String>,
    pub qty: i32,
}

/// Фильтры списка товаров (макет Products, ADR-0026). Пусто — без фильтра.
#[derive(Debug, Clone, Default, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct ProductFilter {
    /// Название, артикул или штрихкод любого размера.
    pub q: Option<String>,
    /// `in` — в наличии (по умолчанию в интерфейсе), `low` — заканчивается (1–2), `out` — нет в наличии.
    #[serde(default)]
    #[ts(type = "string | null")]
    pub stock: Many<String>,
    /// Категория — все её типы; тип — только он (ADR-0026 п. 1); выбраны и те и другие — подходит любое.
    #[serde(default)]
    #[ts(type = "string | null")]
    pub category_id: Many<Uuid>,
    #[serde(default)]
    #[ts(type = "string | null")]
    pub type_id: Many<Uuid>,
    /// `winter` / `demi` / `summer` / `all`.
    #[serde(default)]
    #[ts(type = "string | null")]
    pub season: Many<String>,
    /// Пол: `female` / `male` / `unisex` / `kids` (замечание 309).
    #[serde(default)]
    #[ts(type = "string | null")]
    pub gender: Many<String>,
    /// «37;38» — товары, где есть любой из них; количество и сумма — только по ним
    /// (замечание 49 к b1.2).
    #[serde(default)]
    #[ts(type = "string | null")]
    pub size: Many<String>,
    #[serde(default)]
    #[ts(type = "string | null")]
    pub supplier_id: Many<Uuid>,
    /// Цена продажи от и до, в тиынах.
    #[ts(type = "number | null")]
    pub price_from: Option<i64>,
    #[ts(type = "number | null")]
    pub price_to: Option<i64>,
    /// Без продаж не меньше N дней: 30, 60, 90 (ADR-0026 п. 5).
    pub idle_days: Option<i32>,
}

/// Размер товара в списке: «36 ×2»; `qty` = 0 — нет в наличии (серым, зачёркнуто).
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct ProductSizeQty {
    pub sku_id: Uuid,
    /// Пусто — товар без размера.
    pub label: Option<String>,
    pub qty: i32,
}

/// Строка списка товаров: «Ботильоны замша, чёрные · Ботильоны · 3712 · О/В · 36 37 38 39 · 1 · 22 000 ₸».
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct ProductRow {
    pub product_id: Uuid,
    pub name: String,
    pub article: String,
    /// Заводской артикул (ADR-0083); пусто — не указан.
    pub factory_article: Option<String>,
    pub category: String,
    pub product_type: String,
    pub season: String,
    /// Пол товара; пусто — не указан (замечание 309).
    pub gender: String,
    pub unit_code: String,
    pub photo_file_id: Option<Uuid>,
    pub sizes: Vec<ProductSizeQty>,
    pub qty: i32,
    #[ts(type = "number")]
    pub price: i64,
    /// Остаток в ценах продажи: `qty × price`.
    #[ts(type = "number")]
    pub amount: i64,
    /// Места размеров в наличии, а без остатка — место из карточки (ADR-0026 п. 2).
    pub places: Vec<String>,
    pub brand: Option<String>,
    pub supplier: Option<String>,
    /// Продано за 30 дней за вычетом возвратов.
    pub sold_30: i32,
    /// Дней без продаж: от последней продажи, а без продаж — от первого прихода.
    pub idle_days: Option<i32>,
    /// Закупочная цена последней партии; без права или «закупка не указана» — пусто.
    #[ts(type = "number | null")]
    pub last_cost: Option<i64>,
    /// Наценка к ней в сотых долях процента.
    #[ts(type = "number | null")]
    pub markup_bp: Option<i64>,
}

/// Список товаров с итогами: «Найдено: 248 товаров · 612 пар · на 12 240 000 ₸».
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct ProductList {
    pub rows: Vec<ProductRow>,
    pub count: i32,
    pub qty: Vec<QtyByUnit>,
    #[ts(type = "number")]
    pub amount: i64,
    /// Размеры для фильтра «Размер» — у товаров магазина, по порядку сетки.
    pub sizes: Vec<String>,
}

/// Размер в карточке товара: штрихкод, остаток, «Продано за 30 дн.», можно ли убрать (ADR-0027 п. 2).
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct ProductSizeView {
    pub sku_id: Uuid,
    pub size_value_id: Option<Uuid>,
    pub label: Option<String>,
    pub barcode: Option<String>,
    pub qty: i32,
    pub sold_30: i32,
    /// Отложено для заказов онлайн: остаток ещё на складе, но не свободен.
    pub reserved: i32,
    /// Без движений — размер можно убрать в правке.
    pub removable: bool,
    /// Место этого размера — меняется в таблице «Размеры» карточки (ADR-0036 п. 7).
    pub location_id: Option<Uuid>,
}

/// Партия закупа товара (по праву): «приход № 11 — 12 500 ₸ × 8 пар».
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct ProductBatchView {
    pub doc_id: Uuid,
    pub number: i32,
    #[ts(type = "number")]
    pub unit_cost: i64,
    pub qty: i32,
    /// `false` — «закупка не указана» (приход из Excel, ADR-0028 п. 4).
    pub cost_known: bool,
}

/// Событие истории товара (макет Product): `kind` — `receipt`, `writeoff`, `revalue`, `price`, `created`,
/// `edited`, `unpost`; документ — со ссылкой.
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct ProductEvent {
    pub at: String,
    pub kind: String,
    /// «Приход», «Списание», «Изменение цены», «Создание товара» …
    pub title: String,
    pub doc_id: Option<Uuid>,
    /// `receipt` / `writeoff` / `revalue`.
    pub doc_type: Option<String>,
    /// «Приход № 11».
    pub document: Option<String>,
    /// «38», «36–39»; пусто — «—».
    pub sizes: String,
    pub qty: Option<i32>,
    pub author: String,
    /// «добавлен размер»; причина списания — в `title` («Списание · Брак»).
    pub comment: Option<String>,
    /// Изменение цены: «24 000 → 22 000 ₸».
    #[ts(type = "number | null")]
    pub old_price: Option<i64>,
    #[ts(type = "number | null")]
    pub new_price: Option<i64>,
}

/// Карточка товара для экрана (макет Product, ADR-0027): данные каталога, остатки по размерам, закупочная
/// и наценка (по праву), последние события истории.
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct ProductScreen {
    pub card: crate::catalog::ProductCard,
    pub sizes: Vec<ProductSizeView>,
    /// «36–40».
    pub sizes_text: String,
    pub qty: i32,
    #[ts(type = "number")]
    pub amount: i64,
    pub in_stock: bool,
    pub places: Vec<String>,
    /// Последняя закупочная цена и наценка — только с правом видеть закупочную.
    #[ts(type = "number | null")]
    pub last_cost: Option<i64>,
    #[ts(type = "number | null")]
    pub markup: Option<i64>,
    #[ts(type = "number | null")]
    pub markup_bp: Option<i64>,
    /// Последняя партия без закупочной цены — «закупка не указана», наценки нет (ADR-0028 п. 4).
    pub cost_unknown: bool,
    /// Средняя себестоимость остатка — отдельной строкой (замечание 7 к b1.2); без права или без остатка — пусто.
    #[ts(type = "number | null")]
    pub avg_cost: Option<i64>,
    pub batches: Vec<ProductBatchView>,
    pub history: Vec<ProductEvent>,
    pub history_count: i32,
    /// Расхождения частичной инвентаризации, которые ждут решения («На проверке»).
    pub reviews: Vec<crate::inventory::InventoryReviewRow>,
}

/// Правка карточки товара (ADR-0027). Смена цены продажи — с подтверждением PIN или бейджем.
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct ProductEditInput {
    pub version: i32,
    pub name: String,
    pub article: String,
    /// Заводской артикул (ADR-0083); пустая строка — не указан, `null` — не менять.
    pub factory_article: Option<String>,
    pub category_id: Uuid,
    pub type_name: String,
    /// Единица — меняет только владелец; пусто — как есть.
    pub unit_code: Option<String>,
    pub gender: String,
    pub season: String,
    pub color: Option<String>,
    pub material: Option<String>,
    pub brand: Option<String>,
    pub country: Option<String>,
    pub attributes: Vec<crate::catalog::ProductAttribute>,
    pub description: Option<String>,
    pub photo_file_ids: Vec<Uuid>,
    /// Новые размеры (значения шкалы).
    pub add_sizes: Vec<Uuid>,
    /// Размеры, которые убирают (только без движений).
    pub remove_skus: Vec<Uuid>,
    #[ts(type = "number")]
    pub sale_price: i64,
    pub location_id: Option<Uuid>,
    pub confirmation: Option<Confirmation>,
}

/// Файл для загрузки прихода из Excel (ADR-0028): заголовки, поле программы для каждого столбца (узнано по
/// заголовку; `None` — не узнан) и строки как в файле. `first_line` — номер первой строки данных в файле.
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct ImportFile {
    pub file_name: String,
    pub headers: Vec<String>,
    /// Поле программы: `article`, `factory`, `name`, `category`, `type`, `gender`, `season`, `color`, `brand`, `material`,
    /// `country`, `sizes`, `cost`, `price`, `barcode`; `attr` — своя характеристика (заголовок — название),
    /// `skip` — пропустить; `None` — не узнан. Сопоставление, запомненное магазином, учтено (ADR-0028 п. 11).
    pub columns: Vec<Option<String>>,
    pub rows: Vec<Vec<String>>,
    pub first_line: i32,
}

/// Строка файла по полям программы; пусто — `""`. `line` — номер строки в файле.
#[derive(Debug, Clone, Default, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct ImportRowInput {
    pub line: i32,
    /// Артикул магазина; пусто — назначит программа.
    pub article: String,
    /// Заводской артикул: по нему ищется уже заведённый товар (ADR-0083).
    #[serde(default)]
    pub factory_article: String,
    /// Ответ на «Похожий товар уже есть»: `new` — новая карточка, id товара — добавить к нему; пусто — не отвечено.
    #[serde(default)]
    pub choice: String,
    pub name: String,
    pub category: String,
    pub product_type: String,
    pub gender: String,
    pub season: String,
    pub color: String,
    pub brand: String,
    #[serde(default)]
    pub material: String,
    #[serde(default)]
    pub country: String,
    /// Свои характеристики: заголовок столбца → значение ячейки (ADR-0028 п. 10).
    #[serde(default)]
    pub attributes: Vec<AttributeInput>,
    pub sizes: String,
    pub cost: String,
    pub price: String,
    pub barcode: String,
}

/// Чем отличается товар из базы от того, что принимают: характеристика и оба значения (пусто — не указано).
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct TraitDiff {
    pub name: String,
    pub card: String,
    pub incoming: String,
}

/// Товар с тем же заводским артикулом (ADR-0083): по фото и характеристикам решают, тот ли это товар.
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct SimilarProduct {
    pub product_id: Uuid,
    pub name: String,
    pub article: String,
    pub factory_article: Option<String>,
    pub photo_file_id: Option<Uuid>,
    pub color: Option<String>,
    pub material: Option<String>,
    pub qty: i32,
    pub unit_code: String,
    #[ts(type = "number")]
    pub sale_price: i64,
    /// Заведён в этой же приёмке и ещё не проведён.
    pub in_this_receipt: bool,
    /// Пусто — совпали все характеристики.
    pub differs: Vec<TraitDiff>,
}

/// Товар, который принимают, — для поиска похожих.
#[derive(Debug, Clone, Default, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct SimilarInput {
    pub factory_article: String,
    pub name: String,
    pub category_id: Option<Uuid>,
    pub type_name: String,
    pub gender: String,
    pub season: String,
    pub color: String,
    pub brand: String,
    pub material: String,
    pub country: String,
    pub attributes: Vec<AttributeInput>,
    /// Сам этот товар, если он уже заведён в черновике.
    pub except: Option<Uuid>,
}

/// Выбор в окне сопоставления: заголовок файла → поле программы, `attr` или `skip` (ADR-0028 п. 11).
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct ImportColumn {
    pub header: String,
    pub field: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct ImportCheckInput {
    pub rows: Vec<ImportRowInput>,
}

/// Проверенная строка: как программа её поняла, статус и первая ошибка (поле для исправления на экране).
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct ImportRowView {
    pub line: i32,
    pub article: String,
    pub factory_article: String,
    pub name: String,
    /// «36 · 36,5 · 37 ×2»; не разобралось — как в файле.
    pub sizes_text: String,
    pub qty: i32,
    #[ts(type = "number | null")]
    pub cost: Option<i64>,
    #[ts(type = "number | null")]
    pub price: Option<i64>,
    /// `new` — новый товар, `found` — количество добавится к товару из базы, `choice` — нужен выбор из `similar`,
    /// `error` — не загрузится.
    pub status: String,
    /// Товары с тем же заводским артикулом (ADR-0083).
    pub similar: Vec<SimilarProduct>,
    pub error: Option<String>,
    /// Поле, которое исправить: `article`, `name`, `category`, `sizes`, `cost`, `price`, `barcode`.
    pub error_field: Option<String>,
    /// Все ошибки строки по порядку столбцов — полностью, без «…» (замечание 216 к b1.7).
    pub errors: Vec<String>,
    /// Жёлтое предупреждение: другое название в каталоге, цена ниже закупочной.
    pub warning: Option<String>,
    /// Дубль артикула: номер строки, с которой объединить.
    pub duplicate_of: Option<i32>,
}

/// Итог проверки: «258 готовы (200 новых, 58 из базы) · 3 с ошибками».
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct ImportCheck {
    pub rows: Vec<ImportRowView>,
    pub ready: i32,
    pub errors: i32,
    /// Строки, где нужно выбрать: добавить к товару из базы или создать новый.
    pub choices: i32,
    pub new_count: i32,
    pub found_count: i32,
    /// Пар (штук) в готовых строках.
    pub qty: i32,
}

/// «Добавить N строк в приход»: строки с ошибками пропускаются.
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct ImportApplyInput {
    pub version: i32,
    pub file_name: String,
    pub rows: Vec<ImportRowInput>,
    /// Сопоставление столбцов этого файла — магазин его запоминает.
    #[serde(default)]
    pub columns: Vec<ImportColumn>,
}

/// Строки прихода по фото накладной проверены сотрудником — подсветка снимается (ADR-0069).
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct CheckedLines {
    pub sku_ids: Vec<Uuid>,
}

/// Место размера в карточке товара или у выбранных товаров (ADR-0036 п. 7); `None` — без места.
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct SizeLocationInput {
    pub location_id: Option<Uuid>,
}

/// «Указать место» у выбранных в списке товаров — всем их размерам.
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct ProductsLocationInput {
    pub product_ids: Vec<Uuid>,
    pub location_id: Option<Uuid>,
}

/// Наценка в окне товара — считает сервер (ТЗ §12.2; замечание 227): сумма и проценты в сотых долях.
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct MarkupInput {
    #[ts(type = "number")]
    pub unit_cost: i64,
    #[ts(type = "number")]
    pub sale_price: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct MarkupView {
    #[ts(type = "number")]
    pub sum: i64,
    #[ts(type = "number | null")]
    pub bp: Option<i64>,
}

/// Выбранные строки списка — их итоги считает сервер (замечание 227).
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct SelectionInput {
    pub ids: Vec<Uuid>,
}

/// Итоги выбранных документов: проведённые — количество и суммы, черновики — числом и суммой отдельно (как итог
/// списка, замечания 180, 247).
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct DocumentTotals {
    pub count: i32,
    pub draft_count: i32,
    pub qty: Vec<QtyByUnit>,
    #[ts(type = "number | null")]
    pub total_cost: Option<i64>,
    #[ts(type = "number | null")]
    pub draft_cost: Option<i64>,
    #[ts(type = "number")]
    pub total_sale: i64,
    #[ts(type = "number")]
    pub total_change: i64,
    /// Все выбранные, с черновиками, — для строки «Выбрано».
    pub all_qty: Vec<QtyByUnit>,
    #[ts(type = "number | null")]
    pub all_cost: Option<i64>,
    #[ts(type = "number")]
    pub all_change: i64,
}

/// Итоги выбранных товаров: количество по единицам и сумма в ценах продажи.
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct ProductTotals {
    pub count: i32,
    pub qty: Vec<QtyByUnit>,
    #[ts(type = "number")]
    pub amount: i64,
}
