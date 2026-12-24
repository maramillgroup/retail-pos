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
    "inventory_counters",
    "inventory_counts",
    "inventory_scans",
    "inventory_regrade_off",
    "inventory_results",
    "inventory_reviews",
    "import_card_fills",
    "import_doubts",
    "shifts",
    "shift_staff",
    "pos_checks",
    "pos_check_lines",
    "pos_check_payments",
    "pos_counters",
    "pos_approvals",
    "cash_operations",
    "notifications",
    "notify_events",
    "notify_role_events",
    "notify_user_prefs",
    "staff_profiles",
    "ai_dialogs",
    "ai_messages",
    "ai_drafts",
    "kb_articles",
    "kb_votes",
    "tickets",
    "ticket_messages",
];

/// Только в начальной копии на ПК: их ведёт сервер (устройства — для входа на ПК, модули и подписка — для меню).
pub const SNAPSHOT_ONLY: &[&str] = &["devices", "tenant_modules", "subscriptions", "invoices"];

/// Не копируются совсем (служебные): очередь событий, журнал поддержки, сами таблицы обмена, привязка Telegram.
/// Настройки и корзины интернет-магазина (этап 2, модуль storefront) — их ведёт сервер, на ПК не нужны.
pub const NOT_COPIED: &[&str] = &[
    "outbox",
    "support_logs",
    "sync_batches",
    "sync_state",
    // Связь компьютеров (ADR-0062): на сервере и на каждом ПК — своя.
    "device_links",
    "storefront_settings",
    "carts",
    // Telegram — только сервер учёта (ADR-0046 п. 10).
    "notify_telegram",
    "notify_telegram_codes",
    "notify_telegram_sent",
    // Расход на ИИ и доставка обращений поддержке — только сервер учёта (ADR-0069).
    "ai_spend",
    "ticket_deliveries",
];

pub fn known(t: &str) -> bool {
    PUSHED.contains(&t) || SNAPSHOT_ONLY.contains(&t)
}

pub fn quote(id: &str) -> String {
    format!("\"{}\"", id.replace('"', "\"\""))
}

/// Колонки таблицы и её первичного ключа — из каталога БД.
pub struct Shape {
    /// Колонки, которые вставляются (без вычисляемых `GENERATED ... STORED`).
    pub columns: Vec<String>,
    /// Колонки с номером от базы (`GENERATED ALWAYS AS IDENTITY`): вставляются как есть, не обновляются.
    pub identity: Vec<String>,
    pub pk: Vec<String>,
    /// У роли сервера есть UPDATE (у журнала действий его нет — строки только добавляются).
    pub can_update: bool,
}

pub async fn shape(conn: &mut PgConnection, t: &str) -> AppResult<Shape> {
    let cols = sqlx::query(
        "SELECT a.attname::text AS name, a.attidentity::text AS ident FROM pg_attribute a
         WHERE a.attrelid = $1::regclass AND a.attnum > 0 AND NOT a.attisdropped AND a.attgenerated = ''
         ORDER BY a.attnum",
    )
    .bind(t)
    .fetch_all(&mut *conn)
    .await?;
    let columns: Vec<String> = cols.iter().map(|r| r.get::<String, _>("name")).collect();
    let identity: Vec<String> = cols
        .iter()
        .filter(|r| !r.get::<String, _>("ident").is_empty())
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
        identity,
        pk,
        can_update,
    })
}

/// Вставить строку или обновить её по ключу; строка — JSON всей строки (`to_jsonb`). Колонки, которой в строке нет
/// (ПК прежней версии), запись не трогает.
pub async fn upsert(conn: &mut PgConnection, t: &str, s: &Shape, row: &serde_json::Value) -> AppResult<()> {
    let tq = quote(t);
    let pk = s.pk.iter().map(|c| quote(c)).collect::<Vec<_>>().join(", ");
    let rest: Vec<&String> = s
        .columns
        .iter()
        .filter(|c| !s.pk.contains(c) && !s.identity.contains(c) && row.get(c.as_str()).is_some())
        .collect();
    let all = s
        .columns
        .iter()
        .filter(|c| row.get(c.as_str()).is_some())
        .map(|c| quote(c))
        .collect::<Vec<_>>()
        .join(", ");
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
    let overriding = if s.identity.is_empty() {
        ""
    } else {
        "OVERRIDING SYSTEM VALUE "
    };
    let sql = format!(
        "INSERT INTO {tq} ({all}) {overriding}SELECT {all} FROM jsonb_populate_record(NULL::{tq}, $1) ON CONFLICT ({pk}) {action}"
    );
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

/// После загрузки строк с номерами от базы — счётчик номера дальше самого большого номера.
pub async fn bump_identity(conn: &mut PgConnection, t: &str, s: &Shape) -> AppResult<()> {
    let tq = quote(t);
    for c in &s.identity {
        let cq = quote(c);
        sqlx::query(&format!(
            "SELECT setval(pg_get_serial_sequence($1, $2), coalesce((SELECT max({cq}) FROM {tq}), 0) + 1, false)"
        ))
        .bind(t)
        .bind(c)
        .execute(&mut *conn)
        .await?;
    }
    Ok(())
}
