//! «Настройки › Помощник» магазина (ТЗ §9.9): ключи `ai.*` таблицы настроек.

use contracts::assistant::{AssistantSettings, AssistantSettingsView};
use platform::{AppError, AppResult, Ctx, Db};
use serde_json::{Value, json};
use sqlx::PgConnection;

use crate::gate::Gate;

pub async fn load(conn: &mut PgConnection) -> AppResult<AssistantSettings> {
    let rows: Vec<(String, Value)> = sqlx::query_as("SELECT key, value FROM settings WHERE key LIKE 'ai.%'")
        .fetch_all(conn)
        .await?;
    let mut all = serde_json::to_value(AssistantSettings::default()).map_err(|e| AppError::Internal(e.to_string()))?;
    for (k, v) in rows {
        let key = k.trim_start_matches("ai.");
        if let Some(slot) = all.get_mut(key) {
            *slot = v;
        }
    }
    serde_json::from_value(all).map_err(|e| AppError::Internal(e.to_string()))
}

pub async fn view(db: &Db, gate: &dyn Gate, ctx: &Ctx) -> AppResult<AssistantSettingsView> {
    let budget = gate.budget(db, ctx.tenant_id).await?;
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    let settings = load(&mut tx).await?;
    let requests: i64 = sqlx::query_scalar(
        "SELECT count(*) FROM ai_messages WHERE role = 'user' AND created_at >= date_trunc('month', now())",
    )
    .fetch_one(&mut *tx)
    .await?;
    tx.commit().await?;
    Ok(AssistantSettingsView {
        settings,
        budget,
        requests: i32::try_from(requests).unwrap_or(i32::MAX),
    })
}

pub async fn save(db: &Db, ctx: &Ctx, s: &AssistantSettings) -> AppResult<()> {
    let known = (1..=1000).contains(&s.limit_per_user_day)
        && ["block", "ask_owner"].contains(&s.on_limit.as_str())
        && (1..=100).contains(&s.notify_at_pct)
        && ["app", "ru", "kk"].contains(&s.answer_lang.as_str())
        && [0, 30, 90, 365].contains(&s.dialog_retention_days);
    if !known {
        return Err(AppError::Validation(i18n::tr("ai-settings-invalid").into()));
    }
    let by = ctx.user()?;
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    let before = load(&mut tx).await?;
    if before == *s {
        return Ok(());
    }
    let all = serde_json::to_value(s).map_err(|e| AppError::Internal(e.to_string()))?;
    for (k, v) in all.as_object().into_iter().flatten() {
        module_core::settings::put(&mut tx, ctx.tenant_id, &format!("ai.{k}"), v, by).await?;
    }
    module_core::audit::record(
        &mut tx,
        module_core::audit::Entry {
            tenant_id: ctx.tenant_id,
            user_id: Some(by),
            device_id: ctx.device_id,
            entity: "settings",
            entity_id: ctx.tenant_id,
            action: module_core::audit::Action::Update,
            confirmed_by: module_core::audit::Confirmed::None,
            diff: Some(json!({ "ai": { "before": before, "after": s } })),
            comment: None,
        },
    )
    .await?;
    tx.commit().await?;
    Ok(())
}
