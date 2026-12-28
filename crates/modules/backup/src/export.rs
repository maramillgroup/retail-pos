//! «Выгрузить все данные» (ТЗ §9.9; ADR-0068): zip с файлом Excel на каждый справочник и вид документов. Числа, деньги и
//! даты — значениями Excel, а не текстом. PIN-кодов и паролей в выгрузке нет.

use std::fs::File;
use std::io::{Seek, Write};

use futures_util::TryStreamExt;
use platform::{AppError, AppResult};
use rust_xlsxwriter::{ExcelDateTime, Format, Workbook, Worksheet};
use sqlx::PgConnection;
use zip::write::SimpleFileOptions;
use zip::{CompressionMethod, ZipWriter};

/// Строк на листе: предел Excel — 1 048 576, дальше — следующий лист.
const SHEET_ROWS: u32 = 1_000_000;

#[derive(Clone, Copy)]
enum Kind {
    Text,
    Int,
    /// Номер чека, смены, документа: «2‑48» (ADR-0063).
    Number,
    /// Мелкие единицы валюты магазина.
    Money,
    /// `YYYY-MM-DD`.
    Date,
    /// `YYYY-MM-DDTHH:MM:SS` по времени магазина.
    Time,
    /// Код из базы — словом: ключ `export-<код>-<значение>`.
    Code(&'static str),
}
use Kind::{Code, Date, Int, Money, Number, Text, Time};

struct Book {
    /// Ключ имени файла — `export-book-<name>`.
    name: &'static str,
    /// Ключ заголовка — `export-col-<ключ>`.
    cols: &'static [(&'static str, Kind)],
    /// Возвращает `text[]` — ячейки строки; `$1` — часовой пояс магазина.
    sql: &'static str,
}

/// Строки складских документов; `$1` — часовой пояс, вид документа подставлен.
macro_rules! doc_lines {
    ($kind:literal) => {
        concat!(
            "SELECT ARRAY[d.number::text, d.doc_date::text, d.status, sp.name, d.supplier_doc_no, p.article, p.factory_article, p.name,
                    sv.label, l.qty::text, l.unit_cost::text, l.cost_amount::text, l.sale_price::text, l.new_price::text,
                    coalesce(nullif(l.reason_text, ''), r.name), d.comment, trim(concat(u.last_name, ' ', u.first_name)),
                    to_char(d.posted_at AT TIME ZONE $1, 'YYYY-MM-DD\"T\"HH24:MI:SS')]
             FROM documents d JOIN document_lines l ON l.document_id = d.id
             JOIN skus s ON s.id = l.sku_id JOIN products p ON p.id = s.product_id
             LEFT JOIN size_values sv ON sv.id = s.size_value_id LEFT JOIN suppliers sp ON sp.id = d.supplier_id
             LEFT JOIN reasons r ON r.id = coalesce(l.reason_id, d.reason_id)
             LEFT JOIN users u ON u.id = coalesce(d.posted_by, d.created_by)
             WHERE d.doc_type = '",
            $kind,
            "' ORDER BY d.doc_date, d.number, d.id, l.line_no"
        )
    };
}

const DOC_COLS: &[(&str, Kind)] = &[
    ("number", Number),
    ("date", Date),
    ("status", Code("status")),
    ("supplier", Text),
    ("supplier-doc", Text),
    ("article", Text),
    ("factory-article", Text),
    ("product", Text),
    ("size", Text),
    ("qty", Int),
    ("cost", Money),
    ("cost-total", Money),
    ("price", Money),
    ("new-price", Money),
    ("reason", Text),
    ("comment", Text),
    ("employee", Text),
    ("posted-at", Time),
];

const BOOKS: &[Book] = &[
    Book {
        name: "products",
        cols: &[
            ("article", Text),
            ("factory-article", Text),
            ("product", Text),
            ("category", Text),
            ("type", Text),
            ("gender", Code("gender")),
            ("season", Code("season")),
            ("brand", Text),
            ("color", Text),
            ("material", Text),
            ("country", Text),
            ("size", Text),
            ("barcode", Text),
            ("price", Money),
            ("stock", Int),
            ("stock-cost", Money),
            ("location", Text),
            ("supplier", Text),
            ("archived-at", Time),
        ],
        sql: "SELECT ARRAY[p.article, p.factory_article, p.name, c.name, t.name, p.gender, p.season, p.brand, p.color, p.material, p.country,
                     sv.label, (SELECT b.code FROM barcodes b WHERE b.sku_id = s.id ORDER BY b.is_primary DESC, b.code LIMIT 1),
                     p.sale_price::text, coalesce(sb.qty, 0)::text, coalesce(sb.cost, 0)::text, l.code, sp.name,
                     to_char(coalesce(p.archived_at, s.archived_at) AT TIME ZONE $1, 'YYYY-MM-DD\"T\"HH24:MI:SS')]
              FROM products p JOIN skus s ON s.product_id = p.id
              LEFT JOIN size_values sv ON sv.id = s.size_value_id LEFT JOIN categories c ON c.id = p.category_id
              LEFT JOIN product_types t ON t.id = p.type_id LEFT JOIN suppliers sp ON sp.id = p.supplier_id
              LEFT JOIN locations l ON l.id = coalesce(s.location_id, p.location_id)
              LEFT JOIN (SELECT sku_id, sum(qty) AS qty, sum(cost_amount) AS cost FROM stock_balances GROUP BY sku_id) sb
                     ON sb.sku_id = s.id
              ORDER BY p.name, p.article, p.id, sv.sort_order",
    },
    Book {
        name: "suppliers",
        cols: &[
            ("supplier", Text),
            ("tax-id", Text),
            ("contact", Text),
            ("phone", Text),
            ("whatsapp", Text),
            ("city", Text),
            ("address", Text),
            ("payment-delay", Int),
            ("delivery", Text),
            ("archived-at", Time),
        ],
        sql: "SELECT ARRAY[name, tax_id, contact_name, phone, whatsapp, city, address, payment_delay_days::text,
                     delivery_terms, to_char(archived_at AT TIME ZONE $1, 'YYYY-MM-DD\"T\"HH24:MI:SS')]
              FROM suppliers ORDER BY name, id",
    },
    Book {
        name: "customers",
        cols: &[
            ("customer", Text),
            ("phone", Text),
            ("birth-date", Date),
            ("size", Text),
            ("city", Text),
            ("email", Text),
            ("comment", Text),
            ("marketing", Code("consent")),
            ("registered-at", Time),
        ],
        sql: "SELECT ARRAY[trim(concat(c.last_name, ' ', c.first_name)), c.phone, c.birth_date::text,
                     (SELECT string_agg(v.value, ', ' ORDER BY v.value) FROM jsonb_each_text(c.sizes) v), c.city, c.email,
                     c.preferences,
                     CASE WHEN (SELECT m.granted FROM customer_consents m WHERE m.customer_id = c.id AND m.kind = 'marketing'
                                ORDER BY m.at DESC, m.id DESC LIMIT 1) THEN 'yes' ELSE 'no' END,
                     to_char(c.registered_at AT TIME ZONE $1, 'YYYY-MM-DD\"T\"HH24:MI:SS')]
              FROM customers c WHERE c.anonymized_at IS NULL ORDER BY c.registered_at, c.id",
    },
    Book {
        name: "promotions",
        cols: &[
            ("promotion", Text),
            ("promo-kind", Code("promo")),
            ("percent", Text),
            ("promo-money", Money),
            ("check-from", Money),
            ("starts-on", Date),
            ("ends-on", Date),
            ("finished-at", Time),
            ("scope", Code("scope")),
            ("articles", Text),
        ],
        sql: "SELECT ARRAY[p.name, p.kind, replace((p.percent_bp / 100.0)::float8::text, '.', ','), p.money::text,
                     p.check_from::text, p.starts_on::text, p.ends_on::text,
                     to_char(p.archived_at AT TIME ZONE $1, 'YYYY-MM-DD\"T\"HH24:MI:SS'), p.scope,
                     (SELECT string_agg(g.article, ', ' ORDER BY g.article) FROM promotion_items i
                      JOIN products g ON g.id = i.product_id WHERE i.promotion_id = p.id)]
              FROM promotions p ORDER BY p.starts_on, p.created_at, p.id",
    },
    Book {
        name: "staff",
        cols: &[
            ("employee", Text),
            ("role", Text),
            ("position", Text),
            ("phone", Text),
            ("whatsapp", Text),
            ("email", Text),
            ("personal-tax-id", Text),
            ("birth-date", Date),
            ("hired-at", Date),
            ("access-closed-at", Time),
        ],
        sql: "SELECT ARRAY[trim(concat(u.last_name, ' ', u.first_name)), r.name, f.position, u.phone, f.whatsapp, u.email,
                     f.personal_tax_id, f.birth_date::text, f.hired_at::text,
                     to_char(u.access_closed_at AT TIME ZONE $1, 'YYYY-MM-DD\"T\"HH24:MI:SS')]
              FROM users u LEFT JOIN roles r ON r.id = u.role_id LEFT JOIN staff_profiles f ON f.user_id = u.id
              ORDER BY u.last_name, u.first_name, u.id",
    },
    Book {
        name: "locations",
        cols: &[
            ("location", Text),
            ("zone", Text),
            ("comment", Text),
            ("counted-at", Time),
            ("disabled-at", Time),
        ],
        sql: "SELECT ARRAY[l.code, z.name, l.description,
                     to_char(l.last_counted_at AT TIME ZONE $1, 'YYYY-MM-DD\"T\"HH24:MI:SS'),
                     to_char(l.disabled_at AT TIME ZONE $1, 'YYYY-MM-DD\"T\"HH24:MI:SS')]
              FROM locations l LEFT JOIN location_zones z ON z.id = l.zone_id ORDER BY l.code, l.id",
    },
    Book {
        name: "receipts",
        cols: DOC_COLS,
        sql: doc_lines!("receipt"),
    },
    Book {
        name: "writeoffs",
        cols: DOC_COLS,
        sql: doc_lines!("writeoff"),
    },
    Book {
        name: "revaluations",
        cols: DOC_COLS,
        sql: doc_lines!("revalue"),
    },
    Book {
        name: "inventories",
        cols: &[
            ("number", Number),
            ("date", Date),
            ("status", Code("status")),
            ("inventory-kind", Code("inventory")),
            ("article", Text),
            ("product", Text),
            ("size", Text),
            ("result", Code("result")),
            ("qty-book", Int),
            ("qty-fact", Int),
            ("qty-diff", Int),
            ("cost-diff", Money),
        ],
        sql: "SELECT ARRAY[d.number::text, d.doc_date::text, d.status, d.inventory_kind, p.article, p.name, sv.label,
                     i.kind, i.qty_book::text, i.qty_fact::text, i.qty_diff::text, i.cost_diff::text]
              FROM documents d LEFT JOIN inventory_results i ON i.document_id = d.id
              LEFT JOIN skus s ON s.id = i.sku_id LEFT JOIN products p ON p.id = s.product_id
              LEFT JOIN size_values sv ON sv.id = s.size_value_id
              WHERE d.doc_type = 'inventory' ORDER BY d.doc_date, d.number, d.id, p.name, sv.sort_order",
    },
    Book {
        name: "checks",
        cols: &[
            ("number", Number),
            ("at", Time),
            ("check-kind", Code("check")),
            ("shift", Number),
            ("cashier", Text),
            ("seller", Text),
            ("article", Text),
            ("product", Text),
            ("size", Text),
            ("qty", Int),
            ("price", Money),
            ("discount", Money),
            ("amount", Money),
            ("cost-total", Money),
            ("fiscal-number", Text),
            ("reason", Text),
        ],
        sql: "SELECT ARRAY[c.number::text, to_char(c.at AT TIME ZONE $1, 'YYYY-MM-DD\"T\"HH24:MI:SS'), c.kind,
                     h.number::text, trim(concat(k.last_name, ' ', k.first_name)),
                     coalesce(g.names, trim(concat(v.last_name, ' ', v.first_name))), p.article, p.name, sv.label, l.qty::text,
                     l.price::text, l.discount_amount::text, l.amount::text, l.cost_amount::text, c.fiscal_number,
                     coalesce(nullif(c.return_reason_text, ''), r.name)]
              FROM pos_checks c JOIN pos_check_lines l ON l.check_id = c.id JOIN skus s ON s.id = l.sku_id
              JOIN products p ON p.id = s.product_id LEFT JOIN size_values sv ON sv.id = s.size_value_id
              LEFT JOIN shifts h ON h.id = c.shift_id LEFT JOIN users k ON k.id = c.cashier_id
              LEFT JOIN users v ON v.id = c.seller_id
              LEFT JOIN (SELECT w.check_id, string_agg(trim(concat(x.last_name, ' ', x.first_name)), ', ' ORDER BY w.k) AS names
                         FROM pos_check_sellers w JOIN users x ON x.id = w.user_id WHERE w.n > 1 GROUP BY 1) g ON g.check_id = c.id
              LEFT JOIN reasons r ON r.id = c.return_reason_id
              WHERE c.status <> 'held' ORDER BY c.at, c.id, l.line_no",
    },
    Book {
        name: "orders",
        cols: &[
            ("number", Number),
            ("at", Time),
            ("channel", Code("channel")),
            ("order-status", Code("order")),
            ("customer", Text),
            ("phone", Text),
            ("receiving", Code("receiving")),
            ("address", Text),
            ("article", Text),
            ("product", Text),
            ("size", Text),
            ("qty", Int),
            ("price", Money),
            ("discount", Money),
            ("paid-at", Time),
            ("issued-at", Time),
            ("check", Number),
            ("cancelled-at", Time),
            ("reason", Text),
            ("comment", Text),
        ],
        sql: "SELECT ARRAY[o.number::text, to_char(o.created_at AT TIME ZONE $1, 'YYYY-MM-DD\"T\"HH24:MI:SS'), o.channel,
                     o.status, o.contact_name, o.contact_phone, o.delivery_kind, o.delivery_address, p.article, p.name,
                     sv.label, l.qty::text, l.price::text, l.discount::text,
                     to_char(o.paid_at AT TIME ZONE $1, 'YYYY-MM-DD\"T\"HH24:MI:SS'),
                     to_char(o.issued_at AT TIME ZONE $1, 'YYYY-MM-DD\"T\"HH24:MI:SS'), c.number::text,
                     to_char(o.cancelled_at AT TIME ZONE $1, 'YYYY-MM-DD\"T\"HH24:MI:SS'), o.cancel_reason, o.comment]
              FROM orders o JOIN order_lines l ON l.order_id = o.id JOIN skus s ON s.id = l.sku_id
              JOIN products p ON p.id = s.product_id LEFT JOIN size_values sv ON sv.id = s.size_value_id
              LEFT JOIN pos_checks c ON c.id = o.check_id ORDER BY o.created_at, o.id, l.line_no",
    },
    Book {
        name: "payments",
        cols: &[
            ("number", Number),
            ("at", Time),
            ("check-kind", Code("check")),
            ("method", Code("method")),
            ("amount", Money),
        ],
        sql: "SELECT ARRAY[c.number::text, to_char(c.at AT TIME ZONE $1, 'YYYY-MM-DD\"T\"HH24:MI:SS'), c.kind, y.method,
                     y.amount::text]
              FROM pos_checks c JOIN pos_check_payments y ON y.check_id = c.id
              WHERE c.status <> 'held' ORDER BY c.at, c.id, y.method",
    },
    Book {
        name: "shifts",
        cols: &[
            ("shift", Number),
            ("opened-at", Time),
            ("opened-by", Text),
            ("closed-at", Time),
            ("closed-by", Text),
            ("cash-start", Money),
            ("cash-expected", Money),
            ("cash-counted", Money),
            ("cash-diff", Money),
            ("cash-next", Money),
            ("reason", Text),
            ("z-number", Text),
            ("z-sum", Money),
        ],
        sql: "SELECT ARRAY[h.number::text, to_char(h.opened_at AT TIME ZONE $1, 'YYYY-MM-DD\"T\"HH24:MI:SS'),
                     trim(concat(o.last_name, ' ', o.first_name)),
                     to_char(h.closed_at AT TIME ZONE $1, 'YYYY-MM-DD\"T\"HH24:MI:SS'),
                     trim(concat(c.last_name, ' ', c.first_name)), h.cash_start::text, (h.cash_expected + h.late_cash)::text,
                     h.cash_counted::text, (h.cash_diff - h.late_cash)::text, h.cash_next::text,
                     coalesce(nullif(h.diff_comment, ''), r.name), h.z_number, h.z_sum::text]
              FROM shifts h LEFT JOIN users o ON o.id = h.opened_by LEFT JOIN users c ON c.id = h.closed_by
              LEFT JOIN reasons r ON r.id = h.diff_reason_id ORDER BY h.opened_at, h.id",
    },
    Book {
        name: "cash",
        cols: &[
            ("at", Time),
            ("shift", Number),
            ("cash-kind", Code("cash")),
            ("amount", Money),
            ("reason", Text),
            ("comment", Text),
            ("employee", Text),
        ],
        sql: "SELECT ARRAY[to_char(o.at AT TIME ZONE $1, 'YYYY-MM-DD\"T\"HH24:MI:SS'), h.number::text,
                     CASE WHEN NOT o.adjustment THEN o.kind WHEN o.kind = 'in' THEN 'surplus' ELSE 'shortage' END,
                     o.amount::text, r.name, o.comment, trim(concat(u.last_name, ' ', u.first_name))]
              FROM cash_operations o LEFT JOIN shifts h ON h.id = o.shift_id LEFT JOIN reasons r ON r.id = o.reason_id
              LEFT JOIN users u ON u.id = o.user_id ORDER BY o.at, o.id",
    },
    Book {
        name: "expenses",
        cols: &[
            ("date", Date),
            ("for-month", Date),
            ("expense-category", Text),
            ("amount", Money),
            ("method", Code("spent")),
            ("document", Number),
            ("comment", Text),
            ("employee", Text),
        ],
        sql: "SELECT ARRAY[e.expense_date::text, e.for_month::text, c.name, e.amount::text, e.method, d.number::text,
                     e.comment, trim(concat(u.last_name, ' ', u.first_name))]
              FROM expenses e LEFT JOIN expense_categories c ON c.id = e.category_id
              LEFT JOIN documents d ON d.id = e.receipt_doc_id LEFT JOIN users u ON u.id = e.created_by
              WHERE $1::text IS NOT NULL ORDER BY e.expense_date, e.created_at, e.id",
    },
    // День — как в «Табеле»: отметки на смене, а исправленный день — по исправлению.
    Book {
        name: "timesheet",
        cols: &[
            ("date", Date),
            ("employee", Text),
            ("day-kind", Code("day")),
            ("from", Text),
            ("to", Text),
            ("hours", Text),
            ("comment", Text),
        ],
        sql: "WITH marks AS (
                  SELECT s.user_id, (s.started_at AT TIME ZONE $1)::date AS day, min(s.started_at) AS started,
                         max(coalesce(s.ended_at, now())) AS ended, bool_or(s.ended_at IS NULL) AS open,
                         range_agg(tstzrange(s.started_at, greatest(coalesce(s.ended_at, now()), s.started_at))) AS spans
                  FROM shift_staff s GROUP BY 1, 2
              ), days AS (
                  SELECT m.user_id, m.day, 'work' AS kind, to_char(m.started AT TIME ZONE $1, 'HH24:MI') AS a,
                         CASE WHEN NOT m.open THEN to_char(m.ended AT TIME ZONE $1, 'HH24:MI') END AS b,
                         (SELECT sum(extract(epoch FROM upper(x) - lower(x))) FROM unnest(m.spans) x) AS secs, NULL AS reason
                  FROM marks m
                  WHERE NOT EXISTS (SELECT FROM timesheet_days f WHERE f.user_id = m.user_id AND f.day = m.day)
                  UNION ALL
                  SELECT f.user_id, f.day, f.kind, to_char(f.started_at, 'HH24:MI'), to_char(f.ended_at, 'HH24:MI'),
                         extract(epoch FROM f.ended_at - f.started_at), f.reason
                  FROM timesheet_days f
              )
              SELECT ARRAY[d.day::text, trim(concat(u.last_name, ' ', u.first_name)), d.kind, d.a, d.b,
                     (floor(d.secs / 3600)::int)::text || ':' || lpad((floor(d.secs / 60)::int % 60)::text, 2, '0'), d.reason]
              FROM days d JOIN users u ON u.id = d.user_id ORDER BY d.day, u.last_name, u.first_name, u.id",
    },
    Book {
        name: "payroll",
        cols: &[
            ("date", Date),
            ("for-month", Date),
            ("employee", Text),
            ("pay-kind", Code("pay")),
            ("amount", Money),
            ("method", Code("spent")),
            ("comment", Text),
        ],
        sql: "SELECT ARRAY[e.entry_date::text, e.month::text, trim(concat(u.last_name, ' ', u.first_name)), e.kind,
                     e.amount::text, e.method, e.comment]
              FROM payroll_entries e JOIN users u ON u.id = e.user_id
              WHERE $1::text IS NOT NULL ORDER BY e.month, u.last_name, u.first_name, e.entry_date, e.created_at, e.id",
    },
    Book {
        name: "moves",
        cols: &[
            ("at", Time),
            ("source", Code("source")),
            ("document", Number),
            ("reversal", Code("reversal")),
            ("article", Text),
            ("product", Text),
            ("size", Text),
            ("qty", Int),
            ("cost-total", Money),
        ],
        sql: "SELECT ARRAY[to_char(m.at AT TIME ZONE $1, 'YYYY-MM-DD\"T\"HH24:MI:SS'), coalesce(d.doc_type, m.source_type),
                     coalesce(d.number, c.number)::text, CASE WHEN m.is_reversal THEN 'yes' END, p.article, p.name,
                     sv.label, m.qty::text, m.cost_amount::text]
              FROM stock_moves m JOIN skus s ON s.id = m.sku_id JOIN products p ON p.id = s.product_id
              LEFT JOIN size_values sv ON sv.id = s.size_value_id
              LEFT JOIN documents d ON m.source_type = 'document' AND d.id = m.source_id
              LEFT JOIN pos_checks c ON m.source_type LIKE 'pos%' AND c.id = m.source_id
              ORDER BY m.at, m.id",
    },
    Book {
        name: "prices",
        cols: &[
            ("at", Time),
            ("article", Text),
            ("product", Text),
            ("old-price", Money),
            ("new-price", Money),
            ("source", Code("source")),
            ("employee", Text),
        ],
        sql: "SELECT ARRAY[to_char(h.at AT TIME ZONE $1, 'YYYY-MM-DD\"T\"HH24:MI:SS'), p.article, p.name, h.old_price::text,
                     h.new_price::text, h.source_type, trim(concat(u.last_name, ' ', u.first_name))]
              FROM price_history h JOIN products p ON p.id = h.product_id LEFT JOIN users u ON u.id = h.user_id
              ORDER BY h.at, h.id",
    },
    Book {
        name: "journal",
        cols: &[
            ("at", Time),
            ("employee", Text),
            ("entity", Code("entity")),
            ("action", Code("action")),
            ("confirmed", Code("confirmed")),
            ("comment", Text),
        ],
        sql: "SELECT ARRAY[to_char(a.at AT TIME ZONE $1, 'YYYY-MM-DD\"T\"HH24:MI:SS'),
                     trim(concat(u.last_name, ' ', u.first_name)), a.entity, a.action,
                     CASE WHEN a.diff->>'face' = 'true' THEN 'face' ELSE a.confirmed_by END, a.comment]
              FROM audit_log a LEFT JOIN users u ON u.id = a.user_id ORDER BY a.at, a.id",
    },
];

fn err(e: impl std::fmt::Display) -> AppError {
    AppError::Internal(format!("выгрузка в Excel: {e}"))
}

/// Записать выгрузку в `to`; `conn` — транзакция-снимок магазина.
pub async fn write(conn: &mut PgConnection, to: File) -> AppResult<File> {
    let (zone, minor): (String, i16) = sqlx::query_as(
        "SELECT t.timezone, coalesce(c.minor_units, 2::smallint) FROM tenants t LEFT JOIN currencies c ON c.code = t.currency
         WHERE t.id = app_tenant()",
    )
    .fetch_one(&mut *conn)
    .await?;
    let minor = usize::try_from(minor).map_err(err)?;
    let mut zip = ZipWriter::new(to);
    // Файл Excel уже сжат.
    let plain = SimpleFileOptions::default()
        .compression_method(CompressionMethod::Stored)
        .large_file(true);
    for b in BOOKS {
        let mut file = book(conn, b, &zone, minor).await?;
        let name = i18n::tr(&format!("export-book-{}", b.name));
        zip.start_file(format!("{name}.xlsx"), plain).map_err(err)?;
        std::io::copy(&mut file, &mut zip).map_err(err)?;
    }
    let mut out = zip.finish().map_err(err)?;
    out.flush().map_err(err)?;
    out.rewind().map_err(err)?;
    Ok(out)
}

async fn book(conn: &mut PgConnection, b: &Book, zone: &str, minor: usize) -> AppResult<File> {
    let mut book = Workbook::new();
    let formats = Formats {
        head: Format::new().set_bold(),
        money: Format::new().set_num_format(if minor == 0 {
            "#,##0".to_owned()
        } else {
            format!("#,##0.{}", "0".repeat(minor))
        }),
        date: Format::new().set_num_format("dd.mm.yyyy"),
        time: Format::new().set_num_format("dd.mm.yyyy hh:mm"),
    };
    {
        let mut rows = sqlx::query_scalar::<_, Vec<Option<String>>>(b.sql)
            .bind(zone)
            .fetch(conn);
        let mut next = rows.try_next().await?;
        loop {
            // Строки уходят во временный файл, а не копятся в памяти: сервер слабый.
            let sheet = book.add_worksheet_with_constant_memory().map_err(err)?;
            head(sheet, b, &formats.head)?;
            let mut n = 0;
            while let Some(cells) = next.take() {
                n += 1;
                for ((c, (_, kind)), cell) in (0u16..).zip(b.cols).zip(cells) {
                    if let Some(v) = cell.filter(|v| !v.is_empty()) {
                        put(sheet, n, c, *kind, &v, minor, &formats)?;
                    }
                }
                next = rows.try_next().await?;
                if n == SHEET_ROWS {
                    break;
                }
            }
            if next.is_none() {
                break;
            }
        }
    }
    let mut file = tempfile::tempfile().map_err(err)?;
    book.save_to_writer(&mut file).map_err(err)?;
    file.rewind().map_err(err)?;
    Ok(file)
}

struct Formats {
    head: Format,
    money: Format,
    date: Format,
    time: Format,
}

fn head(sheet: &mut Worksheet, b: &Book, bold: &Format) -> AppResult<()> {
    sheet.set_freeze_panes(1, 0).map_err(err)?;
    for (c, (key, kind)) in (0u16..).zip(b.cols) {
        let width = match kind {
            Text => 24,
            Time => 17,
            _ => 13,
        };
        sheet.set_column_width(c, width).map_err(err)?;
        let title = i18n::tr(&format!("export-col-{key}"));
        sheet.write_string_with_format(0, c, title, bold).map_err(err)?;
    }
    Ok(())
}

fn put(sheet: &mut Worksheet, row: u32, col: u16, kind: Kind, v: &str, minor: usize, f: &Formats) -> AppResult<()> {
    // Ячейка-число Excel — всегда дробное; учёт на этих числах не строится.
    let number = |s: &str| s.parse::<f64>().map_err(err);
    match kind {
        Text => sheet.write_string(row, col, v),
        Number => sheet.write_string(row, col, contracts::numbering::text(v.parse().map_err(err)?)),
        Int => sheet.write_number(row, col, number(v)?),
        Money => sheet.write_number_with_format(row, col, number(&decimal(v, minor))?, &f.money),
        Date => sheet.write_datetime_with_format(row, col, ExcelDateTime::parse_from_str(v).map_err(err)?, &f.date),
        Time => sheet.write_datetime_with_format(row, col, ExcelDateTime::parse_from_str(v).map_err(err)?, &f.time),
        Code(group) => {
            let word = i18n::tr(&format!("export-{group}-{}", v.replace('_', "-")));
            sheet.write_string(row, col, if word == "—" { v } else { word })
        }
    }
    .map(|_| ())
    .map_err(err)
}

/// «-150» мелких единиц при двух знаках — «-1.50».
fn decimal(units: &str, minor: usize) -> String {
    if minor == 0 {
        return units.to_owned();
    }
    let (sign, digits) = units.strip_prefix('-').map_or(("", units), |d| ("-", d));
    let digits = format!("{digits:0>width$}", width = minor + 1);
    let (whole, part) = digits.split_at(digits.len() - minor);
    format!("{sign}{whole}.{part}")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn units_to_decimal() {
        for (units, minor, want) in [
            ("2175000", 2, "21750.00"),
            ("-150", 2, "-1.50"),
            ("5", 2, "0.05"),
            ("0", 2, "0.00"),
            ("1500", 0, "1500"),
        ] {
            assert_eq!(decimal(units, minor), want);
        }
    }

    #[test]
    fn every_title_has_text_in_both_languages() {
        for lang in [i18n::Lang::Ru, i18n::Lang::Kk] {
            i18n::with(lang, || {
                for b in BOOKS {
                    assert_ne!(i18n::tr(&format!("export-book-{}", b.name)), "—", "{}", b.name);
                    for (key, _) in b.cols {
                        assert_ne!(i18n::tr(&format!("export-col-{key}")), "—", "{key}");
                    }
                }
            });
        }
    }
}
