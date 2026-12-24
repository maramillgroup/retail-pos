//! «Аванс или зарплата» из кассы: кому выдали (ADR-0070). Такое изъятие модуль `staff` считает выплатой сотруднику.

use contracts::pos::{CashOpInput, CashPayees, StaffPerson};
use platform::{AppError, AppResult, Ctx, Db};
use sqlx::PgConnection;
use uuid::Uuid;

use super::name;

const PAYROLL_REASONS: &str = "SELECT r.id FROM reasons r JOIN expense_categories c ON c.id = r.expense_category_id
                               WHERE r.operation = 'cash_out' AND c.pnl_group = 'payroll'";

/// Причины, у которых выбирают сотрудника, и сами сотрудники — у кого доступ открыт.
pub async fn list(db: &Db, ctx: &Ctx) -> AppResult<CashPayees> {
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    let reasons = sqlx::query_scalar(PAYROLL_REASONS).fetch_all(&mut *tx).await?;
    let people: Vec<(Uuid, String, Option<String>, String)> = sqlx::query_as(
        "SELECT u.id, u.first_name, u.last_name, r.name FROM users u JOIN roles r ON r.id = u.role_id
         WHERE u.access_closed_at IS NULL ORDER BY u.first_name, u.last_name",
    )
    .fetch_all(&mut *tx)
    .await?;
    tx.commit().await?;
    Ok(CashPayees {
        reasons,
        people: people
            .into_iter()
            .map(|(user_id, first, last, role_name)| StaffPerson {
                user_id,
                name: name(Some(first), last),
                role_name,
            })
            .collect(),
    })
}

/// Сотрудник обязателен у зарплатной причины и не принимается у остальных.
pub(super) async fn check(conn: &mut PgConnection, input: &CashOpInput) -> AppResult<Option<Uuid>> {
    let reasons: Vec<Uuid> = sqlx::query_scalar(PAYROLL_REASONS).fetch_all(&mut *conn).await?;
    if !reasons.contains(&input.reason_id) {
        return Ok(None);
    }
    let known: Option<Uuid> = sqlx::query_scalar("SELECT id FROM users WHERE id = $1")
        .bind(input.staff_id)
        .fetch_optional(conn)
        .await?;
    known
        .map(Some)
        .ok_or_else(|| AppError::Validation(i18n::tr("cash-out-payee").into()))
}

pub(super) async fn set(conn: &mut PgConnection, op: Uuid, payee: Uuid) -> AppResult<()> {
    sqlx::query("UPDATE cash_operations SET staff_id = $2 WHERE id = $1")
        .bind(op)
        .bind(payee)
        .execute(conn)
        .await?;
    Ok(())
}
