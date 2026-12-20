//! Уведомления (ТЗ §8.1 «Решение владельца 20.12.2026 (уведомления)»; ADR-0046): реестр событий задан в программе,
//! пользователь событий не создаёт.

use serde::{Deserialize, Serialize};
use ts_rs::TS;
use uuid::Uuid;

use crate::RoleCode;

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
    pub name: &'static str,
    pub level: Level,
    /// Уровень закреплён — в настройках не меняется.
    pub pinned: bool,
    /// Порог по умолчанию (единицы — в `threshold_unit`), `None` — без порога.
    pub threshold: Option<i64>,
    pub threshold_unit: &'static str,
    pub recipients: Recipients,
}

const OWNER_MANAGER: &[RoleCode] = &[RoleCode::Owner, RoleCode::Manager];

/// Реестр событий по умолчанию (ADR-0046 п. 2).
pub const EVENTS: &[EventDef] = &[
    EventDef {
        code: "pos.shift_diff",
        section: Section::Pos,
        name: "Смена закрыта с расхождением",
        level: Level::Error,
        pinned: true,
        threshold: Some(0),
        threshold_unit: "tiyn",
        recipients: Recipients::Roles(OWNER_MANAGER),
    },
    EventDef {
        code: "pos.shift_open",
        section: Section::Pos,
        name: "Смена не закрыта",
        level: Level::Warning,
        pinned: false,
        threshold: Some(23 * 60),
        threshold_unit: "minute_of_day",
        recipients: Recipients::Roles(OWNER_MANAGER),
    },
    EventDef {
        code: "pos.return",
        section: Section::Pos,
        name: "Возврат",
        level: Level::Warning,
        pinned: false,
        threshold: Some(2_000_000),
        threshold_unit: "tiyn",
        recipients: Recipients::Roles(OWNER_MANAGER),
    },
    EventDef {
        code: "pos.manual_discount",
        section: Section::Pos,
        name: "Ручная скидка",
        level: Level::Warning,
        pinned: false,
        threshold: Some(500_000),
        threshold_unit: "tiyn",
        recipients: Recipients::Roles(OWNER_MANAGER),
    },
    EventDef {
        code: "stock.negative",
        section: Section::Stock,
        name: "Остаток ушёл в минус",
        level: Level::Warning,
        pinned: false,
        threshold: None,
        threshold_unit: "",
        recipients: Recipients::Roles(OWNER_MANAGER),
    },
    EventDef {
        code: "stock.low",
        section: Section::Stock,
        name: "Размер заканчивается",
        level: Level::Info,
        pinned: false,
        threshold: Some(2),
        threshold_unit: "qty",
        recipients: Recipients::Roles(OWNER_MANAGER),
    },
    EventDef {
        code: "staff.wrong_pin",
        section: Section::Staff,
        name: "Неверный PIN-код подряд",
        level: Level::Error,
        pinned: false,
        threshold: Some(5),
        threshold_unit: "times",
        recipients: Recipients::Roles(&[RoleCode::Owner]),
    },
    EventDef {
        code: "system.offline",
        section: Section::System,
        name: "Нет связи",
        level: Level::Error,
        pinned: true,
        threshold: Some(60),
        threshold_unit: "minutes",
        recipients: Recipients::All,
    },
    EventDef {
        code: "system.backup_failed",
        section: Section::System,
        name: "Резервная копия не создана",
        level: Level::Error,
        pinned: false,
        threshold: None,
        threshold_unit: "",
        recipients: Recipients::All,
    },
    EventDef {
        code: "system.printer",
        section: Section::System,
        name: "Принтер не отвечает",
        level: Level::Warning,
        pinned: false,
        threshold: None,
        threshold_unit: "",
        recipients: Recipients::All,
    },
    EventDef {
        code: "system.export_ready",
        section: Section::System,
        name: "Выгрузка готова",
        level: Level::Info,
        pinned: false,
        threshold: None,
        threshold_unit: "",
        recipients: Recipients::Requester,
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
    pub store: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct NotificationList {
    pub items: Vec<NotificationView>,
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
    pub limit: Option<i32>,
}
