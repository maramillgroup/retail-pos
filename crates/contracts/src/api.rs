//! Запросы и ответы API `/api/v1` модулей `core` и `auth` (веха В0).

use serde::{Deserialize, Serialize};
use ts_rs::TS;
use uuid::Uuid;

use crate::menu::Section;

/// Ошибка API: машинный код и текст для человека.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq, TS)]
#[ts(export)]
pub struct ApiError {
    pub code: String,
    pub message: String,
    /// Через сколько секунд можно повторить: пауза после неверных PIN-кодов.
    #[serde(default)]
    #[ts(optional, type = "number")]
    pub retry_after: Option<i64>,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct Health {
    pub status: String,
    pub version: String,
    /// Сервер разработки (`RETAIL_DEV_SERVER=1`): программе доступны средства проверки.
    pub dev: bool,
    /// Сколько миграций базы в сборке сервера: у компьютера больше — сервер старше его (483а).
    #[serde(default)]
    pub migrations: u32,
}

/// Регистрация компьютера владельцем (ТЗ 4.3): e-mail и пароль владельца.
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct RegisterDeviceRequest {
    pub email: String,
    pub password: String,
    pub device_name: String,
    pub platform: String,
    pub app_version: String,
    /// Чьё устройство (ADR-0107); нет — общее.
    #[serde(default)]
    #[ts(optional)]
    pub owner_user_id: Option<Uuid>,
    /// Какой из магазинов владельца; не нужен, когда он один (ADR-0110).
    #[serde(default)]
    #[ts(optional)]
    pub store_id: Option<Uuid>,
}

/// Магазин владельца в списке «Какой магазин подключить?».
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq, TS)]
#[ts(export)]
pub struct OwnerStore {
    pub store_id: Uuid,
    pub name: String,
    pub city: String,
}

/// E-mail и пароль владельца: его магазины, а по выбранному — сотрудники, чьё это устройство (ADR-0107).
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct RegisterPeopleRequest {
    pub email: String,
    pub password: String,
    #[serde(default)]
    #[ts(optional)]
    pub store_id: Option<Uuid>,
}

/// Что доступно до входа на этом сервере (ADR-0110).
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct SignupInfo {
    /// Новые магазины создают в программе.
    pub open: bool,
    /// Сервер отправляет письма: e-mail подтверждают кодом, пароль можно восстановить.
    pub mail: bool,
}

/// Новый магазин: его создаёт сам владелец на первом экране программы (ADR-0110).
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct CreateStoreRequest {
    /// Один на всё заполнение формы: повтор запроса не создаёт второй магазин.
    pub request_id: Uuid,
    pub store_name: String,
    pub city: String,
    /// Пусто — как в первом магазине владельца; только вместе с `another`.
    pub owner_name: String,
    pub email: String,
    pub password: String,
    pub pin: String,
    /// Код из письма; нужен, когда сервер отправляет письма.
    #[serde(default)]
    pub code: String,
    pub device_name: String,
    pub platform: String,
    pub app_version: String,
    /// Устройство личное: входит на нём только владелец (ADR-0107).
    #[serde(default)]
    pub personal: bool,
    /// Ещё один магазин владельца, у которого магазин уже есть.
    #[serde(default)]
    pub another: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(tag = "result", rename_all = "snake_case")]
pub enum CreateStoreResponse {
    /// Магазин создан, устройство подключено к нему.
    Created {
        device_token: String,
        store_name: String,
        owner_id: Uuid,
    },
    /// Ничего не создано: у владельца уже есть магазины. Подключить один из них или создать ещё один — решает он.
    HasStores { stores: Vec<OwnerStore> },
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "snake_case")]
pub enum EmailCodePurpose {
    Signup,
    Password,
}

/// Письмо с кодом: для нового магазина или нового пароля.
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct EmailCodeRequest {
    pub email: String,
    pub purpose: EmailCodePurpose,
}

/// Новый пароль владельца по коду из письма.
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct ResetPasswordRequest {
    pub email: String,
    pub code: String,
    pub new_password: String,
}

/// Устройство магазина в «Настройках» (ADR-0107).
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq, TS)]
#[ts(export)]
pub struct StoreDevice {
    pub device_id: Uuid,
    pub name: String,
    pub platform: String,
    /// Владелец личного устройства; `None` — общее.
    pub owner_user_id: Option<Uuid>,
    /// Устройство, с которого смотрят.
    pub this: bool,
    /// Последний раз было на связи; `None` — неизвестно: списком без связи ответил компьютер.
    #[serde(default)]
    pub last_seen_at: Option<String>,
    #[serde(default)]
    pub shift_open: bool,
    /// Отдельная касса: своя смена и свои наличные (ADR-0141); иначе — общая со всем магазином.
    #[serde(default)]
    pub own_till: bool,
}

/// Новый пароль владельца — тем, кто знает прежний (ADR-0109).
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct ChangePasswordRequest {
    pub current_password: String,
    pub new_password: String,
}

/// «Обзор» раздела «Конфиденциальность и безопасность» (ADR-0109).
#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq, Eq, TS)]
#[ts(export)]
pub struct SecurityOverview {
    /// Сотрудники, которые ещё не сменили временный PIN-код.
    pub temporary_pins: Vec<String>,
    pub devices: i32,
    /// Из них личные.
    pub devices_personal: i32,
    /// Вошедший меняет здесь пароль владельца.
    pub own_password: bool,
    /// Роли, у которых возврат, наличные или отмена документа выполняются без PIN-кода (ADR-0119).
    pub loose_roles: Vec<String>,
}

/// Код для личного телефона сотрудника (ADR-0117).
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct PhoneCodeRequest {
    pub user_id: Uuid,
    pub confirmation: Option<Confirmation>,
}

/// Показывается один раз; действует `minutes` минут и только для этого сотрудника.
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct PhoneCode {
    pub code: String,
    #[ts(type = "number")]
    pub minutes: i64,
}

/// `shop` — код магазина из адреса страницы `/phone/?s=<код>`.
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct PhoneCodeCheck {
    pub shop: String,
    pub code: String,
}

/// Кому подключают телефон.
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct PhoneCodeFor {
    pub store_name: String,
    pub display_name: String,
    /// PIN-код ещё временный — сотрудник задаёт свой.
    pub new_pin: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct PhoneCodeConnect {
    pub shop: String,
    pub code: String,
    pub platform: String,
    pub app_version: String,
    /// Свой PIN-код вместо временного.
    pub pin: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct PhoneConnected {
    pub device_token: String,
    pub store_name: String,
    pub user_id: Uuid,
}

/// Кому принадлежит устройство: сотрудник — личное, `None` — общее. Подтверждает владелец магазина.
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct DeviceOwnerRequest {
    pub owner_user_id: Option<Uuid>,
    pub confirmation: Option<Confirmation>,
}

/// Касса на устройстве: отдельная или общая с магазином (ADR-0141).
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct DeviceTillRequest {
    pub own_till: bool,
    pub confirmation: Option<Confirmation>,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct RegisterDeviceResponse {
    pub device_id: Uuid,
    /// Секрет устройства; показывается один раз, на сервере хранится только хеш.
    pub device_token: String,
    pub store_name: String,
}

/// Сотрудник в списке экрана блокировки.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq, TS)]
#[ts(export)]
pub struct LockScreenUser {
    pub user_id: Uuid,
    pub display_name: String,
    pub role_name: String,
    /// Устройство личное, сотрудник — его владелец: других в списке нет (ADR-0107).
    pub own_device: bool,
    /// На этом телефоне включён его Face ID или отпечаток (ADR-0096): кнопка — только у него (замечание 1137).
    #[serde(default)]
    pub face: bool,
}

/// Кто может подтвердить действие другого сотрудника (замечание 617): в окне — только те, у кого есть нужное право.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq, TS)]
#[ts(export)]
pub struct ConfirmPerson {
    pub user_id: Uuid,
    pub display_name: String,
    pub role_name: String,
    pub is_owner: bool,
    /// Коды прав из тех, что подтверждает любой сотрудник.
    pub rights: Vec<String>,
    /// Предел ручной скидки, сотые доли процента; `null` — скидка не разрешена.
    #[serde(default)]
    pub discount_max_bp: Option<i32>,
    /// Предел возврата; `null` — без предела.
    #[serde(default)]
    #[ts(type = "number | null")]
    pub return_max: Option<i64>,
}

/// Новое название роли (Настройки › Роли и права); права роли не меняются.
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct RenameRoleRequest {
    pub name: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct PinLoginRequest {
    pub user_id: Uuid,
    pub pin: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct BadgeLoginRequest {
    pub code: String,
}

/// Face ID на этом телефоне (ADR-0096): чей включён; пусто — ничей.
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct FaceStatus {
    pub user_id: Option<Uuid>,
    pub display_name: Option<String>,
    /// Устройство личное: Face ID включается только на нём (ADR-0107).
    pub own_device: bool,
}

/// Включить Face ID: свой PIN-код.
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct FaceStartRequest {
    pub pin: String,
}

/// Одноразовое задание телефону. Здесь и ниже двоичные значения — base64url без `=`.
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct FaceStart {
    pub challenge: String,
}

/// Ключ, который создал телефон: открытая часть — в виде SPKI.
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct FaceEnableRequest {
    pub credential_id: String,
    pub public_key: String,
    pub client_data: String,
}

/// Начало входа; `credential_id` пуст — Face ID на телефоне не включён.
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct FaceLoginStart {
    pub challenge: String,
    pub credential_id: Option<String>,
    /// Чей ключ: войдёт он, кого бы ни выбрали на экране.
    pub user_id: Option<Uuid>,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct FaceLoginRequest {
    pub authenticator_data: String,
    pub client_data: String,
    pub signature: String,
}

/// Телефон узнал владельца ключа: код для [`Confirmation::Face`], действует несколько минут.
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct FaceConfirm {
    pub code: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct LoginResponse {
    pub session_token: String,
    pub expires_at: String,
    /// Временный PIN: при входе требуется сменить (ТЗ 6.2 `pin_temporary`).
    pub must_change_pin: bool,
}

/// Подтверждение важного действия (ТЗ 4.3, 8.6): PIN или бейдж. `user_id` у PIN — кто подтверждает,
/// если не сотрудник сессии (касса: продажа при нулевом остатке — PIN управляющего); пусто — сам сотрудник.
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[serde(tag = "by", rename_all = "snake_case")]
#[ts(export)]
pub enum Confirmation {
    Pin {
        pin: String,
        #[serde(default)]
        user_id: Option<Uuid>,
    },
    Badge {
        code: String,
    },
    /// Код от [`FaceConfirm`]: телефон узнал сотрудника, который включил на нём Face ID (ADR-0096).
    Face {
        code: String,
    },
    /// Разрешили с телефона (ADR-0121): номер запроса. Действует один раз, на то же действие и не большую сумму.
    Asked {
        ask: Uuid,
    },
}

/// Строка запроса разрешения: «Туфли Milana, 37» — «24 900 ₸».
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct AskLine {
    pub label: String,
    pub value: String,
}

/// Запрос разрешения у тех, кому это разрешено (ADR-0121). `id` создаёт программа: повторная отправка второго не создаёт.
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct AskInput {
    pub id: Uuid,
    /// Код права: возврат, скидка, внесение, изъятие, продажа без остатка, удаление товара из чека.
    pub permission: String,
    pub title: String,
    pub lines: Vec<AskLine>,
    /// Разрешают эту сумму и меньше.
    #[ts(type = "number | null")]
    pub amount: Option<i64>,
    /// Скидка, сотые доли процента: её сверяют с пределом того, кто разрешает.
    pub percent_bp: Option<i32>,
}

/// Запрос разрешения: для того, кто просит, и для того, кто отвечает.
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct AskView {
    pub id: Uuid,
    /// `waiting`, `allowed`, `refused`, `cancelled`, `expired`.
    pub status: String,
    pub permission: String,
    pub title: String,
    pub lines: Vec<AskLine>,
    #[ts(type = "number | null")]
    pub amount: Option<i64>,
    pub asked_by: String,
    /// Касса, с которой просят.
    pub device: String,
    pub asked_at: String,
    /// Кому отправлено.
    pub to: Vec<String>,
    pub decided_by: Option<String>,
    pub decided_by_id: Option<Uuid>,
    pub decided_via: Option<String>,
    pub decided_at: Option<String>,
}

/// Ответ на запрос разрешения. Разрешают со своим PIN-кодом, бейджем или Face ID; отклоняют без него.
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct AskAnswer {
    pub allow: bool,
    #[serde(default)]
    pub confirmation: Option<Confirmation>,
}

/// Личная настройка сотрудника: вид списка, фильтры, сортировка, период (ТЗ 6.2 `user_prefs`, замечание 73 к b1.2).
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct UserPref {
    pub key: String,
    #[ts(type = "unknown")]
    pub value: serde_json::Value,
}

/// «Справка»: номер WhatsApp поддержки (только цифры) из настроек сервера; пусто — пункта «Написать в поддержку» нет.
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct SupportInfo {
    pub whatsapp: Option<String>,
}

/// «Отправить журнал в поддержку»: журнал приложения без ПДн, PIN-кодов, токенов и паролей (ADR-0002).
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct SupportLogInput {
    pub app_version: String,
    pub platform: String,
    pub body: String,
}

/// Настройки магазина «Числа и округление» (ADR-0033): тиыны в ценах, знаки процента, шаг цены по проценту.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct NumberSettings {
    /// Цены с тиынами (есть знаки после запятой); нет — только целые тенге. Считается из `price_decimals`.
    pub tiyn: bool,
    /// Знаков после запятой у цен: 0, 1 или 2 (ADR-0044 п. 2, замечание 310).
    #[serde(default = "two")]
    pub price_decimals: u8,
    /// Знаков после запятой у процентов: 0, 1 или 2.
    pub percent_decimals: u8,
    /// Шаг округления цены по проценту в переоценке, тиын: 100 (1 ₸), 1000 (10 ₸), 10000 (100 ₸).
    #[ts(type = "number")]
    pub revalue_step: i64,
}

fn two() -> u8 {
    2
}

impl NumberSettings {
    /// Шаг цены в тиынах: 100 — целые тенге, 10 — один знак, 1 — два знака.
    pub fn price_step(&self) -> i64 {
        match self.price_decimals {
            0 => 100,
            1 => 10,
            _ => 1,
        }
    }

    /// Посчитанная сумма (средний чек) с теми же знаками, что у цен (замечание 593).
    pub fn rounded(&self, amount: i64) -> i64 {
        let step = self.price_step();
        (amount + amount.signum() * (step / 2)) / step * step
    }
}

impl Default for NumberSettings {
    fn default() -> Self {
        NumberSettings {
            tiyn: true,
            price_decimals: 2,
            percent_decimals: 2,
            revalue_step: 100,
        }
    }
}

/// «Настройки › Компания › Продажи» (ADR-0080): правила продажи, общие для магазина.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct SalesSettings {
    /// Пусто — личные продажи: у каждого чека свой продавец. Иначе общие: касса продавца не спрашивает, сумма делится
    /// поровну между работавшими в этот день (`day`) или в этом месяце (`month`).
    #[serde(default)]
    pub share_by: Option<String>,
}

/// «Настройки › Общие › Инвентаризация» (ADR-0147).
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct InventorySettings {
    /// Полная инвентаризация останавливает продажи и возвраты до проведения. Иначе касса продаёт, а проданное во время
    /// счёта уходит на пересчёт.
    #[serde(default)]
    pub stop_sales: bool,
}

/// «Настройки › Печать › Чек» (ТЗ §10.3, ADR-0039 п. 2; замечание 376): общие для магазина — текст внизу чека,
/// размер текста, логотип. Лента и принтер — настройка компьютера кассы.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct ReceiptSettings {
    /// Текст внизу чека, до 200 знаков; пусто — без текста.
    #[serde(default)]
    pub footer: String,
    /// Размер текста: `s` — мелкий, `m` — обычный, `l` — крупный.
    #[serde(default = "medium")]
    pub text_size: String,
    /// Логотип — файл, загруженный через `/core/files`; нет — без логотипа.
    #[serde(default)]
    pub logo_file_id: Option<Uuid>,
    /// При возврате печатать вторую ленту — копию чека для магазина.
    #[serde(default = "yes")]
    pub return_copy: bool,
}

fn yes() -> bool {
    true
}

fn medium() -> String {
    "m".into()
}

impl Default for ReceiptSettings {
    fn default() -> Self {
        ReceiptSettings {
            footer: i18n::tr("receipt-thanks").into(),
            text_size: medium(),
            return_copy: true,
            logo_file_id: None,
        }
    }
}

/// Вывод из окна «Печать и экспорт» — запись в журнал действий (ТЗ 10.1, ADR-0049).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct OutputInput {
    /// `print` — печать, `save` — файл, `share` — «Поделиться».
    pub output: String,
    /// `pdf` или `xlsx`; у печати — `pdf`.
    pub file: String,
    /// Печатная форма: `table`, `receipt`, `z1`, `labels`…
    pub form: String,
    /// Что вывели: «Приходы», «Приход № 13».
    pub title: String,
    /// Подраздел, откуда вывели, — чтобы запись попала в его «Историю» (ADR-0135): `receipts`, `products`, `cash`…
    /// Прежние версии его не присылают.
    #[serde(default)]
    pub section: Option<String>,
    /// Документ или карточка, если вывели не список.
    #[serde(default)]
    pub object_id: Option<Uuid>,
}

/// Кто отвязал компьютер: приходит вместе с просьбой отвязать.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct UnlinkedBy {
    pub user_id: Option<Uuid>,
    /// `badge`, `pin` или `face`.
    pub confirmed_by: Option<String>,
}

/// «Настройки › Печать»: «Этикетки и метки» и «Документы на А4» (ADR-0049) — общие для магазина. Принтеры и размер
/// этикеток в принтере — настройка компьютера.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(default)]
pub struct PrintSettings {
    /// Вид этикетки по умолчанию: `classic`, `bigPrice`, `box`, `promo`, `showcase`, `shop`, `compact`, `mini`.
    pub label_kind: String,
    /// После проведения прихода: `ask` — открыть окно печати, `print` — печатать сразу, `skip` — ничего.
    pub after_receipt: String,
    /// Цена на этикетке: `sale` — текущая с учётом акции, `normal` — обычная.
    pub label_price: String,
    /// Название магазина на этикетке любого вида.
    pub label_shop: bool,
    /// Вид метки места по умолчанию: `58x40` или `100x70`.
    pub place_kind: String,
    /// Описание места на метке; код места на метке всегда.
    pub place_desc: bool,
    /// Штрихкод места на метке.
    pub place_barcode: bool,
    /// Логотип и реквизиты магазина в шапке документа.
    pub logo: bool,
    /// Строки для подписей «Сдал / Принял».
    pub signatures: bool,
    /// Поля листа: `normal`, `narrow`, `binding`.
    pub margins: String,
    /// Какая форма отмечена в «Печать и экспорт» сразу: документ → код формы (`receipt` → `order`); нет — первая.
    #[serde(default)]
    #[ts(type = "Record<string, string>")]
    pub a4_forms: std::collections::BTreeMap<String, String>,
}

impl Default for PrintSettings {
    fn default() -> Self {
        PrintSettings {
            label_kind: "classic".into(),
            after_receipt: "ask".into(),
            label_price: "sale".into(),
            label_shop: false,
            place_kind: "58x40".into(),
            place_desc: true,
            place_barcode: true,
            logo: true,
            signatures: true,
            margins: "normal".into(),
            a4_forms: Default::default(),
        }
    }
}

/// Записать настройку; `value` пусто — удалить.
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct UserPrefInput {
    pub key: String,
    #[ts(type = "unknown")]
    pub value: Option<serde_json::Value>,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct ChangePinRequest {
    pub current_pin: String,
    pub new_pin: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct MenuItem {
    pub section: Section,
    pub title: String,
}

/// «Настройки › Конфиденциальность и безопасность» (ТЗ 9.9; ADR-0068, 0109).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(default)]
pub struct SecuritySettings {
    /// Минут без действий до блокировки; 0 — не блокировать.
    pub autolock_min: i32,
    /// Телефон: через сколько минут после сворачивания программы или блокировки экрана нужен вход; 0 — сразу,
    /// −1 — не нужен (ADR-0139).
    pub phone_lock_min: i32,
    /// Блокировать сразу после закрытия смены; по умолчанию — нет, закрывший остаётся в программе (ADR-0113).
    pub lock_after_shift: bool,
    /// Неверных PIN-кодов подряд до паузы.
    pub pin_attempts: i16,
    /// Пауза, минут.
    #[ts(type = "number")]
    pub pin_pause_min: i64,
    /// Действия, которые подтверждают бейджем или PIN-кодом: `unpost`, `return`, `cash`, `discount`, `remove_line`,
    /// `shift`, `receipt`, `writeoff`, `inventory`, `price`, — и коды прав с подтверждением. В настройках магазина список
    /// не действует: у вошедшего он собран из «PIN-кода» его роли (ADR-0119).
    pub confirm: Vec<String>,
}

/// Правка «PIN и защиты»: только изменённое, остальное остаётся как на сервере (замечание 563).
#[derive(Debug, Clone, Default, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(default)]
pub struct SaveSecuritySettings {
    pub autolock_min: Option<i32>,
    pub phone_lock_min: Option<i32>,
    pub lock_after_shift: Option<bool>,
    pub pin_attempts: Option<i16>,
    #[ts(type = "number | null")]
    pub pin_pause_min: Option<i64>,
    /// Действия, у которых подтверждение включают или выключают: код → включено.
    pub switch: std::collections::BTreeMap<String, bool>,
    /// Весь список сразу — так присылает программа прежней версии.
    pub confirm: Option<Vec<String>>,
}

impl Default for SecuritySettings {
    fn default() -> Self {
        SecuritySettings {
            autolock_min: 30,
            phone_lock_min: 0,
            lock_after_shift: false,
            pin_attempts: 5,
            pin_pause_min: 5,
            confirm: Vec::new(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct Me {
    pub user_id: Uuid,
    pub display_name: String,
    pub role_name: String,
    pub store_name: String,
    /// Логотип магазина: файл для `/core/files/{id}` (ADR-0089).
    pub store_logo: Option<Uuid>,
    pub store_look: StoreLook,
    pub permissions: Vec<String>,
    pub menu: Vec<MenuItem>,
    pub must_change_pin: bool,
    /// Владелец магазина: только ему видно «Отвязать этот компьютер» (замечание 140 к b1.6).
    pub is_owner: bool,
    /// Устройство личное, вошедший — его владелец (ADR-0107): кто работает, программа не спрашивает (ADR-0113).
    pub own_device: bool,
    /// Автоблокировка и подтверждения магазина — по ним работают окна программы.
    pub security: SecuritySettings,
    /// Действия кассы, которых вошедшему нельзя и с разрешением: их кнопок нет (ADR-0119).
    #[serde(default)]
    pub denied: Vec<String>,
    /// Возврат на большую сумму — с разрешением другого сотрудника; `null` — без предела.
    #[serde(default)]
    #[ts(type = "number | null")]
    pub return_max: Option<i64>,
    /// Ручная скидка до этого размера — без PIN-кода, сотые доли процента (ADR-0142).
    #[serde(default)]
    #[ts(optional)]
    pub discount_free_bp: Option<i32>,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct RoleSummary {
    pub role_id: Uuid,
    pub code: String,
    pub name: String,
    pub permissions: usize,
}

/// Загруженный файл (`POST /api/v1/core/files`).
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct FileRef {
    pub id: Uuid,
}

/// Право в карточке роли: раздел и название — из матрицы 5.2. `scoped` — у права есть область «свои / все»
/// (ТЗ 5.1: чеки, табель, обращения), `scope` — выбранная: `own` или `all` (замечание 31 к b1.6).
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct RolePermissionView {
    pub code: String,
    pub section: String,
    pub title: String,
    pub granted: bool,
    pub require_pin: bool,
    pub scoped: bool,
    pub scope: String,
    /// Право, без которого это не действует (ADR-0081): отмечаются вместе. Сервер прежней версии его не присылает.
    #[serde(default)]
    #[ts(optional)]
    pub requires: Option<String>,
    /// Что может выдать сам вошедший (ADR-0081, вопрос 230): `all`, `own` (только «свои») или `none`. Сервер прежней
    /// версии его не присылает — тогда без предела.
    #[serde(default)]
    #[ts(optional)]
    pub yours: Option<String>,
    /// С этим правом у сотрудника есть раздел в меню (замечание 573). Сервер прежней версии его не присылает.
    #[serde(default)]
    #[ts(optional)]
    pub opens: Option<bool>,
    /// «PIN-код» у этого действия включают и выключают (ADR-0119).
    #[serde(default)]
    #[ts(optional)]
    pub confirmable: Option<bool>,
    /// Без права действие начинают с разрешения другого; `denied` — нельзя и так (ADR-0119).
    #[serde(default)]
    #[ts(optional)]
    pub askable: Option<bool>,
    #[serde(default)]
    #[ts(optional)]
    pub denied: Option<bool>,
    /// Само право — в карточке сотрудника (ADR-0055), у роли — только «PIN-код».
    #[serde(default)]
    #[ts(optional)]
    pub by_employee: Option<bool>,
}

/// Роль с правами по разделам и блоками Главной (Настройки › Роли и права).
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct RoleDetail {
    pub role_id: Uuid,
    pub code: String,
    pub name: String,
    pub home_blocks: Vec<String>,
    pub permissions: Vec<RolePermissionView>,
    /// Права можно менять: у роли «Владелец» все права, их не снять (ТЗ 5.1).
    pub editable: bool,
    /// Уведомления каких ролей меняет сотрудник с правом «Настройки уведомлений» (ADR-0103).
    #[serde(default)]
    pub notify: NotifyScope,
    /// Что из этого может выдать сам вошедший.
    #[serde(default)]
    pub notify_yours: NotifyScope,
    /// Подтверждать и на личных устройствах (ADR-0119).
    #[serde(default)]
    pub confirm_personal: bool,
    /// Ручная скидка до этого размера — без PIN-кода, сотые доли процента (ADR-0142).
    #[serde(default)]
    #[ts(optional)]
    pub discount_free_bp: Option<i32>,
}

/// Роли, уведомления которых можно менять: все или выбранные.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct NotifyScope {
    pub all: bool,
    pub roles: Vec<Uuid>,
}

impl Default for NotifyScope {
    fn default() -> Self {
        NotifyScope {
            all: true,
            roles: Vec::new(),
        }
    }
}

impl NotifyScope {
    /// Как хранится у роли: пусто — все роли.
    pub fn saved(roles: Option<Vec<Uuid>>) -> Self {
        NotifyScope {
            all: roles.is_none(),
            roles: roles.unwrap_or_default(),
        }
    }

    pub fn has(&self, role: Uuid) -> bool {
        self.all || self.roles.contains(&role)
    }

    /// Не шире, чем `other`.
    pub fn within(&self, other: &NotifyScope) -> bool {
        other.all || (!self.all && self.roles.iter().all(|r| other.has(*r)))
    }
}

/// Новая роль (Настройки › Роли и права): права и блоки Главной — из выбранной роли или пустые (ТЗ 5.1).
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct CreateRoleRequest {
    pub name: String,
    pub copy_from: Option<Uuid>,
}

/// «Сохранить роль»: название, права и блоки Главной; подтверждение PIN-кодом или бейджем сотрудника сессии.
/// `own` — права с областью «свои» (остальные с областью — «все»).
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct SaveRoleRequest {
    pub name: String,
    pub permissions: Vec<String>,
    pub home_blocks: Vec<String>,
    pub confirmation: Option<Confirmation>,
    #[serde(default)]
    pub own: Vec<String>,
    /// Уведомления каких ролей можно менять; `null` — не менялось.
    #[serde(default)]
    pub notify: Option<NotifyScope>,
    /// У каких прав спрашивать PIN-код (ADR-0119); `null` — не менялось.
    #[serde(default)]
    pub pins: Option<Vec<String>>,
    /// Действия, запрещённые и с разрешением; `null` — не менялось.
    #[serde(default)]
    pub denied: Option<Vec<String>>,
    /// Подтверждать и на личных устройствах; `null` — не менялось.
    #[serde(default)]
    pub confirm_personal: Option<bool>,
    /// Ручная скидка до этого размера — без PIN-кода, сотые доли процента (ADR-0142); нет — не менялось.
    #[serde(default)]
    #[ts(optional)]
    pub discount_free_bp: Option<i32>,
}

/// «Удалить роль»: только своя роль магазина без сотрудников; подтверждение PIN-кодом или бейджем сотрудника сессии.
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct DeleteRoleRequest {
    pub confirmation: Option<Confirmation>,
}

/// Страна и валюта магазина — из пакета страны (ТЗ §3.9): «Казахстан, тенге (KZT)», знак «₸», мелкая единица «тиын».
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct RegionInfo {
    pub country: String,
    pub currency_code: String,
    pub currency_name: String,
    pub currency_sign: String,
    pub minor_unit: String,
    pub timezones: Vec<String>,
    /// Основная ставка НДС в сотых процента — выше неё ставки нет.
    pub vat_rate_bp: i32,
}

/// «Настройки › Компания › Магазин и регион» (ТЗ §9.9; замечание 36 к b1.6): название, БИН/ИИН, адрес, часовой пояс;
/// страна и валюта — только просмотр; язык программы и чека — русский (казахский — позже).
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct CompanyView {
    pub name: String,
    pub tax_id: String,
    pub address: Option<String>,
    pub timezone: String,
    pub ui_lang: String,
    pub region: RegionInfo,
    /// «Пол новых товаров»: `female`, `male` или не заполнять (ADR-0036 п. 3).
    pub new_product_gender: Option<String>,
    /// Организация и город — для шапки печатных документов; правятся в «Контактах» и «Организации».
    pub city: String,
    pub legal_name: String,
    /// Часы работы и контакты — для шапки чека (замечание 559); правятся в `CompanyDetails`.
    pub work_hours: Option<WorkHours>,
    pub phone: Option<String>,
    pub whatsapp: Option<String>,
    pub instagram: Option<String>,
}

/// Часы работы: одни на все рабочие дни, выходные — списком (`mon` … `sun`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct WorkHours {
    pub from: String,
    pub to: String,
    pub days_off: Vec<String>,
}

/// «Компания»: контакты магазина и реквизиты организации (ТЗ 6.2; ADR-0068).
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct CompanyDetails {
    pub city: String,
    pub phone: Option<String>,
    pub whatsapp: Option<String>,
    /// Имя аккаунта без «@».
    pub instagram: Option<String>,
    pub work_hours: Option<WorkHours>,
    /// Форма организации — код из пакета страны: `kz_ip`, `kz_too`.
    pub legal_form: String,
    pub legal_name: String,
    pub vat_payer: bool,
    /// Ставка НДС в сотых процента: 16 % — 1600.
    pub vat_rate_bp: Option<i32>,
    pub bank_name: Option<String>,
    pub iban: Option<String>,
    pub bic: Option<String>,
}

/// Логотип магазина (ADR-0089): `logo_file_id` — готовая картинка для круга, `source_file_id` и `crop` — исходник и кадр
/// для повторной правки. Без `logo_file_id` логотипа нет.
#[derive(Debug, Clone, Default, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct CompanyLogo {
    pub logo_file_id: Option<Uuid>,
    pub source_file_id: Option<Uuid>,
    pub crop: Option<LogoCrop>,
}

/// Запуск программы магазина (ADR-0089): анимация логотипа и шрифт названия, коды — из списков ниже.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct StoreLook {
    pub animation: String,
    pub font: String,
}

/// Анимации и шрифты запуска; вид каждого — `public/boot-scenes.js` и `boot.js` интерфейса.
pub const START_ANIMATIONS: [&str; 11] = [
    "stroke", "firework", "lace", "ribbon", "flight", "flower", "neon", "curtain", "box", "pulse", "medal",
];
pub const NAME_FONTS: [&str; 9] = [
    "inter",
    "montserrat",
    "oswald",
    "comfortaa",
    "cormorant",
    "yeseva",
    "lobster",
    "caveat",
    "pacifico",
];

/// Кадр логотипа в десятитысячных долях стороны кадра: ширина исходника и сдвиг его середины от середины круга.
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct LogoCrop {
    pub scale: i32,
    pub x: i32,
    pub y: i32,
    /// Фон круга: `#rrggbb`.
    pub background: String,
}

/// Сохранить «Магазин и регион»: название, БИН/ИИН, адрес, часовой пояс.
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct CompanyInput {
    pub name: String,
    pub tax_id: String,
    pub address: Option<String>,
    pub timezone: String,
    /// «Пол новых товаров»: `female`, `male` или `None` — не заполнять.
    #[serde(default)]
    pub new_product_gender: Option<String>,
}

#[cfg(test)]
mod number_tests {
    use super::NumberSettings;

    /// Замечание 593: цены без тиынов — и средний чек без них.
    #[test]
    fn averages_follow_price_decimals() {
        let with = |price_decimals| NumberSettings {
            price_decimals,
            ..NumberSettings::default()
        };
        assert_eq!(
            [0, 1, 2].map(|d| with(d).rounded(1_602_857)),
            [1_602_900, 1_602_860, 1_602_857]
        );
        assert_eq!(with(0).rounded(-150), -200);
        assert_eq!(with(0).rounded(149), 100);
    }
}
