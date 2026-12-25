//! Уведомления (ТЗ §8.1 «Решение владельца 20.12.2026 (уведомления)»; ADR-0046): реестр событий задан в программе,
//! пользователь событий не создаёт.

use serde::{Deserialize, Serialize};
use ts_rs::TS;
use uuid::Uuid;

use crate::{Permission, RoleCode};

/// Раздел события.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Section {
    Pos,
    Stock,
    Staff,
    System,
}

impl Section {
    pub fn code(self) -> &'static str {
        match self {
            Section::Pos => "pos",
            Section::Stock => "stock",
            Section::Staff => "staff",
            Section::System => "system",
        }
    }
}

/// Уровень: Ошибка / Предупреждение / Информация.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Level {
    Error,
    Warning,
    Info,
}

impl Level {
    pub fn code(self) -> &'static str {
        match self {
            Level::Error => "error",
            Level::Warning => "warning",
            Level::Info => "info",
        }
    }
}

/// Кто получает по умолчанию.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Recipients {
    /// Роли по коду (владелец, управляющий…); свои роли — по настройке.
    Roles(&'static [RoleCode]),
    /// Все роли с этим правом, в том числе свои: событие нужно тем, кто может с ним что-то сделать (ADR-0081).
    With(Permission),
    /// Все роли, снять нельзя (системные ошибки).
    All,
    /// Только тот, кто запросил (выгрузка).
    Requester,
}

/// Событие реестра.
#[derive(Debug, Clone, Copy)]
pub struct EventDef {
    pub code: &'static str,
    pub section: Section,
    pub level: Level,
    /// Уровень закреплён — в настройках не меняется.
    pub pinned: bool,
    /// Порог по умолчанию (единицы — в `threshold_unit`), `None` — без порога.
    pub threshold: Option<i64>,
    pub threshold_unit: &'static str,
    pub recipients: Recipients,
    /// Каналы по умолчанию: в программе, на компьютере (системное уведомление), в Telegram (макет SetNotify).
    pub channels: [bool; 3],
}

impl EventDef {
    fn key(&self, part: &str) -> String {
        format!("event-{}-{part}", self.code.replace(['.', '_'], "-"))
    }

    pub fn name(&self) -> &'static str {
        i18n::tr(&self.key("name"))
    }

    /// Подпись в «Настройки › Уведомления» (с предлогом порога: «Возврат дороже»).
    pub fn label(&self) -> &'static str {
        i18n::tr(&self.key("label"))
    }
}

const OWNER_MANAGER: &[RoleCode] = &[RoleCode::Owner, RoleCode::Manager];

/// Реестр событий по умолчанию (ADR-0046 п. 2).
pub const EVENTS: &[EventDef] = &[
    EventDef {
        code: "pos.shift_diff",
        section: Section::Pos,
        level: Level::Error,
        pinned: true,
        threshold: Some(0),
        threshold_unit: "tiyn",
        recipients: Recipients::Roles(OWNER_MANAGER),
        channels: [true, true, true],
    },
    EventDef {
        code: "pos.shift_open",
        section: Section::Pos,
        level: Level::Warning,
        pinned: false,
        threshold: Some(23 * 60),
        threshold_unit: "minute_of_day",
        recipients: Recipients::Roles(OWNER_MANAGER),
        channels: [true, false, false],
    },
    EventDef {
        code: "pos.return",
        section: Section::Pos,
        level: Level::Warning,
        pinned: false,
        threshold: Some(2_000_000),
        threshold_unit: "tiyn",
        recipients: Recipients::Roles(OWNER_MANAGER),
        channels: [true, false, true],
    },
    EventDef {
        code: "pos.manual_discount",
        section: Section::Pos,
        level: Level::Warning,
        pinned: false,
        threshold: Some(500_000),
        threshold_unit: "tiyn",
        recipients: Recipients::Roles(OWNER_MANAGER),
        channels: [true, false, true],
    },
    EventDef {
        code: "pos.return_twice",
        section: Section::Pos,
        level: Level::Warning,
        pinned: false,
        threshold: None,
        threshold_unit: "",
        recipients: Recipients::Roles(OWNER_MANAGER),
        channels: [true, false, true],
    },
    EventDef {
        code: "pos.shift_moved",
        section: Section::Pos,
        level: Level::Warning,
        pinned: false,
        threshold: None,
        threshold_unit: "",
        recipients: Recipients::Roles(OWNER_MANAGER),
        channels: [true, false, true],
    },
    EventDef {
        code: "pos.shift_late",
        section: Section::Pos,
        level: Level::Warning,
        pinned: false,
        threshold: None,
        threshold_unit: "",
        recipients: Recipients::Roles(OWNER_MANAGER),
        channels: [true, false, true],
    },
    EventDef {
        code: "orders.new",
        section: Section::Pos,
        level: Level::Info,
        pinned: false,
        threshold: None,
        threshold_unit: "",
        recipients: Recipients::With(Permission::SalesOrdersManage),
        channels: [true, true, true],
    },
    EventDef {
        code: "orders.short",
        section: Section::Pos,
        level: Level::Warning,
        pinned: false,
        threshold: None,
        threshold_unit: "",
        recipients: Recipients::With(Permission::SalesOrdersManage),
        channels: [true, false, true],
    },
    EventDef {
        code: "orders.waiting",
        section: Section::Pos,
        level: Level::Warning,
        pinned: false,
        threshold: Some(3),
        threshold_unit: "days",
        recipients: Recipients::Roles(OWNER_MANAGER),
        channels: [true, false, false],
    },
    EventDef {
        code: "promos.new",
        section: Section::Pos,
        level: Level::Info,
        pinned: false,
        threshold: None,
        threshold_unit: "",
        recipients: Recipients::Roles(&[RoleCode::Owner]),
        channels: [true, false, true],
    },
    EventDef {
        code: "stock.price_conflict",
        section: Section::Stock,
        level: Level::Warning,
        pinned: false,
        threshold: None,
        threshold_unit: "",
        recipients: Recipients::Roles(&[RoleCode::Owner]),
        channels: [true, false, true],
    },
    EventDef {
        code: "stock.negative",
        section: Section::Stock,
        level: Level::Warning,
        pinned: false,
        threshold: None,
        threshold_unit: "",
        recipients: Recipients::Roles(OWNER_MANAGER),
        channels: [true, false, false],
    },
    EventDef {
        code: "stock.low",
        section: Section::Stock,
        level: Level::Info,
        pinned: false,
        threshold: Some(2),
        threshold_unit: "qty",
        recipients: Recipients::Roles(OWNER_MANAGER),
        channels: [true, false, false],
    },
    EventDef {
        code: "staff.wrong_pin",
        section: Section::Staff,
        level: Level::Error,
        pinned: false,
        threshold: Some(5),
        threshold_unit: "times",
        recipients: Recipients::Roles(&[RoleCode::Owner]),
        channels: [true, true, true],
    },
    EventDef {
        code: "system.offline",
        section: Section::System,
        level: Level::Error,
        pinned: true,
        threshold: Some(60),
        threshold_unit: "minutes",
        recipients: Recipients::All,
        channels: [true, true, true],
    },
    EventDef {
        code: "system.backup_failed",
        section: Section::System,
        level: Level::Error,
        pinned: false,
        threshold: None,
        threshold_unit: "",
        recipients: Recipients::All,
        channels: [true, false, true],
    },
    EventDef {
        code: "system.sync_held",
        section: Section::System,
        level: Level::Error,
        pinned: true,
        threshold: None,
        threshold_unit: "",
        recipients: Recipients::Roles(&[RoleCode::Owner]),
        channels: [true, true, true],
    },
    // Сервер на ПК не запустился (ADR-0074): сообщает программа на компьютере.
    EventDef {
        code: "system.pc_server",
        section: Section::System,
        level: Level::Error,
        pinned: false,
        threshold: None,
        threshold_unit: "",
        recipients: Recipients::Roles(OWNER_MANAGER),
        channels: [true, true, true],
    },
    EventDef {
        code: "system.printer",
        section: Section::System,
        level: Level::Warning,
        pinned: false,
        threshold: None,
        threshold_unit: "",
        recipients: Recipients::All,
        channels: [true, true, false],
    },
    EventDef {
        code: "assistant.budget",
        section: Section::System,
        level: Level::Warning,
        pinned: false,
        threshold: None,
        threshold_unit: "",
        recipients: Recipients::Roles(&[RoleCode::Owner]),
        channels: [true, false, true],
    },
    EventDef {
        code: "assistant.asks_limit",
        section: Section::System,
        level: Level::Info,
        pinned: false,
        threshold: None,
        threshold_unit: "",
        recipients: Recipients::Roles(&[RoleCode::Owner]),
        channels: [true, false, true],
    },
    EventDef {
        code: "assistant.ticket_reply",
        section: Section::System,
        level: Level::Info,
        pinned: false,
        threshold: None,
        threshold_unit: "",
        recipients: Recipients::Requester,
        channels: [true, true, true],
    },
    EventDef {
        code: "system.export_ready",
        section: Section::System,
        level: Level::Info,
        pinned: false,
        threshold: None,
        threshold_unit: "",
        recipients: Recipients::Requester,
        channels: [true, true, false],
    },
];

pub fn event(code: &str) -> Option<&'static EventDef> {
    EVENTS.iter().find(|e| e.code == code)
}

/// Уведомление в центре уведомлений и журнале — у вошедшего сотрудника.
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct NotificationView {
    pub id: Uuid,
    pub event: String,
    /// `pos` / `stock` / `staff` / `system`.
    pub section: String,
    /// `error` / `warning` / `info`.
    pub level: String,
    /// «объект — событие — величина».
    pub title: String,
    pub sub: String,
    pub at: String,
    pub read: bool,
    /// Куда ведёт нажатие: вид объекта (`shift`, `product`, `employee`…) и его id.
    pub object_kind: String,
    pub object_id: Option<Uuid>,
    /// Показать системным уведомлением Windows / macOS, если программа свёрнута (каналы роли и «Мои каналы»).
    pub desktop: bool,
    pub store: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct NotificationList {
    pub items: Vec<NotificationView>,
    #[ts(type = "number")]
    pub unread: i64,
    /// Магазинов у компании больше одного — в строке показывается магазин.
    pub many_stores: bool,
}

/// Отбор центра уведомлений и журнала.
#[derive(Debug, Clone, Default, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct NotificationQuery {
    /// Только непрочитанные.
    #[serde(default)]
    pub unread: bool,
    /// Статус в журнале: `unread` / `read`.
    pub status: Option<String>,
    pub section: Option<String>,
    pub level: Option<String>,
    pub q: Option<String>,
    /// За сколько дней (журнал: 1 / 7 / 30 / 90).
    pub days: Option<i32>,
    /// Период по дням магазина «ГГГГ-ММ-ДД»: «Вчера» и свой период (замечание 340).
    pub from: Option<String>,
    pub to: Option<String>,
    pub limit: Option<i32>,
}

/// Событие в «Настройки › Уведомления» для выбранной роли (макет SetNotify).
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct NotifyEventSetting {
    pub code: String,
    /// `pos` / `stock` / `staff` / `system`.
    pub section: String,
    pub label: String,
    /// Единицы порога: `tiyn`, `minute_of_day`, `qty`, `times`, `minutes`; пусто — без порога.
    pub unit: String,
    #[ts(type = "number | null")]
    pub threshold: Option<i64>,
    pub level: String,
    /// Уровень закреплён (расхождение на закрытии смены, нет связи).
    pub pinned: bool,
    pub receive: bool,
    /// Системную ошибку получают все роли — снять нельзя.
    pub receive_locked: bool,
    pub in_app: bool,
    pub desktop: bool,
    pub telegram: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct NotifyRoleOption {
    pub id: Uuid,
    pub name: String,
}

/// «Мои каналы» — личные, от роли не зависят.
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct NotifyMine {
    /// Системные уведомления Windows и macOS.
    pub desktop: bool,
    /// Тихие часы Telegram: минуты от начала суток.
    pub quiet_from: i32,
    pub quiet_to: i32,
    /// Telegram привязан — имя в Telegram; `None` — не подключён.
    pub telegram: Option<String>,
    /// Бот Telegram сервера («@имя_бота»); `None` — Telegram на сервере не настроен.
    pub bot: Option<String>,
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
    pub roles: Vec<NotifyRoleOption>,
    pub role_id: Uuid,
    /// Есть право «Настройки уведомлений»: выбор роли, порог и уровень.
    pub can_manage: bool,
    pub events: Vec<NotifyEventSetting>,
    pub mine: NotifyMine,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct NotifySettingsQuery {
    pub role_id: Option<Uuid>,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct NotifyEventInput {
    pub code: String,
    #[ts(type = "number | null")]
    pub threshold: Option<i64>,
    pub level: String,
    pub receive: bool,
    pub in_app: bool,
    pub desktop: bool,
    pub telegram: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct NotifyMineInput {
    pub desktop: bool,
    pub quiet_from: i32,
    pub quiet_to: i32,
}

/// «Сохранить» в «Настройки › Уведомления».
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct SaveNotifySettings {
    pub role_id: Uuid,
    pub events: Vec<NotifyEventInput>,
    pub mine: NotifyMineInput,
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn every_event_has_a_name_and_a_label() {
        for e in EVENTS {
            assert!(e.name() != "—" && e.label() != "—", "{}", e.code);
        }
    }
}
