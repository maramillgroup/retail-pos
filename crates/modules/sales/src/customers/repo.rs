//! Запросы к `customers` и `customer_consents`; чеки покупателя — чтение таблиц `pos`.

use chrono::NaiveDate;
use platform::AppResult;
use sqlx::PgConnection;
use uuid::Uuid;

use super::BirthdayInfo;

/// Последнее согласие на обработку данных дано на действующую версию правил; `c` — строка `customers`.
const RULES_ACCEPTED: &str = "coalesce((SELECT k.granted AND k.rules_version = s.value ->> 'rules_version'
    FROM customer_consents k JOIN settings s ON s.tenant_id = k.tenant_id AND s.key = 'customers'
    WHERE k.customer_id = c.id AND k.kind = 'pd_processing' ORDER BY k.at DESC, k.id DESC LIMIT 1), false)";

pub async fn birthday_info(conn: &mut PgConnection, id: Uuid) -> AppResult<Option<BirthdayInfo>> {
    Ok(sqlx::query_as(&format!(
        "SELECT c.birth_date, c.registered_at, c.last_birthday_discount_at, {RULES_ACCEPTED} AS rules_accepted
         FROM customers c WHERE c.id = $1 AND c.anonymized_at IS NULL"
    ))
    .bind(id)
    .fetch_optional(conn)
    .await?)
}

pub async fn set_birthday_discount(conn: &mut PgConnection, id: Uuid, date: NaiveDate) -> AppResult<()> {
    sqlx::query("UPDATE customers SET last_birthday_discount_at = $2, updated_at = now() WHERE id = $1")
        .bind(id)
        .bind(date)
        .execute(conn)
        .await?;
    Ok(())
}
