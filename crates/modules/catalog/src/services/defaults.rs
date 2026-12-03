//! Справочники магазина по умолчанию (ТЗ 6.3, 7.6): категории, шкалы, причины, статьи расходов.

use platform::AppResult;
use sqlx::PgConnection;
use uuid::Uuid;

use crate::repo;

/// Создаёт справочники нового магазина; повторный вызов ничего не дублирует.
/// Транзакция должна быть открыта для этого магазина (`Db::tenant_tx`).
pub async fn setup_defaults(conn: &mut PgConnection, tenant_id: Uuid) -> AppResult<()> {
    repo::references::setup_defaults(conn, tenant_id).await
}
