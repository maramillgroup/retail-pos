//! Журнал аудита (ТЗ 1.4 П5, 4.3, 6.2 `audit_log`): только добавление записей.

use platform::{AppResult, Ctx};
use serde::Serialize;
use serde_json::Value;
use sqlx::PgConnection;
use uuid::Uuid;

#[derive(Clone, Copy, Debug)]
pub enum Action {
    Create,
    Update,
    Post,
    Unpost,
    Delete,
    Login,
    Print,
    Export,
    ViewPd,
}

impl Action {
    fn as_str(self) -> &'static str {
        match self {
            Action::Create => "create",
            Action::Update => "update",
            Action::Post => "post",
            Action::Unpost => "unpost",
            Action::Delete => "delete",
            Action::Login => "login",
            Action::Print => "print",
            Action::Export => "export",
            Action::ViewPd => "view_pd",
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Confirmed {
    Badge,
    Pin,
    /// Face ID или отпечаток на телефоне (ADR-0096). В таблицах — `pin`: другого значения не примет база компьютера
    /// с прежней версией программы; в журнале его отличает пометка `face` в подробностях.
    Face,
    None,
}

impl Confirmed {
    pub fn as_str(self) -> &'static str {
        match self {
            Confirmed::Badge => "badge",
            Confirmed::Pin | Confirmed::Face => "pin",
            Confirmed::None => "none",
        }
    }

    /// Способ из запроса другого устройства; неизвестный — «без подтверждения».
    pub fn from_code(code: Option<&str>) -> Confirmed {
        match code {
            Some("badge") => Confirmed::Badge,
            Some("pin") => Confirmed::Pin,
            Some("face") => Confirmed::Face,
            _ => Confirmed::None,
        }
    }

    /// Код вместе с Face ID — для ответов и запросов, но не для таблиц.
    pub fn code(self) -> &'static str {
        match self {
            Confirmed::Face => "face",
            other => other.as_str(),
        }
    }
}

pub struct Entry<'a> {
    pub tenant_id: Uuid,
    pub user_id: Option<Uuid>,
    pub device_id: Option<Uuid>,
    pub entity: &'a str,
    pub entity_id: Uuid,
    pub action: Action,
    pub confirmed_by: Confirmed,
    pub diff: Option<serde_json::Value>,
    pub comment: Option<&'a str>,
}

/// «Было — стало» одного поля. Значения — строками, как у `EmployeeChange`: число, дата `2026-12-29`, `true`, код из
/// перечня; подпись поля и вид значения знает модуль `history`.
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct Change {
    pub field: String,
    /// К чему относится строка, если полей в записи много: «Ботильоны замша · 38».
    #[serde(skip_serializing_if = "Option::is_none")]
    pub item: Option<String>,
    pub old: Option<String>,
    pub new: Option<String>,
}

impl Change {
    /// `None`, если значение прежнее.
    pub fn new(field: &str, old: Option<String>, new: Option<String>) -> Option<Change> {
        let clean = |v: Option<String>| v.filter(|v| !v.is_empty());
        let (old, new) = (clean(old), clean(new));
        (old != new).then(|| Change {
            field: field.to_owned(),
            item: None,
            old,
            new,
        })
    }

    pub fn of(mut self, item: &str) -> Change {
        self.item = Some(item.to_owned());
        self
    }
}

/// Изменённые поля двух одинаковых по составу значений (настройки, карточки); вложенные поля — через точку.
pub fn changes(old: &impl Serialize, new: &impl Serialize) -> AppResult<Vec<Change>> {
    fn text(v: &Value) -> Option<String> {
        match v {
            Value::Null => None,
            Value::String(s) => Some(s.clone()),
            Value::Array(a) => Some(a.iter().filter_map(text).collect::<Vec<_>>().join(", ")),
            other => Some(other.to_string()),
        }
    }
    fn walk(name: &str, old: &Value, new: &Value, out: &mut Vec<Change>) {
        let empty = serde_json::Map::new();
        let fields = match (old, new) {
            (Value::Object(a), Value::Object(b)) => (a, b),
            (Value::Object(a), Value::Null) => (a, &empty),
            (Value::Null, Value::Object(b)) => (&empty, b),
            _ => return out.extend(Change::new(name, text(old), text(new))),
        };
        let mut names: Vec<&String> = fields.0.keys().chain(fields.1.keys()).collect();
        names.sort();
        names.dedup();
        for k in names {
            let name = if name.is_empty() {
                k.clone()
            } else {
                format!("{name}.{k}")
            };
            let of = |m: &serde_json::Map<String, Value>| m.get(k).cloned().unwrap_or(Value::Null);
            walk(&name, &of(fields.0), &of(fields.1), out);
        }
    }
    let value = |e: serde_json::Error| platform::AppError::Internal(e.to_string());
    let (old, new) = (
        serde_json::to_value(old).map_err(value)?,
        serde_json::to_value(new).map_err(value)?,
    );
    let mut out = Vec::new();
    walk("", &old, &new, &mut out);
    Ok(out)
}

/// Изменение настройки магазина: `event` — какая настройка. Ничего не изменилось — записи нет.
pub async fn setting(conn: &mut PgConnection, ctx: &Ctx, event: &str, changes: Vec<Change>) -> AppResult<()> {
    if changes.is_empty() {
        return Ok(());
    }
    record(
        conn,
        Entry {
            tenant_id: ctx.tenant_id,
            user_id: ctx.user_id,
            device_id: ctx.device_id,
            entity: "settings",
            entity_id: ctx.tenant_id,
            action: Action::Update,
            confirmed_by: Confirmed::None,
            diff: Some(serde_json::json!({ "event": event, "changes": changes })),
            comment: None,
        },
    )
    .await
}

/// Пишет запись в журнал в той же транзакции, что и само действие. Роль сотрудника — на момент действия: потом её могут
/// сменить или удалить.
pub async fn record(conn: &mut PgConnection, mut e: Entry<'_>) -> AppResult<()> {
    if e.confirmed_by == Confirmed::Face {
        let diff = e.diff.get_or_insert_with(|| serde_json::json!({}));
        if let Some(fields) = diff.as_object_mut() {
            fields.insert("face".into(), true.into());
        }
    }
    sqlx::query(
        "INSERT INTO audit_log (id, tenant_id, user_id, device_id, entity, entity_id, action, confirmed_by, diff, comment)
         SELECT $1, $2, $3, $4, $5, $6, $7, $8,
                CASE WHEN r.name IS NULL THEN $9::jsonb
                     ELSE jsonb_build_object('role', r.name) || COALESCE($9::jsonb, '{}') END, $10
         FROM (SELECT) one
         LEFT JOIN users u ON u.id = $3
         LEFT JOIN roles r ON r.id = u.role_id",
    )
    .bind(Uuid::now_v7())
    .bind(e.tenant_id)
    .bind(e.user_id)
    .bind(e.device_id)
    .bind(e.entity)
    .bind(e.entity_id)
    .bind(e.action.as_str())
    .bind(e.confirmed_by.as_str())
    .bind(e.diff)
    .bind(e.comment)
    .execute(conn)
    .await?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_changed_fields_are_listed() {
        let old = serde_json::json!({ "a": 1, "b": "x", "c": { "d": true, "e": null }, "f": [] });
        let new = serde_json::json!({ "a": 1, "b": "", "c": { "d": false, "e": null }, "f": ["1", "2"] });
        let list = changes(&old, &new).unwrap();
        let row = |f: &str, old: Option<&str>, new: Option<&str>| Change {
            field: f.into(),
            item: None,
            old: old.map(str::to_owned),
            new: new.map(str::to_owned),
        };
        assert_eq!(
            list,
            vec![
                row("b", Some("x"), None),
                row("c.d", Some("true"), Some("false")),
                row("f", None, Some("1, 2")),
            ]
        );
    }
}
