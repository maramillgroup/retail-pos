//! API покупателей (ТЗ §4.4, §9.3; ADR-0066): список и карточка, поиск на кассе, настройки анкеты и страница регистрации.
//! Даты — ГГГГ-ММ-ДД, время — RFC 3339, суммы — тиын.

use std::collections::BTreeMap;

use serde::{Deserialize, Serialize};
use ts_rs::TS;
use uuid::Uuid;

use crate::Many;

use crate::api::Confirmation;

/// Размеры по шкалам: номер шкалы → значение («37», «M»).
pub type Sizes = BTreeMap<Uuid, String>;

/// Размерная шкала магазина со значениями по порядку.
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct CustomerScale {
    pub id: Uuid,
    pub name: String,
    pub values: Vec<String>,
}

/// Строка списка «Покупатели» и «шапка» карточки.
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct Customer {
    pub id: Uuid,
    pub first_name: String,
    pub last_name: Option<String>,
    pub phone: String,
    pub birth_date: Option<String>,
    /// День рождения сегодня или в ближайшие 7 дней.
    pub birthday_soon: bool,
    pub sizes: Sizes,
    pub registered_at: String,
    /// Согласие на сообщения об акциях.
    pub marketing: bool,
    /// Чеки продажи, кроме полностью возвращённых.
    pub purchases: i32,
    /// Продажи за вычетом возвратов.
    #[ts(type = "number")]
    pub total: i64,
    #[ts(type = "number | null")]
    pub avg_check: Option<i64>,
    pub returns: i32,
    pub last_purchase_at: Option<String>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct CustomerQuery {
    /// Телефон (от четырёх последних цифр), фамилия или имя.
    pub q: Option<String>,
    /// Зарегистрирован с … по ….
    pub from: Option<String>,
    pub to: Option<String>,
    /// `week` — в ближайшие 7 дней, `month` — в этом месяце.
    pub birthday: Option<String>,
    /// `yes` — были покупки, `no` — ещё не покупал.
    pub purchases: Option<String>,
    /// Не покупал столько месяцев и дольше; кто ещё не покупал — считается от регистрации.
    pub idle_months: Option<u32>,
    /// `yes` — получал в этом году, `no` — не получал.
    pub birthday_discount: Option<String>,
    /// `yes` — согласен на рассылку, `no` — не согласен.
    pub marketing: Option<String>,
    /// Размер по любой шкале.
    #[serde(default)]
    #[ts(type = "string | null")]
    pub size: Many<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct CustomerList {
    pub rows: Vec<Customer>,
    /// Сколько из найденных празднуют в ближайшие 7 дней.
    pub birthdays: i32,
    pub scales: Vec<CustomerScale>,
}

/// Карточка покупателя.
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct CustomerView {
    pub customer: Customer,
    pub city: Option<String>,
    pub email: Option<String>,
    pub preferences: Option<String>,
    /// `qr` / `link`.
    pub source: String,
    /// Версия правил, на которую дано согласие.
    pub rules_version: String,
    pub last_birthday_discount_at: Option<String>,
    pub scales: Vec<CustomerScale>,
    pub purchases: Vec<CustomerPurchase>,
    pub history: Vec<CustomerEvent>,
}

/// Товар в чеке покупателя, новые чеки сверху.
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct CustomerPurchase {
    pub line_id: Uuid,
    pub check_id: Uuid,
    /// `sale` / `return`.
    pub kind: String,
    pub number: Option<i32>,
    pub at: String,
    pub product_id: Uuid,
    pub name: String,
    pub size: Option<String>,
    pub qty: i32,
    #[ts(type = "number")]
    pub discount: i64,
    #[ts(type = "number")]
    pub amount: i64,
}

/// Строка «Истории» — из журнала действий. Прежних и новых значений нет: журнал не стирается, личных данных в нём быть
/// не должно.
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct CustomerEvent {
    pub at: String,
    /// `register` / `update`.
    pub event: String,
    /// Пусто — сам покупатель.
    pub author: Option<String>,
    /// `pin` / `badge` / `none`.
    pub confirmed_by: String,
    /// `first_name`, `last_name`, `phone`, `birth_date`, `sizes`, `city`, `email`, `preferences`,
    /// `marketing`.
    pub fields: Vec<String>,
}

/// «Изменить» — право `sales.customers.edit`; телефон и дата рождения — ещё и `sales.customers.edit_birthdate` с подтверждением; согласие на
/// рассылку здесь можно только снять.
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct CustomerInput {
    pub first_name: String,
    pub last_name: Option<String>,
    pub phone: String,
    pub birth_date: Option<String>,
    pub sizes: Sizes,
    pub city: Option<String>,
    pub email: Option<String>,
    pub preferences: Option<String>,
    pub marketing: bool,
    pub confirmation: Option<Confirmation>,
}

/// «Удалить по просьбе покупателя».
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct CustomerErase {
    pub confirmation: Option<Confirmation>,
}

/// Покупатель на кассе (право `pos.customer.find`): имя, размеры, день рождения без года, конец телефона.
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct CustomerFound {
    pub id: Uuid,
    pub first_name: String,
    pub last_name: Option<String>,
    /// Последние четыре цифры.
    pub phone_tail: String,
    /// ММ-ДД.
    pub birthday: Option<String>,
    /// «Обувь: 37».
    pub sizes: Vec<CustomerSize>,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct CustomerSize {
    pub scale: String,
    pub value: String,
}

/// Поле анкеты: спрашивать и обязательно ли.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct FormField {
    pub ask: bool,
    pub required: bool,
}

/// «Настройки › Покупатели» (ТЗ §9.9 `customers.*`). Телефон и имя спрашиваются всегда.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct CustomerSettings {
    pub last_name: FormField,
    pub birth_date: FormField,
    /// Город и e-mail включают, когда они нужны: для онлайн-заказов и электронного чека.
    #[serde(default)]
    pub city: FormField,
    #[serde(default)]
    pub email: FormField,
    pub preferences: FormField,
    /// Размеры — по шкалам магазина; шкалы, которой здесь нет, в анкете нет.
    #[ts(type = "{ [key in string]: FormField }")]
    pub sizes: BTreeMap<Uuid, FormField>,
    /// Предлагать согласие на сообщения об акциях.
    pub marketing: bool,
    pub rules_text: String,
    /// Пусто — правила ещё не сохранены, регистрация закрыта.
    pub rules_version: Option<String>,
    /// Месяцев после последней покупки или регистрации; пусто — пока покупатель не попросит удалить.
    pub retention_months: Option<i32>,
    /// Сообщение со ссылкой; `[магазин]` и `[ссылка]` подставляются.
    pub signup_message: String,
}

/// Сохранение настроек. Анкета, согласия и сообщение сохраняются сразу, а текст правил — отдельной кнопкой (ADR-0086).
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct CustomerSettingsInput {
    #[serde(flatten)]
    pub settings: CustomerSettings,
    /// Правила не трогать: остаются прежний текст и версия, черновик остаётся черновиком. Программа до b1.18 его не
    /// присылает — правила сохраняются вместе с остальным.
    #[serde(default)]
    pub keep_rules: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct CustomerSettingsView {
    pub settings: CustomerSettings,
    /// В правилах назван другой срок хранения, чем в настройке: тот же текст с верным сроком (замечание 595).
    #[serde(default)]
    pub rules_fix: Option<String>,
    pub scales: Vec<CustomerScale>,
    pub invite: SignupInvite,
}

/// Приглашение покупателя: по QR-коду или ссылке.
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct SignupInvite {
    /// Путь страницы регистрации на сервере учёта: `/reg/<код>`.
    pub path: String,
    /// Правила сохранены — страница принимает анкеты.
    pub open: bool,
    pub message: String,
}

/// Страница программы для телефона со значком и названием магазина (ADR-0111).
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct PhoneLink {
    /// `/phone/?s=<код>` на сервере учёта.
    pub path: String,
    pub code: String,
}

/// Страница регистрации: что показать. Доступна без входа.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SignupForm {
    pub shop: String,
    /// Есть логотип: `GET …/signup/{code}/logo`.
    pub logo: bool,
    /// Оператор данных: наименование и адрес из «Настройки › Компания».
    pub operator: String,
    pub open: bool,
    /// Сервер разработки: настоящие данные вводить нельзя (ADR-0002).
    pub test: bool,
    pub last_name: FormField,
    pub birth_date: FormField,
    pub city: FormField,
    pub email: FormField,
    pub preferences: FormField,
    pub scales: Vec<SignupScale>,
    pub marketing: bool,
    pub rules_text: String,
    pub rules_version: String,
    /// Надписи страницы на языке посетителя.
    pub texts: BTreeMap<String, String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SignupScale {
    pub id: Uuid,
    pub name: String,
    pub values: Vec<String>,
    pub required: bool,
}

/// Заполненная анкета.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SignupInput {
    pub phone: String,
    pub first_name: String,
    pub last_name: Option<String>,
    pub birth_date: Option<String>,
    #[serde(default)]
    pub sizes: Sizes,
    pub city: Option<String>,
    pub email: Option<String>,
    pub preferences: Option<String>,
    /// Согласие с правилами и на обработку данных; `rules_version` — какую версию покупатель видел.
    pub agree: bool,
    pub rules_version: String,
    #[serde(default)]
    pub marketing: bool,
    /// `qr` / `link`.
    pub source: String,
    /// Поле, которого человек не видит: заполнено — это робот.
    #[serde(default)]
    pub website: String,
}
