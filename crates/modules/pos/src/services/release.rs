//! Сотрудник потерял доступ к кассе — доступ закрыт или в роли нет права продавать: его работа на открытой смене
//! заканчивается (замечание 705). Продажи и часы до этой минуты остаются.

use std::sync::Arc;

use contracts::events::RIGHTS_CHANGED;
use module_core::audit::{self, Action, Confirmed};
use module_core::outbox::Handler;
use platform::AppResult;
use serde_json::{Value, json};
use sqlx::PgConnection;
use uuid::Uuid;

/// Закончить работу тех, кто продавать больше не может: одного сотрудника (`user`) или всех с этой ролью (`role`).
/// `by` — кто закрыл доступ или изменил права.
pub async fn release(
    conn: &mut PgConnection,
    user: Option<Uuid>,
    role: Option<Uuid>,
    by: Option<Uuid>,
) -> AppResult<usize> {
    let ended: Vec<(Uuid, Uuid, Uuid)> = sqlx::query_as(
        "UPDATE shift_staff st SET ended_at = greatest(now(), st.started_at) FROM users u
         WHERE u.id = st.user_id AND st.ended_at IS NULL AND (u.id = $1 OR u.role_id = $2)
           AND (u.access_closed_at IS NOT NULL
                OR NOT EXISTS (SELECT FROM role_permissions p WHERE p.role_id = u.role_id AND p.permission = 'pos.sell'))
         RETURNING st.tenant_id, st.shift_id, st.user_id",
    )
    .bind(user)
    .bind(role)
    .fetch_all(&mut *conn)
    .await?;
    // На смене вне кассы право продавать ни при чём: заканчивается только закрытым доступом (ADR-0128).
    let off_till: Vec<(Uuid, Uuid, Uuid)> = sqlx::query_as(
        "UPDATE duty_marks d SET ended_at = greatest(now(), d.started_at) FROM users u
         WHERE u.id = d.user_id AND d.ended_at IS NULL AND u.id = $1 AND u.access_closed_at IS NOT NULL
         RETURNING d.tenant_id, d.id, d.user_id",
    )
    .bind(user)
    .fetch_all(&mut *conn)
    .await?;
    for (tenant_id, shift, who) in ended.iter().chain(&off_till) {
        audit::record(
            conn,
            audit::Entry {
                tenant_id: *tenant_id,
                user_id: by,
                device_id: None,
                entity: "shift_staff",
                entity_id: *shift,
                action: Action::Update,
                confirmed_by: Confirmed::None,
                diff: Some(json!({ "user_id": who, "ended": true, "event": "no_access" })),
                comment: None,
            },
        )
        .await?;
    }
    Ok(ended.len())
}

/// Изменили права роли или роль сотрудника.
pub fn handlers() -> Vec<Handler> {
    vec![Arc::new(|conn, event, payload| {
        Box::pin(async move {
            if event == RIGHTS_CHANGED {
                let id = |k: &str| {
                    payload
                        .get(k)
                        .and_then(Value::as_str)
                        .and_then(|v| v.parse::<Uuid>().ok())
                };
                release(conn, id("employee_id"), id("role_id"), id("user_id")).await?;
            }
            Ok(())
        })
    })]
}
