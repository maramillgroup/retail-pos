//! Какие таблицы копируются и как их строки применяются (ADR-0044 п. 1). Имена таблиц — только из этих списков:
//! в SQL они подставляются лишь после проверки по списку.

use platform::AppResult;
use sqlx::{PgConnection, Row};

/// Таблицы магазина, изменения которых уходят с ПК на сервер (на них стоит триггер `sync_capture`, миграция 220001).
pub const PUSHED: &[&str] = &[
    "tenants",
    "stores",
    "settings",
    "audit_log",
    "user_prefs",
    "files",
    "users",
    "roles",
    "role_permissions",
    "badges",
    "categories",
    "product_types",
    "size_scales",
    "size_values",
    "products",
    "product_photos",
    "skus",
    "barcodes",
    "suppliers",
    "reasons",
    "expense_categories",
    "location_zones",
    "locations",
    "price_history",
    "documents",
    "document_lines",
    "doc_counters",
    "batches",
    "stock_moves",
    "stock_balances",
    "import_card_fills",
    "shifts",
    "shift_staff",
    "pos_checks",
    "pos_check_lines",
    "pos_check_payments",
    "pos_counters",
    "cash_operations",
];

/// Только в начальной копии на ПК: их ведёт сервер (устройства — для входа на ПК, модули и подписка — для меню).
pub const SNAPSHOT_ONLY: &[&str] = &["devices", "tenant_modules", "subscriptions", "invoices"];

/// Не копируются совсем (служебные): очередь событий, журнал поддержки, сами таблицы обмена.
/// Настройки и корзины интернет-магазина (этап 2, модуль storefront) — их ведёт сервер, на ПК не нужны.
pub const NOT_COPIED: &[&str] = &[
    "outbox",
    "support_logs",
    "sync_batches",
    "sync_state",
    "storefront_settings",
];

pub fn known(t: &str) -> bool {
    PUSHED.contains(&t) || SNAPSHOT_ONLY.contains(&t)
}

pub fn quote(id: &str) -> String {
    format!("\"{}\"", id.replace('"', "\"\""))
}

/// Колонки таблицы и её первичного ключа — из каталога БД.
pub struct Shape {
    pub columns: Vec<String>,
    pub pk: Vec<String>,
    /// У роли сервера есть UPDATE (у журнала действий его нет — строки только добавляются).
    pub can_update: bool,
}

pub async fn shape(conn: &mut PgConnection, t: &str) -> AppResult<Shape> {
    let columns: Vec<String> = sqlx::query(
        "SELECT a.attname::text AS name FROM pg_attribute a
         WHERE a.attrelid = $1::regclass AND a.attnum > 0 AND NOT a.attisdropped ORDER BY a.attnum",
    )
    .bind(t)
    .fetch_all(&mut *conn)
    .await?
    .iter()
    .map(|r| r.get::<String, _>("name"))
    .collect();
    let pk: Vec<String> = sqlx::query(
        "SELECT a.attname::text AS name FROM pg_index i
         JOIN pg_attribute a ON a.attrelid = i.indrelid AND a.attnum = ANY (i.indkey)
         WHERE i.indrelid = $1::regclass AND i.indisprimary ORDER BY array_position(i.indkey, a.attnum)",
    )
    .bind(t)
    .fetch_all(&mut *conn)
    .await?
    .iter()
    .map(|r| r.get::<String, _>("name"))
    .collect();
    let can_update: bool = sqlx::query_scalar("SELECT has_table_privilege(current_user, $1::regclass, 'UPDATE')")
        .bind(t)
        .fetch_one(&mut *conn)
        .await?;
    Ok(Shape {
        columns,
        pk,
        can_update,
    })
}

/// Вставить строку или обновить её по ключу; строка — JSON всей строки (`to_jsonb`).
pub async fn upsert(conn: &mut PgConnection, t: &str, s: &Shape, row: &serde_json::Value) -> AppResult<()> {
    let tq = quote(t);
    let pk = s.pk.iter().map(|c| quote(c)).collect::<Vec<_>>().join(", ");
    let rest: Vec<&String> = s.columns.iter().filter(|c| !s.pk.contains(c)).collect();
    let action = if rest.is_empty() || !s.can_update {
        "DO NOTHING".to_owned()
    } else {
        let cols = rest.iter().map(|c| quote(c)).collect::<Vec<_>>().join(", ");
        let ex = rest
            .iter()
            .map(|c| format!("EXCLUDED.{}", quote(c)))
            .collect::<Vec<_>>()
            .join(", ");
        format!("DO UPDATE SET ({cols}) = ROW({ex})")
    };
    let sql =
        format!("INSERT INTO {tq} SELECT * FROM jsonb_populate_record(NULL::{tq}, $1) ON CONFLICT ({pk}) {action}");
    sqlx::query(&sql).bind(row).execute(conn).await?;
    Ok(())
}

/// Удалить строку по ключу (JSON только с колонками ключа).
pub async fn delete(conn: &mut PgConnection, t: &str, s: &Shape, pk: &serde_json::Value) -> AppResult<()> {
    let tq = quote(t);
    let cond =
        s.pk.iter()
            .map(|c| format!("t.{0} = r.{0}", quote(c)))
            .collect::<Vec<_>>()
            .join(" AND ");
    let sql = format!("DELETE FROM {tq} t USING jsonb_populate_record(NULL::{tq}, $1) r WHERE {cond}");
    sqlx::query(&sql).bind(pk).execute(conn).await?;
    Ok(())
}
