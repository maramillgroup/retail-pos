//! API кассы (ТЗ §9.1, §6.6; ADR-0038): смена, сотрудники на смене, чек продажи и возврата, внесение и изъятие,
//! закрытие смены. Все расчёты — на сервере; суммы — в тиынах.

use serde::{Deserialize, Serialize};
use ts_rs::TS;
use uuid::Uuid;

use crate::Many;
use crate::api::Confirmation;

/// Касса сейчас: открытая смена этого компьютера или её нет; размен с прошлой смены — подстановкой.
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct PosState {
    pub shift: Option<ShiftView>,
    pub staff: Vec<StaffOnShift>,
    pub held: Vec<CheckSummary>,
    /// «Размен на завтра» прошлой смены этой кассы — подстановка в «Наличные на начало».
    #[ts(type = "number | null")]
    pub cash_suggested: Option<i64>,
    /// Номер идущей полной инвентаризации: продажи остановлены до её проведения (ADR-0052).
    pub inventory: Option<i32>,
    /// Смены, открытые на других компьютерах магазина: их можно продолжить здесь (ADR-0082). Пусто, если здесь смена есть.
    pub elsewhere: Vec<OtherShift>,
    /// Этот компьютер без связи: продолжить чужую смену нельзя, свою открыть можно.
    pub offline: bool,
    /// Общие продажи (ADR-0080): продавца не выбирают.
    pub shared_sales: bool,
}

/// «На смене» (ADR-0128): кто сейчас на смене во всём магазине.
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct DutyState {
    pub people: Vec<DutyPerson>,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct DutyPerson {
    pub user_id: Uuid,
    pub name: String,
    pub role_name: String,
    pub started_at: String,
    /// Числится в кассе этого устройства.
    pub in_till: bool,
    /// Последний в кассе этого устройства: «Закончить» ведёт к её закрытию.
    pub closes_till: bool,
}

/// Смена, открытая на другом компьютере; суммы — по чекам, которые он успел передать.
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct OtherShift {
    pub shift: ShiftView,
    pub device_id: Uuid,
    pub computer: String,
    pub staff: Vec<String>,
    /// Они же — кодами: свою смену сотрудник узнаёт до открытия новой (замечание 1054).
    pub staff_ids: Vec<Uuid>,
    /// Когда компьютер последний раз был на связи; нет — неизвестно.
    pub seen_at: Option<String>,
    pub online: bool,
}

/// «Продолжить смену» на этом компьютере: пересчитанные наличные и подтверждение, как при открытии смены (ADR-0082).
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct TakeShiftInput {
    pub shift_id: Uuid,
    /// Компьютер, на котором смена открыта сейчас.
    pub device_id: Uuid,
    #[ts(type = "number")]
    pub cash_counted: i64,
    #[serde(default)]
    pub confirmation: Option<Confirmation>,
}

/// Компьютер, на котором смена была раньше: часть его чеков могла ещё не прийти.
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct WaitingComputer {
    pub computer: String,
    pub seen_at: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct ShiftView {
    pub id: Uuid,
    pub number: i32,
    pub opened_at: String,
    pub opened_by: String,
    pub status: String,
    /// Вчерашняя и не закрыта: сначала её закрывают с пересчётом наличных (ADR-0129).
    pub overdue: bool,
    #[ts(type = "number")]
    pub cash_start: i64,
    /// Наличные в кассе сейчас (расчёт сервера).
    #[ts(type = "number")]
    pub cash_now: i64,
    pub sales_count: i32,
    #[ts(type = "number")]
    pub sales_total: i64,
    #[ts(type = "number")]
    pub returns_total: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct StaffOnShift {
    pub user_id: Uuid,
    pub name: String,
    pub role_name: String,
    pub started_at: String,
}

/// Открытие смены; вошедший — на смене сразу. Наличные на начало не вводят: это остаток, с которым закрыта прошлая смена
/// этой кассы (ADR-0113); число присылает только прежняя версия программы.
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct OpenShiftInput {
    #[serde(default)]
    #[ts(type = "number | null")]
    pub cash_start: Option<i64>,
    /// Другие сотрудники — бейджем или PIN в окне открытия смены (макет RMK; ADR-0041).
    #[serde(default)]
    pub staff: Vec<Confirmation>,
    /// Если магазин подтверждает открытие и закрытие смены («PIN и защита», ADR-0068).
    #[serde(default)]
    pub confirmation: Option<Confirmation>,
}

/// «Удаление товара из чека» с подтверждением («PIN и защита», ADR-0068) — запись в журнал действий.
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct RemoveLineInput {
    pub check_id: Uuid,
    pub sku_id: Uuid,
    pub qty: i32,
    pub confirmation: Confirmation,
}

/// Удалить отложенный чек: с подтверждением, если магазин подтверждает удаление товара из чека (замечание 618).
#[derive(Debug, Clone, Default, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct DeleteHeldInput {
    #[serde(default)]
    pub confirmation: Option<Confirmation>,
}

/// Кто это: бейдж или PIN сотрудника → имя (окно открытия смены, бейдж в поле скана — продавец; ADR-0041).
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct StaffPerson {
    pub user_id: Uuid,
    pub name: String,
    pub role_name: String,
}

/// Связанный чек: возврат по чеку продажи (окно чека, замечание 287).
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct LinkedCheck {
    pub id: Uuid,
    pub number: Option<i32>,
    pub at: String,
    #[ts(type = "number")]
    pub total: i64,
}

/// «Отметить сотрудника» на смене и «Окончание работы»: бейдж или PIN сотрудника. На смену без подтверждения отмечается
/// сам вошедший (ADR-0113).
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct StaffInput {
    #[serde(default)]
    pub confirmation: Option<Confirmation>,
}

/// Строка корзины: размер, количество, ручная скидка на строку (с PIN, ADR-0038 п. 5).
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct CartLineInput {
    pub sku_id: Uuid,
    pub qty: i32,
    #[serde(default)]
    #[ts(type = "number")]
    pub discount: i64,
    /// Ручная скидка процентом, сотые доли процента (1000 = 10 %); сумму считает сервер — вместо `discount`
    /// (замечание 278).
    #[serde(default)]
    #[ts(optional, type = "number | null")]
    pub discount_bp: Option<i64>,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct QuoteInput {
    pub lines: Vec<CartLineInput>,
    /// Окно оплаты: получено наличными — сервер считает сдачу.
    #[serde(default)]
    #[ts(type = "number | null")]
    pub cash_given: Option<i64>,
    /// Смешанная оплата: наличная часть — сервер считает остаток картой.
    #[serde(default)]
    #[ts(type = "number | null")]
    pub cash_part: Option<i64>,
    /// Покупатель чека: от него зависят персональные скидки.
    #[serde(default)]
    pub customer_id: Option<Uuid>,
    /// Применить скидку ко дню рождения.
    #[serde(default)]
    pub birthday: bool,
    /// Заказ онлайн, который выдают этим чеком (ADR-0072).
    #[serde(default)]
    pub order_id: Option<Uuid>,
    /// Какой чек набирают: по нему сервер находит уже подтверждённые скидки.
    #[serde(default)]
    pub check_id: Option<Uuid>,
}

/// Строка корзины после расчёта сервера.
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct CartLineView {
    pub sku_id: Uuid,
    pub product_id: Uuid,
    pub name: String,
    pub article: String,
    /// Заводской артикул — когда указан (ADR-0083).
    pub factory_article: Option<String>,
    pub size_label: Option<String>,
    pub barcode: Option<String>,
    pub qty: i32,
    #[ts(type = "number")]
    pub price: i64,
    #[ts(type = "number")]
    pub discount: i64,
    /// Откуда скидка: `promo`, `birthday`, `manual`; без скидки — пусто.
    pub discount_kind: Option<String>,
    pub promo_name: Option<String>,
    #[ts(type = "number")]
    pub amount: i64,
    /// Единица товара: `pair`, `pcs`, `set` — «последняя пара» или «последняя штука» (замечание 513).
    pub unit_code: String,
    /// Свободный остаток сейчас — «последняя пара», «ещё 2», «нет на складе».
    pub stock: i32,
    /// Отложено для заказов онлайн — в `stock` не входит.
    pub reserved: i32,
    /// Ручная скидка, которую просят на строку; больше неё акция — действует акция.
    #[ts(type = "number")]
    pub manual: i64,
    /// Предел скидки, с которым она разрешена, сотые доли процента: касса сравнивает его с пределами сотрудников.
    #[serde(default)]
    pub manual_bp: i32,
    /// Ручная скидка строки ждёт подтверждения: его спрашивают один раз на весь чек, перед оплатой (ADR-0142).
    #[serde(default)]
    pub confirm: bool,
    /// Товар оплаченного заказа: деньги уже получены, ручная скидка не действует (замечание 552).
    pub prepaid: bool,
}

/// Скидка ко дню рождения (ТЗ §7.5): действующая акция и проверки — в кассе они показываются галочками.
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct BirthdayOffer {
    pub promo_id: Uuid,
    pub name: String,
    #[ts(type = "number")]
    pub percent_bp: i64,
    pub window_days: i16,
    pub signup_days: i16,
    /// Покупатель выбран; без него остальные проверки не пройдены.
    pub customer: bool,
    /// Сегодня не дальше `window_days` от дня рождения.
    pub in_window: bool,
    /// В базе не меньше `signup_days` дней.
    pub signed_up: bool,
    /// К этому дню рождения скидки ещё не было.
    pub unused: bool,
    /// Все проверки пройдены.
    pub available: bool,
    /// Нажато «Применить», и проверки пройдены.
    pub applied: bool,
}

/// Акция в чеке и сколько она дала.
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct QuotePromo {
    pub id: Uuid,
    pub name: String,
    #[ts(type = "number")]
    pub discount: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct QuoteView {
    pub lines: Vec<CartLineView>,
    /// Применённые акции: «Осенние ботильоны −10%».
    pub promos: Vec<QuotePromo>,
    pub birthday: Option<BirthdayOffer>,
    /// Выдаваемый заказ онлайн.
    pub order: Option<CheckOrder>,
    #[ts(type = "number")]
    pub subtotal: i64,
    #[ts(type = "number")]
    pub discount_total: i64,
    #[ts(type = "number")]
    pub total: i64,
    /// Размеров не хватает — «Нет на складе: … Продать всё равно?» с PIN (ADR-0038 п. 8).
    pub shortages: Vec<Shortage>,
    /// Сдача с полученного (`cash_given`) — `null`, если получено меньше.
    #[ts(type = "number | null")]
    pub change: Option<i64>,
    /// Смешанная оплата: остаток картой после наличной части.
    #[ts(type = "number | null")]
    pub card_rest: Option<i64>,
    /// К оплате сейчас: итог без заказа онлайн, за который деньги уже получены безналично.
    #[ts(type = "number")]
    pub due: i64,
    /// Сколько провести на терминале банка: картой без уже оплаченного заказа (замечание 526).
    #[ts(type = "number")]
    pub terminal: i64,
}

/// № фискального чека внешней кассы — после оплаты (ADR-0038 п. 6).
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct FiscalInput {
    pub fiscal_number: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct Shortage {
    pub sku_id: Uuid,
    pub name: String,
    pub size_label: Option<String>,
    pub have: i32,
    pub need: i32,
    /// Отложено для заказов онлайн — поэтому свободно меньше, чем на складе.
    pub reserved: i32,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct PaymentInput {
    /// `cash` или `card`; смешанная оплата — две строки.
    pub method: String,
    #[ts(type = "number")]
    pub amount: i64,
    #[ts(type = "number | null")]
    pub cash_given: Option<i64>,
}

/// Подтверждение до применения (замечания 424, 434): бейдж или PIN-код проверяет сервер, пока открыто окно. Действует
/// только на этот чек и показанные товары: у скидки — не больше подтверждённой суммы, без остатка — то же количество.
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct ApproveInput {
    pub check_id: Uuid,
    /// `discount` — ручная скидка, `no_stock` — продажа без остатка.
    pub kind: String,
    pub lines: Vec<CartLineInput>,
    pub confirmation: Confirmation,
    #[serde(default)]
    pub order_id: Option<Uuid>,
}

/// Чек продажи. `id` создаёт компьютер кассы: повторная отправка того же чека не создаёт второй (ADR-0038 п. 2).
/// `hold` — «Покупатель пошёл примерять…»: чек отложен, без оплаты и без списания.
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct CheckInput {
    pub id: Uuid,
    pub seller_id: Option<Uuid>,
    pub lines: Vec<CartLineInput>,
    #[serde(default)]
    pub payments: Vec<PaymentInput>,
    #[serde(default)]
    pub hold: bool,
    /// Ручная скидка — PIN сотрудника с правом «ручная скидка», если она не подтверждена заранее (`ApproveInput`).
    pub discount_confirmation: Option<Confirmation>,
    /// Продажа без остатка — PIN сотрудника с правом «Продажа без остатка», если она не подтверждена заранее.
    pub no_stock_confirmation: Option<Confirmation>,
    /// Без модуля ККМ — № фискального чека внешней кассы, необязательно (ADR-0038 п. 6).
    pub fiscal_number: Option<String>,
    /// Кто и когда набрал отложенный чек, если его отправляет другой сотрудник или программу открыли заново (ADR-0061).
    /// Только для `hold`; пусто — вошедший и сейчас.
    pub typed_by: Option<Uuid>,
    pub typed_at: Option<String>,
    /// Покупатель (ТЗ §9.1; ADR-0066). Удалённый или неизвестный продаже не мешает — чек будет без покупателя.
    #[serde(default)]
    pub customer_id: Option<Uuid>,
    /// Применить скидку ко дню рождения.
    #[serde(default)]
    pub birthday: bool,
    /// Заказ онлайн, который выдают этим чеком (ADR-0072).
    #[serde(default)]
    pub order_id: Option<Uuid>,
    /// Продолжен отложенный чек: если его уже продолжили на другом устройстве, продажа не проводится (ADR-0141).
    #[serde(default)]
    pub resumed: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct CheckLineView {
    pub id: Uuid,
    pub sku_id: Uuid,
    pub product_id: Uuid,
    pub name: String,
    pub article: String,
    /// Заводской артикул — когда указан (ADR-0083).
    pub factory_article: Option<String>,
    pub size_label: Option<String>,
    pub barcode: Option<String>,
    pub qty: i32,
    #[ts(type = "number")]
    pub price: i64,
    #[ts(type = "number")]
    pub discount: i64,
    /// Откуда скидка: `promo`, `birthday`, `manual`; без скидки — пусто.
    pub discount_kind: Option<String>,
    pub promo_name: Option<String>,
    #[ts(type = "number")]
    pub amount: i64,
    /// Уже возвращено по строке продажи.
    pub returned_qty: i32,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct PaymentView {
    pub method: String,
    #[ts(type = "number")]
    pub amount: i64,
    #[ts(type = "number | null")]
    pub cash_given: Option<i64>,
    #[ts(type = "number | null")]
    pub change: Option<i64>,
}

/// Покупатель чека.
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct CheckCustomer {
    pub id: Uuid,
    /// Имя и фамилия; пусто — данные покупателя удалены.
    pub name: Option<String>,
}

/// Заказ онлайн, который выдают или выдали чеком.
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct CheckOrder {
    pub id: Uuid,
    pub number: i32,
    /// Деньги получены до выдачи, безналично.
    pub paid: bool,
    #[ts(type = "number")]
    pub total: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct CheckView {
    pub id: Uuid,
    pub kind: String,
    pub number: Option<i32>,
    pub at: String,
    pub status: String,
    /// Смена чека — ссылка из карточки чека (замечание 368).
    pub shift_id: Uuid,
    pub shift_number: i32,
    /// Устройство, на котором продали (ADR-0141).
    pub device: String,
    pub cashier: String,
    pub seller: Option<String>,
    /// Продавец — для продолжения отложенного чека (замечание 435).
    pub seller_id: Option<Uuid>,
    /// Общая продажа (ADR-0080): `seller` — «Общая продажа», `shared_with` — между кем она делится.
    pub shared: bool,
    pub shared_with: Vec<String>,
    pub customer: Option<CheckCustomer>,
    pub order: Option<CheckOrder>,
    pub lines: Vec<CheckLineView>,
    pub payments: Vec<PaymentView>,
    #[ts(type = "number")]
    pub subtotal: i64,
    #[ts(type = "number")]
    pub discount_total: i64,
    #[ts(type = "number")]
    pub total: i64,
    #[ts(type = "number")]
    pub change: i64,
    pub fiscal_number: Option<String>,
    /// Возврат: номер чека продажи; продажа: номера возвратов по ней.
    pub original_number: Option<i32>,
    pub original_check_id: Option<Uuid>,
    pub return_reason: Option<String>,
    /// Продажа: возвраты по ней.
    pub returns: Vec<LinkedCheck>,
    /// «История» чека, старые сверху (макет CheckView, замечание 420).
    pub history: Vec<CheckEvent>,
}

/// Строка «Истории» чека — из журнала действий.
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct CheckEvent {
    pub at: String,
    /// `sale`, `return`, `copy` — «Печать копии», `fiscal` — № фискального чека.
    pub action: String,
    pub employee: String,
    /// `pin` / `badge` / `none`.
    pub confirmed_by: String,
    pub comment: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct CheckSummary {
    pub id: Uuid,
    pub kind: String,
    pub number: Option<i32>,
    pub at: String,
    pub status: String,
    pub items: i32,
    /// Первый товар чека с размером: «Ботильоны замша · 37».
    pub first: String,
    /// По чеку продажи ещё есть что вернуть.
    pub returnable: bool,
    #[ts(type = "number")]
    pub total: i64,
    /// Кто пробил или набрал чек.
    pub cashier: String,
    pub seller: Option<String>,
    /// Способ оплаты: `cash`, `card`, `mixed`; отложенный — пусто (столбец «Оплата» истории, макет RMK).
    pub pay: String,
}

/// Возврат по чеку продажи: строки и количество, причина, PIN (ТЗ §9.1). Деньги — тем же способом оплаты.
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct ReturnInput {
    pub id: Uuid,
    pub original_check_id: Uuid,
    pub lines: Vec<ReturnLineInput>,
    pub reason_id: Uuid,
    pub reason_text: Option<String>,
    pub confirmation: Option<Confirmation>,
    pub fiscal_number: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct ReturnLineInput {
    pub line_id: Uuid,
    pub qty: i32,
}

/// Сколько и чем вернуть — до подтверждения (замечание 417).
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct ReturnQuoteInput {
    pub original_check_id: Uuid,
    pub lines: Vec<ReturnLineInput>,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct ReturnQuote {
    #[ts(type = "number")]
    pub total: i64,
    #[ts(type = "number")]
    pub cash: i64,
    #[ts(type = "number")]
    pub card: i64,
    /// Наличные в кассе сейчас; смена не открыта — пусто (замечание 619).
    #[ts(type = "number | null")]
    pub in_till: Option<i64>,
}

/// «Получатель» у изъятия «аванс или зарплата»: причины, где это обязательно, и сотрудники.
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct CashPayees {
    pub reasons: Vec<Uuid>,
    pub people: Vec<StaffPerson>,
}

/// Внесение или изъятие: сумма, причина, примечание, PIN (ТЗ §9.1).
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct CashOpInput {
    pub id: Uuid,
    /// `in` или `out`.
    pub kind: String,
    #[ts(type = "number")]
    pub amount: i64,
    pub reason_id: Uuid,
    pub comment: Option<String>,
    /// Получатель — у причины «аванс или зарплата» (ADR-0070).
    #[serde(default)]
    pub staff_id: Option<Uuid>,
    pub confirmation: Option<Confirmation>,
}

/// «Исправить остаток» (замечание 1147): посчитали наличные в открытой смене; разницу с программой считает сервер.
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct CashFixInput {
    pub id: Uuid,
    /// Сколько наличных в кассе на самом деле.
    #[ts(type = "number")]
    pub counted: i64,
    /// Сколько было по программе, когда считали: изменилось — пересчитать.
    #[ts(type = "number")]
    pub expected: i64,
    /// Причина расхождения — те же, что при закрытии смены.
    pub reason_id: Uuid,
    pub comment: Option<String>,
    pub confirmation: Option<Confirmation>,
}

/// Закрытие смены: должно быть в кассе, посчитано, расхождение с причиной, размен на завтра, Z-отчёт внешней кассы.
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct CloseShiftInput {
    #[ts(type = "number")]
    pub cash_counted: i64,
    #[ts(type = "number")]
    pub cash_next: i64,
    pub diff_reason_id: Option<Uuid>,
    pub diff_comment: Option<String>,
    #[ts(type = "number | null")]
    pub z_sum: Option<i64>,
    pub z_number: Option<String>,
    /// Отложенные чеки при закрытии смены удаляются (ТЗ §9.1 «вопрос об удалении»).
    #[serde(default)]
    pub drop_held: bool,
    /// Наличные по программе, которые видел закрывающий: на другом устройстве могли продать, пока он считал (ADR-0141).
    #[serde(default)]
    #[ts(type = "number | null")]
    pub expected: Option<i64>,
    #[serde(default)]
    pub confirmation: Option<Confirmation>,
}

/// Итоги смены для окна закрытия и для отчёта.
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct ShiftReport {
    pub shift: ShiftView,
    #[ts(type = "number")]
    pub sales_cash: i64,
    #[ts(type = "number")]
    pub sales_card: i64,
    #[ts(type = "number")]
    pub returns_cash: i64,
    #[ts(type = "number")]
    pub returns_card: i64,
    #[ts(type = "number")]
    pub cash_in: i64,
    #[ts(type = "number")]
    pub cash_out: i64,
    /// Исправления остатка за смену: излишки минус недостачи; во внесения и изъятия не входят (замечание 1147).
    #[serde(default)]
    #[ts(type = "number")]
    pub cash_adjusted: i64,
    /// Должно быть в кассе.
    #[ts(type = "number")]
    pub cash_expected: i64,
    #[ts(type = "number | null")]
    pub cash_counted: Option<i64>,
    #[ts(type = "number | null")]
    pub cash_diff: Option<i64>,
    /// Выручка программы за смену (продажи − возвраты) — для сравнения с Z-отчётом внешней кассы.
    #[ts(type = "number")]
    pub revenue: i64,
    #[ts(type = "number | null")]
    pub z_sum: Option<i64>,
    #[ts(type = "number | null")]
    pub z_diff: Option<i64>,
    pub held: i32,
    /// На сколько изменили «Должно быть в кассе» чеки, пришедшие после закрытия (ADR-0082); `cash_diff` — уже с ними.
    #[ts(type = "number")]
    pub late_cash: i64,
    pub waiting: Option<WaitingComputer>,
}

/// Поиск чека для возврата (ТЗ §9.1): номер, дата `ГГГГ-ММ-ДД`, телефон покупателя — от четырёх последних цифр.
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct CheckSearch {
    pub number: Option<i32>,
    pub date: Option<String>,
    #[serde(default)]
    pub phone: Option<String>,
}

/// Z-отчёт закрытой смены — дописать позже (ADR-0040 п. 1).
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct ZInput {
    #[ts(type = "number | null")]
    pub z_sum: Option<i64>,
    pub z_number: Option<String>,
}

/// Движение наличных за смену (экран смены, макет ShiftView): время, что, сотрудник, причина, сумма со знаком.
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct CashMove {
    pub at: String,
    /// Конец промежутка («10:00–20:00 Продажи наличными»); `None` — одно время.
    pub to: Option<String>,
    pub what: String,
    pub who: String,
    pub reason: String,
    #[ts(type = "number")]
    pub amount: i64,
    /// Остаток, а не движение: «Начало смены», «Должно быть в кассе», «Посчитано при закрытии» — без знака «+».
    pub balance: bool,
}

/// Смена целиком (макет ShiftView; переход из уведомления «Смена закрыта с расхождением», ADR-0046).
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct ShiftDetail {
    pub report: ShiftReport,
    pub closed_at: Option<String>,
    pub closed_by: Option<String>,
    pub diff_reason: Option<String>,
    /// «Оставлено на размен» и «Изъято при закрытии»: вместе — посчитанная сумма (замечание 427).
    #[ts(type = "number | null")]
    pub cash_next: Option<i64>,
    #[ts(type = "number | null")]
    pub cash_taken: Option<i64>,
    pub z_number: Option<String>,
    pub cash: Vec<CashMove>,
    pub checks: Vec<CheckSummary>,
}

/// Отбор «Продажи › Чеки» (макет Trade): период, вид, продавец, оплата, поиск по номеру, товару, штрихкоду чека.
#[derive(Debug, Clone, Default, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct ReceiptQuery {
    /// Период, `ГГГГ-ММ-ДД`; нет — всё время.
    pub from: Option<String>,
    pub to: Option<String>,
    /// `sale` / `return`; нет — продажи и возвраты.
    #[serde(default)]
    #[ts(type = "string | null")]
    pub kind: Many<String>,
    #[serde(default)]
    #[ts(type = "string | null")]
    pub seller: Many<Uuid>,
    /// `cash` / `card` / `mixed`.
    #[serde(default)]
    #[ts(type = "string | null")]
    pub pay: Many<String>,
    pub q: Option<String>,
    /// Сколько строк уже получено: список приходит порциями, новые сверху (замечание 1012).
    pub offset: Option<i32>,
}

/// Строка «Продажи › Чеки»: товары — «Название · размер», до трёх.
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct ReceiptRow {
    pub id: Uuid,
    pub kind: String,
    pub number: Option<i32>,
    pub at: String,
    pub items: Vec<String>,
    /// Позиций в чеке больше показанных.
    pub more: i32,
    pub seller: Option<String>,
    /// Покупатель; данные удалены — так и написано.
    pub customer: Option<String>,
    pub pay: String,
    #[ts(type = "number")]
    pub total: i64,
    /// Единиц товара в чеке.
    pub qty: i32,
    #[ts(type = "number")]
    pub discount: i64,
    /// Прибыль: сумма минус себестоимость, у возврата — со знаком минус; без права — пусто.
    #[ts(type = "number | null")]
    pub profit: Option<i64>,
    pub shift: Option<i32>,
    pub fiscal_number: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct ReceiptList {
    /// Очередная порция; остальные — запросом с `offset`.
    pub rows: Vec<ReceiptRow>,
    /// Найдено всего; числа и суммы — по всем найденным, а не по порции (замечание 1012).
    pub count: i32,
    pub sales_count: i32,
    pub returns_count: i32,
    #[ts(type = "number")]
    pub discount_total: i64,
    #[ts(type = "number")]
    pub sales_total: i64,
    #[ts(type = "number")]
    pub returns_total: i64,
    /// Продавцы магазина — для фильтра.
    pub sellers: Vec<StaffPerson>,
}

/// Отбор «Деньги › Касса» (макет Shifts): период, в который смена открыта, `ГГГГ-ММ-ДД`, поиск по дате и продавцу.
#[derive(Debug, Clone, Default, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct ShiftQuery {
    pub from: Option<String>,
    pub to: Option<String>,
    pub q: Option<String>,
}

/// Строка списка смен.
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct ShiftRowView {
    pub id: Uuid,
    pub number: i32,
    pub opened_at: String,
    pub closed_at: Option<String>,
    pub staff: Vec<String>,
    #[ts(type = "number")]
    pub revenue: i64,
    /// Наличные за смену: продажи наличными минус возвраты наличными.
    #[ts(type = "number")]
    pub cash: i64,
    #[ts(type = "number | null")]
    pub z_sum: Option<i64>,
    #[ts(type = "number | null")]
    pub cash_diff: Option<i64>,
    pub status: String,
    /// Чеков продажи.
    pub checks: i32,
    /// Средний чек; продаж не было — пусто.
    #[ts(type = "number | null")]
    pub avg_check: Option<i64>,
    /// Безналичные за смену: продажи минус возвраты.
    #[ts(type = "number")]
    pub card: i64,
    #[ts(type = "number")]
    pub returns: i64,
    #[ts(type = "number")]
    pub discounts: i64,
    /// Прибыль за смену; без права — пусто.
    #[ts(type = "number | null")]
    pub profit: Option<i64>,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct ShiftList {
    pub rows: Vec<ShiftRowView>,
    #[ts(type = "number")]
    pub revenue: i64,
    /// Открытая сейчас смена (плашка «Сейчас»).
    pub current: Option<ShiftRowView>,
    /// В кассе наличными по программе — у открытой смены.
    #[ts(type = "number | null")]
    pub cash_now: Option<i64>,
    /// Смен за выбранный период и из них с расхождением — без учёта поиска.
    pub period_count: i32,
    pub period_diff: i32,
}
