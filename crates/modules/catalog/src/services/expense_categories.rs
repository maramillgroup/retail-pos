//! Публичный API статей расходов для «Денег» (ТЗ §3.7: статьи принадлежат `catalog`; ADR-0067, вопрос 167).

use contracts::money::ExpenseCategory;
use platform::{AppError, AppResult, Ctx};
use sqlx::PgConnection;
use uuid::Uuid;

use super::required;

type Row = (Uuid, String, String, bool, bool);

/// Все статьи, и скрытые: у прежних расходов нужно их название.
pub async fn list(conn: &mut PgConnection) -> AppResult<Vec<ExpenseCategory>> {
    let rows: Vec<Row> = sqlx::query_as(
        "SELECT id, name, pnl_group, archived_at IS NOT NULL, is_system FROM expense_categories
         ORDER BY created_at, name = 'Прочее', name",
    )
    .fetch_all(conn)
    .await?;
    Ok(rows
        .into_iter()
        .map(|(id, name, group, hidden, is_system)| ExpenseCategory {
            id,
            name,
            group,
            hidden,
            is_system,
        })
        .collect())
}

/// Новая статья. Такая же уже есть (без учёта регистра) — она и возвращается, скрытая — снова показывается.
pub async fn create(conn: &mut PgConnection, ctx: &Ctx, name: &str) -> AppResult<Uuid> {
    let name = required(name, 60, i18n::tr("expense-category-name"))?;
    let same: Option<(Uuid, bool)> =
        sqlx::query_as("SELECT id, is_system FROM expense_categories WHERE lower(name) = lower($1)")
            .bind(&name)
            .fetch_optional(&mut *conn)
            .await?;
    if let Some((id, system)) = same {
        if system {
            return Err(AppError::Validation(i18n::tr("expense-category-system").into()));
        }
        set_hidden(conn, ctx, id, false).await?;
        return Ok(id);
    }
    let id = Uuid::now_v7();
    sqlx::query(
        "INSERT INTO expense_categories (id, tenant_id, name, pnl_group, created_by, updated_by)
         VALUES ($1, $2, $3, 'opex', $4, $4)",
    )
    .bind(id)
    .bind(ctx.tenant_id)
    .bind(name)
    .bind(ctx.user_id)
    .execute(conn)
    .await?;
    Ok(id)
}

pub async fn set_hidden(conn: &mut PgConnection, ctx: &Ctx, id: Uuid, hidden: bool) -> AppResult<()> {
    let n = sqlx::query(
        "UPDATE expense_categories SET archived_at = CASE WHEN $2 THEN now() END, updated_at = now(), updated_by = $3,
                version = version + 1 WHERE id = $1 AND NOT is_system",
    )
    .bind(id)
    .bind(hidden)
    .bind(ctx.user_id)
    .execute(conn)
    .await?
    .rows_affected();
    if n == 0 {
        return Err(AppError::Validation(i18n::tr("expense-category-system").into()));
    }
    Ok(())
}
