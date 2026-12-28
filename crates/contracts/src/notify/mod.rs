//! Уведомления (ТЗ §8.1 «Решение владельца 20.12.2026 (уведомления)»; ADR-0046): реестр событий задан в программе,
//! пользователь событий не создаёт.

use serde::{Deserialize, Serialize};
use ts_rs::TS;
use uuid::Uuid;

use crate::Many;

use crate::{Permission, RoleCode};

mod events;

pub use events::EVENTS;

/// Раздел события.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Section {
    Pos,
    Orders,
    Stock,
    /// Персонал и финансы.
    Staff,
    System,
}

impl Section {
    pub fn code(self) -> &'static str {
        match self {
            Section::Pos => "pos",
            Section::Orders => "orders",
            Section::Stock => "stock",
            Section::Staff => "staff",
            Section::System => "system",
        }
    }
}

/// Тип события (ADR-0084): у события он один и в настройках не меняется.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Level {
    /// Ошибки: сбой или расхождение.
    Error,
    /// Предупреждения: требуется действие.
    Warning,
    /// Контроль операций: действия сотрудников с деньгами, товаром и доступом.
    Control,
    /// Информация: сведения, не требующие действий.
    Info,
    /// Подтверждения: сотруднику о проведённой им операции; в непрочитанные не входят.
    Confirm,
}

impl Level {
    pub fn code(self) -> &'static str {
        match self {
            Level::Error => "error",
            Level::Warning => "warning",
            Level::Control => "control",
            Level::Info => "info",
            Level::Confirm => "confirm",
        }
    }
}

/// Периодичность.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Freq {
    Off,
    /// Сразу; для дня рождения — в сам день.
    Now,
    /// Раз в день сводкой.
    Day,
    /// Раз в неделю сводкой.
    Week,
    /// За 3 дня и в сам день.
    Lead,
}

impl Freq {
    pub fn code(self) -> &'static str {
        match self {
            Freq::Off => "off",
            Freq::Now => "now",
            Freq::Day => "day",
            Freq::Week => "week",
            Freq::Lead => "lead",
        }
    }

    pub fn parse(code: &str) -> Option<Freq> {
        [Freq::Off, Freq::Now, Freq::Day, Freq::Week, Freq::Lead]
            .into_iter()
            .find(|f| f.code() == code)
    }
}

/// Где показывать: в программе, в кассе, системным уведомлением компьютера, в Telegram.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub struct Places {
    pub app: bool,
    pub till: bool,
    pub desktop: bool,
    pub telegram: bool,
}

impl Places {
    pub fn any(self) -> bool {
        self.app || self.till || self.desktop || self.telegram
    }
}

/// Настройка события у роли.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Rule {
    pub freq: Freq,
    pub places: Places,
}

/// Событие выключено; при включении — в программе.
pub const OFF: Rule = Rule {
    freq: Freq::Off,
    places: Places {
        app: true,
        till: false,
        desktop: false,
        telegram: false,
    },
};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Audience {
    /// Все сотрудники ролей, у которых событие включено.
    Roles,
    /// Один сотрудник: кто провёл операцию или запросил.
    Requester,
}

/// Событие реестра.
#[derive(Debug, Clone, Copy)]
pub struct EventDef {
    pub code: &'static str,
    pub section: Section,
    pub level: Level,
    /// Порог по умолчанию (единицы — в `threshold_unit`), `None` — без порога.
    pub threshold: Option<i64>,
    pub threshold_unit: &'static str,
    pub audience: Audience,
    /// Можно показывать в кассе: событие о текущей работе.
    pub till: bool,
    /// Настройки по умолчанию: владелец, управляющий, продавец.
    pub rules: [Rule; 3],
}

impl EventDef {
    pub fn name(&self) -> &'static str {
        i18n::tr(&format!("event-{}-name", self.code.replace(['.', '_'], "-")))
    }

    /// Настройка роли, пока её не меняли. Роль, созданная магазином, начинает с настроек продавца.
    pub fn rule(&self, role_code: &str) -> Rule {
        let i = [RoleCode::Owner, RoleCode::Manager]
            .iter()
            .position(|r| r.as_str() == role_code)
            .unwrap_or(2);
        self.rules[i]
    }

    /// Права, с любым из которых событие касается сотрудника; пусто — всех. Кладовщику без заказов и кассы о них не
    /// пишем (замечание 706).
    fn concerns(&self) -> &'static [Permission] {
        match (self.code, self.section) {
            (events::ASKED, _) => &[],
            ("promos.new", _) => &[Permission::SalesPromosManage],
            (_, Section::Orders) => &[Permission::SalesOrdersManage],
            (_, Section::Pos) => &[Permission::PosSell, Permission::MoneyCashView],
            (_, Section::Stock) => &[Permission::StockProductsView, Permission::StockInventoryCount],
            _ => &[],
        }
    }

    /// Может ли роль с этими правами получать событие.
    pub fn for_rights(&self, codes: &[String]) -> bool {
        let need = self.concerns();
        need.is_empty() || need.iter().any(|p| codes.iter().any(|c| c == p.code()))
    }

    /// Какую периодичность можно выбрать. Сводкой приходят только контроль операций и информация; заказы ждать не могут.
    pub fn freqs(&self) -> &'static [Freq] {
        if self.code == "staff.birthday" {
            return &[Freq::Lead, Freq::Now];
        }
        let digest = matches!(self.level, Level::Control | Level::Info)
            && self.section != Section::Orders
            && self.audience == Audience::Roles;
        if digest {
            &[Freq::Now, Freq::Day, Freq::Week]
        } else {
            &[Freq::Now]
        }
    }

    /// Есть в «Настройки › Уведомления».
    pub fn listed(&self) -> bool {
        self.code != events::EXPORT_READY && self.code != events::ASKED
    }
}

pub fn event(code: &str) -> Option<&'static EventDef> {
    EVENTS.iter().find(|e| e.code == code)
}

/// Уведомление в центре уведомлений и журнале — у вошедшего сотрудника.
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct NotificationView {
    pub id: Uuid,
    pub event: String,
    /// `pos` / `orders` / `stock` / `staff` / `system`.
    pub section: String,
    /// `error` / `warning` / `control` / `info` / `confirm`.
    pub level: String,
    /// «объект — событие — величина».
    pub title: String,
    pub sub: String,
    pub at: String,
    pub read: bool,
    /// Куда ведёт нажатие: вид объекта (`shift`, `product`, `employee`…) и его id.
    pub object_kind: String,
    pub object_id: Option<Uuid>,
    /// Показать системным уведомлением, если программа свёрнута: категория выбрана на этом устройстве.
    pub desktop: bool,
    /// Показывать в программе и в кассе.
    pub in_app: bool,
    pub till: bool,
    pub store: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct NotificationList {
    pub items: Vec<NotificationView>,
    #[ts(type = "number")]
    pub unread: i64,
    /// Непрочитанные уведомления кассы.
    #[ts(type = "number")]
    pub unread_till: i64,
    /// Магазинов у компании больше одного — в строке показывается магазин.
    pub many_stores: bool,
    /// Звук о новом: включён на этом устройстве, и сейчас не тихие часы.
    #[serde(default)]
    pub sound: bool,
}

/// Отбор центра уведомлений и журнала.
#[derive(Debug, Clone, Default, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct NotificationQuery {
    /// Только непрочитанные.
    #[serde(default)]
    pub unread: bool,
    /// Для показа новых: непрочитанные всех мест и подтверждения за последние минуты.
    #[serde(default)]
    pub news: bool,
    /// Программа сейчас на экране этого телефона: уведомления системы ему пока не нужны (замечание 1117).
    #[serde(default)]
    pub open: bool,
    /// Только уведомления кассы.
    #[serde(default)]
    pub till: bool,
    /// Статус в журнале: `unread` / `read`.
    pub status: Option<String>,
    #[serde(default)]
    #[ts(type = "string | null")]
    pub section: Many<String>,
    #[serde(default)]
    #[ts(type = "string | null")]
    pub level: Many<String>,
    /// Одно событие: журнал, открытый из сводки (замечание 570).
    pub event: Option<String>,
    pub q: Option<String>,
    /// За сколько дней (журнал: 1 / 7 / 30 / 90).
    pub days: Option<i32>,
    /// Период по дням магазина «ГГГГ-ММ-ДД»: «Вчера» и свой период (замечание 340).
    pub from: Option<String>,
    pub to: Option<String>,
    pub limit: Option<i32>,
}

/// Событие в «Настройки › Уведомления»: одно на магазин, получатели — внутри (ADR-0103).
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct NotifyEventSetting {
    pub code: String,
    pub section: String,
    pub level: String,
    pub name: String,
    /// Единицы порога: `tiyn`, `minute_of_day`, `qty`, `times`, `minutes`, `days`; пусто — без порога.
    pub unit: String,
    #[ts(type = "number | null")]
    pub threshold: Option<i64>,
    /// `off` / `now` / `day` / `week` / `lead`.
    pub freq: String,
    /// Периодичность на выбор, без `off`.
    pub freqs: Vec<String>,
    pub till: bool,
    /// Можно показывать в кассе.
    pub till_allowed: bool,
    /// Получает только тот, кто провёл операцию или запросил: «Кому» не выбирается.
    pub personal: bool,
    /// Всем, у кого есть право на раздел события, — и ролям, созданным позже.
    pub everyone: bool,
    pub roles: Vec<Uuid>,
    /// Отдельные сотрудники сверх ролей.
    pub users: Vec<Uuid>,
    /// Вошедший может менять событие: все его получатели — из ролей, которые ему доверены.
    pub editable: bool,
}

/// Время сводок — одно на магазин.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct NotifyDigest {
    /// Минуты от начала суток.
    pub minute: i32,
    /// Раз в неделю: 1 — понедельник, 7 — воскресенье.
    pub weekday: i32,
}

impl Default for NotifyDigest {
    fn default() -> Self {
        NotifyDigest {
            minute: 9 * 60,
            weekday: 1,
        }
    }
}

/// Роль в списке «Кому» и её сотрудники.
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct NotifyRoleOption {
    pub id: Uuid,
    pub name: String,
    pub users: Vec<NotifyUserOption>,
    /// События, на раздел которых у роли нет права: они ей не приходят (замечание 706).
    pub closed: Vec<String>,
    /// Вошедший может добавлять и убирать эту роль и её сотрудников.
    pub allowed: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct NotifyUserOption {
    pub id: Uuid,
    pub name: String,
}

/// Что и когда приходит на устройство: категории, звук, тихие часы (минуты от начала суток).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct NotifyDevice {
    /// Категории `CATEGORIES`; «Ошибки» приходят всегда.
    pub levels: Vec<String>,
    pub sound: bool,
    pub quiet_from: i32,
    pub quiet_to: i32,
}

impl Default for NotifyDevice {
    fn default() -> Self {
        NotifyDevice {
            levels: CATEGORIES.iter().map(|c| (*c).to_owned()).collect(),
            sound: true,
            quiet_from: 22 * 60,
            quiet_to: 8 * 60,
        }
    }
}

/// Категории в «Моих устройствах»: типы событий и сводки.
pub const CATEGORIES: [&str; 6] = ["error", "warning", "control", "confirm", "info", DIGEST];
/// Категория сводок.
pub const DIGEST: &str = "digest";

/// «Мои устройства» — личные, от роли не зависят.
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct NotifyMine {
    /// «Различные для моих устройств»: у каждого устройства свои настройки, меняются только на нём самом.
    pub differ: bool,
    /// Настройки устройства, с которого смотрят; `differ` выключен — общие.
    pub device: NotifyDevice,
    /// Категории, которые уходят в Telegram.
    pub telegram_levels: Vec<String>,
    /// Telegram привязан — имя в Telegram; `None` — не подключён.
    pub telegram: Option<String>,
    /// Бот Telegram сервера («@имя_бота»); `None` — Telegram на сервере не настроен.
    pub bot: Option<String>,
    /// Открытый ключ сервера для уведомлений на заблокированный экран телефона (ADR-0104); `None` — не настроены.
    pub push_key: Option<String>,
    /// Эти уведомления сотрудник включил на устройстве, с которого смотрит.
    pub push_here: bool,
    /// Устройство личное: на общем уведомлений на заблокированном экране нет (ADR-0107).
    pub own_device: bool,
}

/// Подписка телефона на уведомления: адрес у службы системы (Apple, Google) и ключи шифрования из браузера.
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct PushInput {
    pub endpoint: String,
    pub p256dh: String,
    pub auth: String,
}

/// О чём программа на экране телефона уже сказала сама (замечание 1117).
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct PushShown {
    /// Показанные уведомления: на экран телефона они второй раз не отправляются.
    #[serde(default)]
    pub ids: Vec<Uuid>,
    /// Программу закрыли или заблокировали телефон.
    #[serde(default)]
    pub closed: bool,
}

/// Одноразовый код привязки Telegram: отправить боту; действует 10 минут.
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct TelegramCode {
    pub code: String,
    pub bot: String,
    pub minutes: i32,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct NotifySettings {
    /// Есть право «Настройки уведомлений». Без него событий и ролей в ответе нет — только «Мои устройства».
    pub can_manage: bool,
    /// Право — на все роли: можно выбрать «Все» и менять время сводок.
    pub whole: bool,
    pub roles: Vec<NotifyRoleOption>,
    pub events: Vec<NotifyEventSetting>,
    pub digest: NotifyDigest,
    pub mine: NotifyMine,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct NotifyEventInput {
    pub code: String,
    #[ts(type = "number | null")]
    pub threshold: Option<i64>,
    pub freq: String,
    pub till: bool,
    pub everyone: bool,
    pub roles: Vec<Uuid>,
    pub users: Vec<Uuid>,
}

/// Правка «Моих устройств»: `null` — не менялось.
#[derive(Debug, Clone, Default, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct NotifyMineInput {
    pub differ: Option<bool>,
    pub device: Option<NotifyDevice>,
    pub telegram_levels: Option<Vec<String>>,
}

/// Правка в «Настройки › Уведомления»: присылается только изменённое, остальное остаётся как на сервере — с двух
/// компьютеров настройки друг друга не затирают (замечание 563). Порог события `null` — не менялся.
#[derive(Debug, Clone, Default, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct SaveNotifySettings {
    #[serde(default)]
    pub events: Vec<NotifyEventInput>,
    pub digest: Option<NotifyDigest>,
    pub mine: Option<NotifyMineInput>,
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn every_event_is_consistent() {
        for e in EVENTS {
            assert!(e.name() != "—", "{}", e.code);
            assert_eq!(EVENTS.iter().filter(|x| x.code == e.code).count(), 1, "{}", e.code);
            for r in e.rules {
                assert!(r.freq == Freq::Off || e.freqs().contains(&r.freq), "{}", e.code);
                assert!(r.places.any() && (e.till || !r.places.till), "{}", e.code);
                assert!(!r.places.telegram, "{}: Telegram включает владелец", e.code);
            }
            // Об ошибке по умолчанию узнаёт хотя бы владелец.
            assert!(e.level != Level::Error || e.rules[0].freq != Freq::Off, "{}", e.code);
        }
    }

    #[test]
    fn a_role_made_by_the_shop_starts_as_a_seller() {
        let e = event("pos.shift_open").unwrap();
        assert_eq!(e.rule("custom"), e.rule("seller"));
        assert_ne!(e.rule("custom"), e.rule("manager"));
    }
}
