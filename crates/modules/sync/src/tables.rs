//! Какие таблицы копируются и как их строки применяются (ADR-0044 п. 1). Имена таблиц — только из этих списков:
//! в SQL они подставляются лишь после проверки по списку.

use platform::{AppError, AppResult};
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
    "batch_deliveries",
    "stock_moves",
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
    "duty_marks",
    "shift_moves",
    "pos_checks",
    "pos_check_lines",
    "pos_check_payments",
    "pos_counters",
    "pos_approvals",
    "cash_operations",
    "notifications",
    "notify_events",
    "notify_role_events",
    "notify_rules",
    "notify_digest",
    "notify_user_prefs",
    "notify_user_devices",
    "staff_profiles",
    "ai_dialogs",
    "ai_messages",
    "ai_drafts",
    "kb_articles",
    "kb_votes",
    "tickets",
    "ticket_messages",
    "customers",
    "customer_consents",
    "promotions",
    "promotion_items",
    "orders",
    "order_lines",
    "order_counters",
    "expenses",
    "expense_plans",
    "expense_plan_months",
    "month_closings",
    "pay_schemes",
    "timesheet_days",
    "payroll_entries",
    "payroll_closings",
];

/// Считаются по движениям на каждом компьютере (ADR-0063): есть в начальной копии, с ПК не принимаются.
pub const COUNTED: &[&str] = &["stock_balances"];

/// Только в начальной копии на ПК: их ведёт сервер (устройства — для входа на ПК, модули и подписка — для меню,
/// `barcode_used` — выданные до восстановления штрихкоды, ADR-0068).
pub const SNAPSHOT_ONLY: &[&str] = &["devices", "tenant_modules", "subscriptions", "invoices", "barcode_used"];

/// Меняет только сервер учёта: ПК передаёт ему правку запросом сотрудника (`accounts`), а строки приходят обратно.
pub const SERVER_ONLY: &[&str] = &["users", "roles", "role_permissions", "badges"];

/// Счётчик неверных PIN-кодов и пауза после них — свои у каждого компьютера и у сервера.
pub const PIN_COUNTER: &[&str] = &["pin_failed_count", "pin_locked_until"];

/// Пароль владельца сверяет только сервер учёта (регистрация устройства). Пусто, а не NULL: у записи с e-mail поле
/// обязательно.
pub(crate) fn hide_password(t: &str, row: &mut serde_json::Value) {
    if t == "users"
        && let Some(p) = row.get_mut("password_hash").filter(|p| !p.is_null())
    {
        *p = "".into();
    }
}

/// Не копируются совсем (служебные): очередь событий, журнал поддержки, сами таблицы обмена, привязка Telegram.
/// Настройки и корзины интернет-магазина (этап 2, модуль storefront) — их ведёт сервер, на ПК не нужны.
pub const NOT_COPIED: &[&str] = &[
    "outbox",
    "support_logs",
    // Какую версию программы предлагает сервер учёта (ADR-0105) — одна запись на сервер.
    "desktop_release",
    "sync_batches",
    "sync_state",
    // Номер данных и список копий ведёт сервер учёта (ADR-0068).
    "sync_epochs",
    "backups",
    "sync_feed",
    // Кто сейчас проводит документ (ADR-0137) — только сервер учёта.
    "document_claims",
    // Связь компьютеров (ADR-0062): на сервере и на каждом ПК — своя.
    "device_links",
    "storefront_settings",
    "carts",
    // Telegram — только сервер учёта (ADR-0046 п. 10).
    "notify_telegram",
    "notify_telegram_codes",
    "notify_telegram_sent",
    // Уведомления на телефон — только сервер учёта (ADR-0104).
    "notify_push",
    "notify_push_sent",
    // Расход на ИИ и доставка обращений поддержке — только сервер учёта (ADR-0069).
    "ai_spend",
    "ticket_deliveries",
    // Свой ИИ владельца (ADR-0130) подключается к серверу учёта.
    "ai_links",
    "ai_link_drafts",
    "ai_link_tables",
    // Вход на телефоне по Face ID — только сервер учёта (ADR-0096).
    "face_keys",
    "face_challenges",
    "face_confirms",
    // Подключение телефона кодом — только сервер учёта (ADR-0117).
    "phone_codes",
    // Запрос разрешения: спрашивает и отвечает сервер учёта, компьютеру приходит только ответ (ADR-0121).
    "permission_asks",
];

/// Ошибка самих данных: повтор сразу не поможет, а остальным строкам она не мешает. Прочее (связь с базой, взаимная
/// блокировка) — ошибка всей передачи, её повторяют целиком.
pub fn is_data_error(e: &AppError) -> bool {
    match e {
        AppError::Validation(_) => true,
        AppError::Db(sqlx::Error::Database(d)) => d.code().is_some_and(|c| c.starts_with("22") || c.starts_with("23")),
        _ => false,
    }
}

/// Ошибка для журнала — без значений строк: в них могут быть имена и телефоны.
pub fn error_text(e: &AppError) -> String {
    match e {
        AppError::Db(sqlx::Error::Database(x)) => format!(
            "{} {} {}",
            x.code().unwrap_or_default(),
            x.table().unwrap_or_default(),
            x.constraint().unwrap_or_default()
        ),
        _ => e.to_string(),
    }
}

pub fn known(t: &str) -> bool {
    PUSHED.contains(&t) || COUNTED.contains(&t) || SNAPSHOT_ONLY.contains(&t)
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
    // Одно и то же уведомление могли создать два компьютера: остаётся первое.
    if t == "notifications" {
        let cols = rest.iter().map(|c| quote(c)).collect::<Vec<_>>().join(", ");
        let ex = rest
            .iter()
            .map(|c| format!("r.{}", quote(c)))
            .collect::<Vec<_>>()
            .join(", ");
        let sql = format!(
            "WITH r AS (SELECT * FROM jsonb_populate_record(NULL::{tq}, $1)),
                  old AS (UPDATE {tq} t SET ({cols}) = ROW({ex}) FROM r WHERE t.id = r.id RETURNING 1)
             INSERT INTO {tq} ({all}) SELECT {all} FROM r WHERE NOT EXISTS (SELECT FROM old) ON CONFLICT DO NOTHING"
        );
        sqlx::query(&sql).bind(row).execute(conn).await?;
        return Ok(());
    }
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

/// Записать только поля `cols` уже существующей строки; `false` — строки нет.
pub async fn update(
    conn: &mut PgConnection,
    t: &str,
    s: &Shape,
    row: &serde_json::Value,
    cols: &[String],
) -> AppResult<bool> {
    let set: Vec<String> = s
        .columns
        .iter()
        .filter(|c| cols.contains(c) && !s.pk.contains(c) && !s.identity.contains(c))
        .map(|c| quote(c))
        .collect();
    let tq = quote(t);
    let cond =
        s.pk.iter()
            .map(|c| format!("t.{0} = r.{0}", quote(c)))
            .collect::<Vec<_>>()
            .join(" AND ");
    let sql = if set.is_empty() || !s.can_update {
        format!("SELECT 1 FROM {tq} t, jsonb_populate_record(NULL::{tq}, $1) r WHERE {cond}")
    } else {
        let from = set.iter().map(|c| format!("r.{c}")).collect::<Vec<_>>().join(", ");
        format!(
            "UPDATE {tq} t SET ({}) = ROW({from}) FROM jsonb_populate_record(NULL::{tq}, $1) r WHERE {cond} RETURNING 1",
            set.join(", ")
        )
    };
    Ok(sqlx::query(&sql).bind(row).fetch_optional(conn).await?.is_some())
}

/// Строка таблицы по ключу.
pub async fn read(
    conn: &mut PgConnection,
    t: &str,
    s: &Shape,
    pk: &serde_json::Value,
) -> AppResult<Option<serde_json::Value>> {
    let tq = quote(t);
    let cond =
        s.pk.iter()
            .map(|c| format!("t.{0} = r.{0}", quote(c)))
            .collect::<Vec<_>>()
            .join(" AND ");
    let sql = format!("SELECT to_jsonb(t) FROM {tq} t, jsonb_populate_record(NULL::{tq}, $1) r WHERE {cond}");
    Ok(sqlx::query_scalar(&sql).bind(pk).fetch_optional(conn).await?)
}

/// Строка с пустыми ссылками на то, чего на сервере уже нет, — только там, где база и сама очищает ссылку при удалении
/// (`ON DELETE SET NULL`): партию удалили на одном компьютере, пока на другом из неё продавали.
pub async fn without_lost_refs(
    conn: &mut PgConnection,
    t: &str,
    row: &serde_json::Value,
) -> AppResult<serde_json::Value> {
    let refs = sqlx::query(
        "SELECT a.attname::text AS child, c.confrelid::regclass::text AS parent, p.attname::text AS key
         FROM pg_constraint c
         JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = c.conkey[1]
         JOIN pg_attribute p ON p.attrelid = c.confrelid AND p.attnum = c.confkey[1]
         WHERE c.contype = 'f' AND c.confdeltype = 'n' AND cardinality(c.conkey) = 1 AND c.conrelid = $1::regclass",
    )
    .bind(t)
    .fetch_all(&mut *conn)
    .await?;
    let mut out = row.clone();
    for r in refs {
        let child: String = r.get("child");
        let Some(id) = row.get(&child).and_then(|v| v.as_str()) else {
            continue;
        };
        let sql = format!(
            "SELECT EXISTS (SELECT 1 FROM {} WHERE {} = $1::uuid)",
            r.get::<String, _>("parent"),
            quote(&r.get::<String, _>("key"))
        );
        let there: bool = sqlx::query_scalar(&sql).bind(id).fetch_one(&mut *conn).await?;
        if !there {
            out[&child] = serde_json::Value::Null;
        }
    }
    Ok(out)
}

/// Строка штрихкода — основной, а у этого размера основной уже другой.
pub async fn other_primary(conn: &mut PgConnection, row: &serde_json::Value) -> AppResult<bool> {
    Ok(sqlx::query_scalar(
        "SELECT EXISTS (SELECT 1 FROM barcodes b WHERE ($1 ->> 'is_primary')::boolean AND b.is_primary
                          AND b.sku_id = ($1 ->> 'sku_id')::uuid AND b.code <> $1 ->> 'code')",
    )
    .bind(row)
    .fetch_one(conn)
    .await?)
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
