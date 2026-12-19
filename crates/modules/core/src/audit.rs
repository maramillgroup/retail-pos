//! Журнал аудита (ТЗ 1.4 П5, 4.3, 6.2 `audit_log`): только добавление записей.

use platform::AppResult;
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
    None,
}

impl Confirmed {
    pub fn as_str(self) -> &'static str {
        match self {
            Confirmed::Badge => "badge",
            Confirmed::Pin => "pin",
            Confirmed::None => "none",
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

/// Пишет запись в журнал в той же транзакции, что и само действие.
pub async fn record(conn: &mut PgConnection, e: Entry<'_>) -> AppResult<()> {
    sqlx::query!(
        r#"INSERT INTO audit_log (id, tenant_id, user_id, device_id, entity, entity_id, action, confirmed_by, diff, comment)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)"#,
        Uuid::now_v7(),
        e.tenant_id,
        e.user_id,
        e.device_id,
        e.entity,
        e.entity_id,
        e.action.as_str(),
        e.confirmed_by.as_str(),
        e.diff,
        e.comment,
    )
    .execute(conn)
    .await?;
    Ok(())
}
