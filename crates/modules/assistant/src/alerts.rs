//! Уведомления Помощника (ADR-0046): месячный предел и дневной предел сотрудника.

use contracts::assistant::AssistantBudget;
use platform::{AppResult, Ctx, Db};
use sqlx::PgConnection;
use uuid::Uuid;

async fn create(
    conn: &mut PgConnection,
    ctx: &Ctx,
    code: &str,
    title: &str,
    sub: &str,
    object: Option<Uuid>,
) -> AppResult<()> {
    let Some(def) = contracts::notify::event(code) else {
        return Ok(());
    };
    // Источник — со своим id: на двух компьютерах одинаковых уведомлений не получится (ADR-0063).
    let source = format!("{code}:{}", Uuid::now_v7());
    module_notify::services::create(
        conn,
        ctx.tenant_id,
        ctx.store_id,
        def,
        &source,
        title,
        sub,
        "assistant",
        object,
    )
    .await?;
    Ok(())
}

fn crossed(before: i32, budget: &AssistantBudget, pct: i32) -> bool {
    let at = |cents: i32| i64::from(cents) * 100 >= i64::from(budget.limit_cents) * i64::from(pct);
    !at(before) && at(budget.spent_cents)
}

/// Порог или весь предел пройден именно этим ответом — уведомление владельцу. Ошибка уведомления ответу не мешает.
pub async fn budget(db: &Db, ctx: &Ctx, pct: i32, before: i32, b: &AssistantBudget) {
    let full = crossed(before, b, 100);
    if !full && !crossed(before, b, pct) {
        return;
    }
    let done: AppResult<()> = async {
        let mut tx = db.tenant_tx(ctx.tenant_id).await?;
        let (title, sub) = if full {
            (
                i18n::tr("notify-ai-month-over").to_owned(),
                i18n::tr("notify-ai-month-over-text"),
            )
        } else {
            (
                i18n::t!("notify-ai-budget", percent = pct),
                i18n::tr("notify-ai-budget-text"),
            )
        };
        create(&mut tx, ctx, "assistant.budget", &title, sub, None).await?;
        tx.commit().await?;
        Ok(())
    }
    .await;
    if let Err(e) = done {
        tracing::warn!(error = %e, "assistant: уведомление о расходе не создано");
    }
}

/// Сотрудник исчерпал вопросы на сегодня: владельцу — одно уведомление в день на сотрудника.
pub async fn limit_reached(conn: &mut PgConnection, ctx: &Ctx, limit: i32) -> AppResult<()> {
    let user = ctx.user()?;
    let already: bool = sqlx::query_scalar(
        "SELECT EXISTS (SELECT 1 FROM notifications WHERE event = 'assistant.asks_limit' AND object_id = $1
                        AND at > now() - interval '12 hours')",
    )
    .bind(user)
    .fetch_one(&mut *conn)
    .await?;
    if already {
        return Ok(());
    }
    let name: String = sqlx::query_scalar("SELECT first_name FROM users WHERE id = $1")
        .bind(user)
        .fetch_one(&mut *conn)
        .await?;
    create(
        conn,
        ctx,
        "assistant.asks_limit",
        &i18n::t!("notify-ai-asks", name = name, limit = limit),
        i18n::tr("notify-ai-asks-text"),
        Some(user),
    )
    .await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn threshold_is_reported_once() {
        let b = |spent| AssistantBudget {
            ready: true,
            speech: true,
            spent_cents: spent,
            limit_cents: 2000,
        };
        assert!(crossed(1599, &b(1600), 80));
        assert!(!crossed(1600, &b(1601), 80));
        assert!(!crossed(1000, &b(1500), 80));
        assert!(crossed(1999, &b(2003), 100));
    }
}
