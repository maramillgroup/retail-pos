//! Подразделы, операции и запрос журнала. Что за операция, видно по объекту, действию и событию записи; у записей,
//! сделанных до ADR-0135, событий и раздела может не быть — для них есть запасные ветки.

use chrono::{DateTime, Utc};
use contracts::Permission::{self, *};
use platform::{AppResult, Granted};
use serde_json::Value;
use sqlx::PgConnection;
use uuid::Uuid;

/// Подраздел: код, раздел, чьи права его открывают (любое из них).
pub struct Section {
    pub code: &'static str,
    pub part: &'static str,
    rights: &'static [Permission],
}

const fn sec(code: &'static str, part: &'static str, rights: &'static [Permission]) -> Section {
    Section { code, part, rights }
}

/// Порядок — как у вкладок раздела.
pub const SECTIONS: [Section; 26] = [
    sec("checks", "sales", &[SalesReceiptsView]),
    sec("promos", "sales", &[SalesPromosManage]),
    sec("orders", "sales", &[SalesOrdersManage]),
    sec("products", "stock", &[StockProductsView]),
    sec("receipts", "stock", &[StockReceiptDraft, StockReceiptPost]),
    sec("writeoffs", "stock", &[StockWriteoffDraft, StockWriteoffPost]),
    sec("inventory", "stock", &[StockInventoryCount, StockInventoryPost]),
    sec("revalue", "stock", &[StockRevalueDraft, StockRevaluePost]),
    sec(
        "places",
        "stock",
        &[StockPlacesManage, StockReceiptDraft, StockReceiptPost],
    ),
    sec("customers", "partners", &[SalesCustomersView]),
    sec(
        "suppliers",
        "partners",
        &[StockSuppliersManage, StockReceiptDraft, StockReceiptPost],
    ),
    sec("cash", "money", &[MoneyCashView]),
    sec("expenses", "money", &[MoneyExpensesManage]),
    sec("profit", "money", &[MoneyProfitView]),
    sec("employees", "staff", &[StaffView]),
    sec("pay", "staff", &[StaffTimesheetView]),
    sec("company", "settings", &[SettingsCompany]),
    sec("look", "settings", &[SettingsCompany]),
    sec("general", "settings", &[SettingsCompany]),
    sec("custset", "settings", &[SettingsCompany]),
    sec("print", "settings", &[SettingsCompany]),
    sec("roles", "settings", &[SettingsRoles]),
    sec("security", "settings", &[SettingsSecurity, SettingsDevices]),
    sec("notify", "settings", &[SettingsNotify]),
    sec("assistant", "settings", &[SettingsAssistant, AiKbEdit]),
    sec("backup", "settings", &[SettingsCompany, SettingsBackupRestore]),
];

/// Открытые сотруднику подразделы раздела и те из них, где он видит только своё.
pub fn visible(part: &str, g: &Granted) -> (Vec<&'static str>, Vec<&'static str>) {
    let open = |s: &&Section| s.part == part && s.rights.iter().any(|r| g.has(*r));
    let codes = SECTIONS.iter().filter(open).map(|s| s.code).collect();
    let everyone = g.has(StaffHistoryAll);
    let own = SECTIONS
        .iter()
        .filter(open)
        .filter(|s| !everyone || !s.rights.iter().any(|r| g.all(*r)))
        .map(|s| s.code)
        .collect();
    (codes, own)
}

/// Операции раздела группами — так они стоят в фильтре (решение 29.12.2026: искать среди сорока операций неудобно).
pub fn ops(part: &str) -> &'static [(&'static str, &'static [&'static str])] {
    match part {
        "sales" => &[
            ("sales", &["sale", "refund", "removed", "hold", "ask"]),
            ("docs", &["create", "update", "delete", "cancel"]),
            ("files", &["print", "export"]),
        ],
        "stock" => &[
            (
                "docs",
                &["create", "update", "reprice", "load", "check", "move", "delete"],
            ),
            ("posting", &["post", "unpost"]),
            ("count", &["count", "place", "manual", "regrade", "resp", "review"]),
            ("files", &["print", "export"]),
        ],
        "partners" => &[
            ("docs", &["create", "update", "delete"]),
            ("files-pd", &["view_pd", "print", "export"]),
        ],
        "money" => &[
            ("shift", &["open", "close", "zreport", "move"]),
            ("cash", &["in", "out", "fix"]),
            ("expenses", &["create", "update", "delete"]),
            ("month", &["month", "reopen"]),
            ("files", &["print", "export"]),
        ],
        "staff" => &[
            ("login", &["login", "logout", "badpin", "pause"]),
            ("duty", &["duty_on", "duty_off"]),
            ("employees", &["create", "update", "pin", "phone"]),
            ("pay", &["pay", "scheme", "month", "reopen"]),
            ("files", &["print", "export"]),
        ],
        "settings" => &[
            ("settings", &["create", "update", "delete"]),
            ("devices", &["bind"]),
            ("notify", &["tg", "push"]),
            ("copies", &["copy", "export", "upload", "restore"]),
        ],
        _ => &[],
    }
}

const SEC: &str = "CASE
    WHEN a.entity IN ('pos_checks', 'pos_approvals', 'permission_asks') THEN 'checks'
    WHEN a.entity = 'promotions' THEN 'promos'
    WHEN a.entity = 'customers' THEN 'customers'
    WHEN a.entity = 'orders' THEN 'orders'
    WHEN a.entity = 'documents' THEN CASE x.doc_type WHEN 'receipt' THEN 'receipts' WHEN 'writeoff' THEN 'writeoffs'
        WHEN 'revalue' THEN 'revalue' WHEN 'inventory' THEN 'inventory' END
    WHEN a.entity = 'products' THEN 'products'
    WHEN a.entity IN ('locations', 'location_zones') THEN 'places'
    WHEN a.entity = 'suppliers' THEN 'suppliers'
    WHEN a.entity IN ('shifts', 'cash_operations') THEN 'cash'
    WHEN a.entity IN ('expenses', 'expense_plans', 'expense_categories') THEN 'expenses'
    WHEN a.entity = 'month_closings' THEN 'profit'
    WHEN a.entity IN ('shift_staff', 'payroll_closings') THEN 'pay'
    WHEN a.entity = 'users' THEN CASE WHEN x.event IN ('scheme', 'scheme_delete', 'timesheet', 'advance', 'payout', 'bonus',
        'deduction', 'pay_cancel') THEN 'pay' ELSE 'employees' END
    WHEN a.entity = 'stores' THEN CASE WHEN x.event = 'look' THEN 'look' WHEN x.event = 'sales' THEN 'general'
        WHEN a.diff ? 'security' THEN 'security' ELSE 'company' END
    WHEN a.entity = 'customer_settings' THEN 'custset'
    WHEN a.entity = 'settings' THEN CASE WHEN a.diff ? 'ai' THEN 'assistant'
        WHEN x.event IN ('print', 'receipt', 'labels') THEN 'print' ELSE 'general' END
    WHEN a.entity IN ('kb_articles', 'ai_links') THEN 'assistant'
    WHEN a.entity = 'devices' THEN 'security'
    WHEN a.entity = 'roles' THEN 'roles'
    WHEN a.entity = 'notify_settings' THEN 'notify'
    WHEN a.entity = 'backup' THEN 'backup'
    WHEN a.entity = 'output' THEN a.diff->>'section'
END";

const OP: &str = "CASE
    WHEN h.action IN ('print', 'export', 'view_pd') THEN h.action
    WHEN h.entity = 'pos_checks' THEN CASE
        WHEN h.action = 'create' THEN CASE WHEN h.diff->>'kind' = 'return' THEN 'refund' ELSE 'sale' END
        WHEN h.diff ? 'removed_sku' THEN 'removed' WHEN h.event = 'hold' THEN 'hold' ELSE h.action END
    WHEN h.entity IN ('pos_approvals', 'permission_asks') THEN 'ask'
    WHEN h.entity = 'promotions' AND h.event = 'finish' THEN 'cancel'
    WHEN h.entity = 'orders' AND h.event = 'cancel' THEN 'cancel'
    WHEN h.entity = 'documents' AND h.action = 'update' THEN CASE
        WHEN h.event IN ('count_start', 'count_cancel', 'count_end', 'recount') THEN 'count'
        WHEN h.event IN ('place', 'place_done') THEN 'place'
        WHEN h.event IN ('manual', 'regrade') THEN h.event
        WHEN h.event IN ('counter', 'released') THEN 'resp'
        WHEN h.event IN ('review_confirm', 'review_reject') THEN 'review'
        WHEN h.event = 'checked' THEN 'check'
        WHEN h.event = 'taken' THEN 'move'
        WHEN h.diff ? 'rows' THEN 'load'
        WHEN jsonb_typeof(h.diff->'changes') = 'array' AND jsonb_array_length(h.diff->'changes') > 0
            AND NOT EXISTS (SELECT FROM jsonb_array_elements(h.diff->'changes') c
                            WHERE c->>'field' NOT IN ('sale_price', 'unit_cost', 'new_price')) THEN 'reprice'
        ELSE 'update' END
    WHEN h.entity = 'shifts' THEN CASE WHEN h.action = 'create' THEN 'open' WHEN h.diff ? 'closed' THEN 'close'
        WHEN h.diff ? 'moved' THEN 'move' ELSE 'zreport' END
    WHEN h.entity = 'cash_operations' THEN CASE WHEN h.diff ? 'adjustment' THEN 'fix' ELSE COALESCE(h.diff->>'kind', 'out') END
    WHEN h.entity IN ('month_closings', 'payroll_closings') THEN CASE h.action WHEN 'post' THEN 'month' ELSE 'reopen' END
    WHEN h.entity = 'shift_staff' THEN CASE WHEN h.diff ? 'ended' THEN 'duty_off' ELSE 'duty_on' END
    WHEN h.entity = 'users' THEN CASE
        WHEN h.action = 'login' THEN CASE WHEN h.event = 'pause' THEN 'pause' ELSE 'login' END
        WHEN h.event = 'pin_wrong' THEN 'badpin' WHEN h.event = 'logout' THEN 'logout' WHEN h.event = 'pin_reset' THEN 'pin'
        WHEN h.event IN ('phone_code', 'phone_code_cancel', 'phone_connected') THEN 'phone'
        WHEN h.event IN ('advance', 'payout', 'bonus', 'deduction', 'pay_cancel') THEN 'pay'
        WHEN h.event IN ('scheme', 'scheme_delete', 'timesheet') THEN 'scheme' ELSE h.action END
    WHEN h.entity = 'devices' THEN CASE WHEN h.diff ? 'pin_free' THEN 'update' ELSE 'bind' END
    WHEN h.entity = 'notify_settings' THEN CASE h.event WHEN 'telegram' THEN 'tg' WHEN 'push' THEN 'push' ELSE 'update' END
    WHEN h.entity = 'backup' THEN CASE WHEN h.action = 'update' THEN 'restore' WHEN h.event = 'upload' THEN 'upload' ELSE 'copy' END
    ELSE h.action
END";

/// «Важные»: деньги и товар уходят, доступ и права меняются, данные удаляются.
const IMPORTANT: &str =
    "(c.op IN ('refund', 'removed', 'unpost', 'delete', 'cancel', 'out', 'fix', 'reopen', 'badpin', 'pause', 'pin',
        'restore', 'review')
    OR c.section IN ('roles', 'security') AND c.op <> 'print'
    OR c.entity = 'backup' AND c.op = 'export'
    OR c.entity = 'pos_checks' AND (c.diff->>'discount_by' IS NOT NULL OR c.diff->>'no_stock_approved_by' IS NOT NULL)
    OR c.entity = 'shifts' AND c.op = 'close' AND COALESCE(c.diff->>'diff', '0') <> '0'
    OR c.entity = 'users' AND c.event IN ('close', 'open'))";

const CONFIRM: &str = "CASE WHEN c.diff->>'face' = 'true' THEN 'face' ELSE c.confirmed_by END";

#[derive(Debug, Clone, sqlx::FromRow)]
pub struct Rec {
    pub id: Uuid,
    pub at: DateTime<Utc>,
    pub user_id: Option<Uuid>,
    pub device_id: Option<Uuid>,
    pub entity: String,
    pub entity_id: Uuid,
    pub action: String,
    pub confirm: String,
    pub diff: Value,
    pub comment: Option<String>,
    pub doc_type: Option<String>,
    pub section: String,
    pub op: String,
    pub important: bool,
    pub total: i64,
}

impl Rec {
    pub fn text(&self, key: &str) -> Option<&str> {
        self.diff[key].as_str().filter(|v| !v.is_empty())
    }
    pub fn int(&self, key: &str) -> Option<i64> {
        self.diff[key].as_i64()
    }
    pub fn uuid(&self, key: &str) -> Option<Uuid> {
        self.text(key).and_then(|v| v.parse().ok())
    }
    pub fn event(&self) -> &str {
        self.text("event").unwrap_or_default()
    }
}

/// Отбор журнала; пустой список — любое значение.
#[derive(Default)]
pub struct Filter {
    pub from: Option<chrono::NaiveDate>,
    pub to: Option<chrono::NaiveDate>,
    /// Открытые подразделы, в `own` — где видны только действия `me`.
    pub sections: Vec<String>,
    pub own: Vec<String>,
    pub me: Uuid,
    pub ops: Vec<String>,
    pub users: Vec<Uuid>,
    pub confirm: Vec<String>,
    pub devices: Vec<Uuid>,
    pub important: bool,
    pub id: Option<Uuid>,
    /// Другие операции с объектом записи: сам объект и событие — для настроек, где объект один на всех.
    pub object: Option<(Uuid, Option<String>)>,
    pub limit: i64,
    pub offset: i64,
}

pub async fn select(conn: &mut PgConnection, f: &Filter) -> AppResult<Vec<Rec>> {
    // Вид удалённого документа берётся из самой записи или из соседней записи о нём.
    let sql = format!(
        "WITH h AS (
            SELECT a.id, a.at, a.user_id, a.device_id, a.entity, a.entity_id, a.action, a.confirmed_by,
                   COALESCE(a.diff, '{{}}') AS diff, a.comment, x.event, x.doc_type, {SEC} AS section
            FROM audit_log a
            JOIN tenants t ON t.id = a.tenant_id
            LEFT JOIN documents d ON a.entity = 'documents' AND d.id = a.entity_id
            CROSS JOIN LATERAL (SELECT a.diff->>'event' AS event,
                CASE WHEN a.entity = 'documents' THEN COALESCE(d.doc_type, a.diff->>'doc_type',
                    (SELECT o.diff->>'doc_type' FROM audit_log o WHERE o.tenant_id = a.tenant_id AND o.entity = 'documents'
                         AND o.entity_id = a.entity_id AND o.diff->>'doc_type' IS NOT NULL LIMIT 1)) END AS doc_type) x
            WHERE a.tenant_id = app_tenant()
              AND ($1::date IS NULL OR a.at >= $1::date::timestamp AT TIME ZONE t.timezone)
              AND ($2::date IS NULL OR a.at < ($2::date + 1)::timestamp AT TIME ZONE t.timezone)
              AND ($3::uuid IS NULL OR a.id = $3)
              AND ($4::uuid IS NULL OR a.entity_id = $4 OR a.entity = 'output' AND a.diff->>'object_id' = $4::text)
              AND ($5::text IS NULL OR a.diff->>'event' = $5)
              AND (cardinality($6::uuid[]) = 0 OR a.user_id = ANY($6))
              AND (cardinality($7::uuid[]) = 0 OR a.device_id = ANY($7))
        ), c AS (SELECT h.*, {OP} AS op FROM h WHERE h.section = ANY($8) AND (h.user_id = $9 OR h.section <> ALL($10)))
        SELECT c.id, c.at, c.user_id, c.device_id, c.entity, c.entity_id, c.action, {CONFIRM} AS confirm, c.diff, c.comment,
               c.doc_type, c.section, c.op, COALESCE({IMPORTANT}, false) AS important, count(*) OVER () AS total
        FROM c
        WHERE (cardinality($11::text[]) = 0 OR c.op = ANY($11))
          AND (cardinality($12::text[]) = 0 OR {CONFIRM} = ANY($12))
          AND (NOT $13 OR {IMPORTANT})
        ORDER BY c.at DESC, c.id DESC LIMIT $14 OFFSET $15"
    );
    let (object, event) = f.object.clone().unzip();
    Ok(sqlx::query_as(&sql)
        .bind(f.from)
        .bind(f.to)
        .bind(f.id)
        .bind(object)
        .bind(event.flatten())
        .bind(&f.users)
        .bind(&f.devices)
        .bind(&f.sections)
        .bind(f.me)
        .bind(&f.own)
        .bind(&f.ops)
        .bind(&f.confirm)
        .bind(f.important)
        .bind(f.limit)
        .bind(f.offset)
        .fetch_all(conn)
        .await?)
}

/// Объект записи, каким он стал сейчас; удалённого здесь нет.
#[derive(Debug, Clone, sqlx::FromRow)]
pub struct Object {
    pub id: Uuid,
    /// Вид для ссылки: `check`, `receipt`, `product`…; пусто — открыть нечего.
    pub kind: String,
    pub number: Option<i32>,
    pub name: Option<String>,
    pub total: Option<i64>,
    /// Что открыть, если это не сам объект: у внесения и изъятия — смена.
    pub link_id: Option<Uuid>,
}

pub async fn objects(conn: &mut PgConnection, ids: &[Uuid]) -> AppResult<Vec<Object>> {
    Ok(sqlx::query_as(
        "SELECT id, doc_type AS kind, number, NULL AS name, total_sale AS total, NULL::uuid AS link_id
         FROM documents WHERE id = ANY($1)
         UNION ALL SELECT id, CASE status WHEN 'held' THEN 'held' ELSE 'check' END, number, NULL, total, NULL
         FROM pos_checks WHERE id = ANY($1)
         UNION ALL SELECT id, 'shift', number, NULL, NULL, NULL FROM shifts WHERE id = ANY($1)
         UNION ALL SELECT o.id, 'cash', s.number, NULL, o.amount, s.id
         FROM cash_operations o JOIN shifts s ON s.id = o.shift_id WHERE o.id = ANY($1)
         UNION ALL SELECT id, 'order', number, NULL, total, NULL FROM orders WHERE id = ANY($1)
         UNION ALL SELECT id, 'product', NULL, name, NULL, NULL FROM products WHERE id = ANY($1)
         UNION ALL SELECT id, 'supplier', NULL, name, NULL, NULL FROM suppliers WHERE id = ANY($1)
         UNION ALL SELECT id, 'promo', NULL, name, NULL, NULL FROM promotions WHERE id = ANY($1)
         UNION ALL SELECT id, 'customer', NULL, NULLIF(concat_ws(' ', first_name, last_name), ''), NULL, NULL
         FROM customers WHERE id = ANY($1) AND anonymized_at IS NULL
         UNION ALL SELECT id, 'employee', NULL, concat_ws(' ', first_name, last_name), NULL, NULL
         FROM users WHERE id = ANY($1)
         UNION ALL SELECT id, 'role', NULL, name, NULL, NULL FROM roles WHERE id = ANY($1)
         UNION ALL SELECT id, 'device', NULL, name, NULL, NULL FROM devices WHERE id = ANY($1)
         UNION ALL SELECT e.id, 'expense', NULL, c.name, e.amount, NULL
         FROM expenses e JOIN expense_categories c ON c.id = e.category_id WHERE e.id = ANY($1)
         UNION ALL SELECT p.id, 'plan', NULL, c.name, p.amount, NULL
         FROM expense_plans p JOIN expense_categories c ON c.id = p.category_id WHERE p.id = ANY($1)
         UNION ALL SELECT id, 'category', NULL, name, NULL, NULL FROM expense_categories WHERE id = ANY($1)
         UNION ALL SELECT id, 'reason', NULL, name, NULL, NULL FROM reasons WHERE id = ANY($1)
         UNION ALL SELECT id, 'zone', NULL, letter::text, NULL, NULL FROM location_zones WHERE id = ANY($1)",
    )
    .bind(ids)
    .fetch_all(conn)
    .await?)
}
