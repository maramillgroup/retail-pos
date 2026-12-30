//! Списки вне кассы: «Продажи › Чеки» (макет Trade, CheckView) и «Деньги › Касса» — смены (макет Shifts, ShiftView);
//! замечания 274 / 324. Продавец с правом «свои» видит только свои чеки — где он продавец или кассир.

use chrono::{DateTime, NaiveDate, Utc};
use contracts::Permission;
use contracts::pos::{
    CheckView, ReceiptList, ReceiptQuery, ReceiptRow, ShiftList, ShiftQuery, ShiftRowView, StaffPerson,
};
use platform::{AppError, AppResult, Ctx, Db};
use sqlx::FromRow;
use uuid::Uuid;

use super::{check_number_from_code, name, seller_text};

/// Товаров в строке списка, дальше — «и ещё N».
const ITEMS_SHOWN: usize = 3;

/// Строк списка за один запрос; следующие — с `offset`.
const PORTION: i64 = 500;

#[derive(FromRow)]
struct ReceiptDb {
    id: Uuid,
    kind: String,
    number: Option<i32>,
    at: DateTime<Utc>,
    total: i64,
    shared: bool,
    seller_first: Option<String>,
    seller_last: Option<String>,
    customer_id: Option<Uuid>,
    customer_first: Option<String>,
    customer_last: Option<String>,
    pay: String,
    qty: i64,
    discount: i64,
    cost: i64,
    shift: Option<i32>,
    fiscal_number: Option<String>,
    found: i64,
    found_sales: i64,
    sales_total: i64,
    returns_total: i64,
    found_discount: i64,
}

#[derive(FromRow)]
struct ItemDb {
    check_id: Uuid,
    name: String,
    size: Option<String>,
}

fn own_only(ctx: &Ctx, p: Permission) -> Option<Uuid> {
    if ctx.granted.all(p) { None } else { ctx.user_id }
}

/// Границы периода списка, `ГГГГ-ММ-ДД`; пусто — без границы.
fn period(from: Option<&str>, to: Option<&str>) -> AppResult<(Option<NaiveDate>, Option<NaiveDate>)> {
    let day = |v: Option<&str>, what: &str| {
        v.map(str::trim)
            .filter(|v| !v.is_empty())
            .map(|v| {
                NaiveDate::parse_from_str(v, "%Y-%m-%d")
                    .map_err(|_| AppError::Validation(i18n::t!("date-unknown", what = what)))
            })
            .transpose()
    };
    Ok((day(from, i18n::tr("period-from"))?, day(to, i18n::tr("period-to"))?))
}

/// «Продажи › Чеки»: проведённые продажи и возвраты магазина, новые сверху.
pub async fn receipts(db: &Db, ctx: &Ctx, q: &ReceiptQuery) -> AppResult<ReceiptList> {
    let see_profit = ctx.granted.has(Permission::MoneyProfitView);
    let text = q.q.as_deref().map(str::trim).filter(|t| !t.is_empty());
    // «9‑1» и «9‑1‑В» — как номер стоит в списке; скан чека — его полный номер (замечание 842).
    let number = text.and_then(|t| {
        check_number_from_code(t).or_else(|| {
            let sale = t.trim_end_matches(['В', 'в', 'B', 'b']);
            contracts::numbering::parse(sale.trim_end_matches(['-', '\u{2011}']))
        })
    });
    let words = text.filter(|_| number.is_none());
    let (from, to) = period(q.from.as_deref(), q.to.as_deref())?;
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    // Числа и суммы — по всем найденным, строки — порцией (замечание 1012).
    let rows: Vec<ReceiptDb> = sqlx::query_as(
        "WITH f AS (
             SELECT c.id, c.at, c.kind, c.total, c.discount_total
             FROM pos_checks c JOIN tenants t ON t.id = c.tenant_id
             WHERE c.status <> 'held'
               AND ($1::uuid IS NULL OR c.store_id = $1)
               AND ($2::date IS NULL OR (c.at AT TIME ZONE t.timezone)::date >= $2)
               AND ($11::date IS NULL OR (c.at AT TIME ZONE t.timezone)::date <= $11)
               AND (cardinality($3::text[]) = 0 OR c.kind = ANY($3))
               AND (cardinality($4::uuid[]) = 0 OR c.seller_id = ANY($4)
                    OR (c.share_by IS NOT NULL AND c.id IN (SELECT w.check_id FROM pos_check_sellers w WHERE w.user_id = ANY($4))))
               AND ($5::uuid IS NULL OR c.seller_id = $5 OR c.cashier_id = $5
                    OR (c.share_by IS NOT NULL AND c.id IN (SELECT w.check_id FROM pos_check_sellers w WHERE w.user_id = $5)))
               AND ($6::int IS NULL OR number_starts(c.number, $6))
               AND ($7::text IS NULL OR EXISTS (
                     SELECT 1 FROM pos_check_lines l JOIN skus k ON k.id = l.sku_id JOIN products pr ON pr.id = k.product_id
                     WHERE l.check_id = c.id AND app_match(pr.name, pr.article, pr.factory_article, $7)))
               AND (cardinality($8::text[]) = 0
                    OR (SELECT CASE WHEN count(DISTINCT p.method) > 1 THEN 'mixed' ELSE coalesce(min(p.method), '') END
                        FROM pos_check_payments p WHERE p.check_id = c.id) = ANY($8))
         ), g AS (
             SELECT f.id, f.at,
                    count(*) OVER () AS found,
                    count(*) FILTER (WHERE f.kind = 'sale') OVER () AS found_sales,
                    coalesce(sum(f.total) FILTER (WHERE f.kind = 'sale') OVER (), 0)::bigint AS sales_total,
                    coalesce(sum(f.total) FILTER (WHERE f.kind = 'return') OVER (), 0)::bigint AS returns_total,
                    coalesce(sum(f.discount_total) OVER (), 0)::bigint AS found_discount
             FROM f ORDER BY f.at DESC, f.id LIMIT $9 OFFSET $10
         )
         SELECT c.id, c.kind, c.number, c.at, c.total, c.share_by IS NOT NULL AS shared, su.first_name AS seller_first, su.last_name AS seller_last,
                c.customer_id, cs.first_name AS customer_first, cs.last_name AS customer_last,
                (SELECT CASE WHEN count(DISTINCT p.method) > 1 THEN 'mixed' ELSE coalesce(min(p.method), '') END
                 FROM pos_check_payments p WHERE p.check_id = c.id) AS pay,
                (SELECT coalesce(sum(l.qty), 0)::bigint FROM pos_check_lines l WHERE l.check_id = c.id) AS qty,
                c.discount_total AS discount, c.cost_total AS cost, sh.number AS shift, c.fiscal_number,
                g.found, g.found_sales, g.sales_total, g.returns_total, g.found_discount
         FROM g JOIN pos_checks c ON c.id = g.id LEFT JOIN users su ON su.id = c.seller_id
              LEFT JOIN shifts sh ON sh.id = c.shift_id LEFT JOIN customers cs ON cs.id = c.customer_id
         ORDER BY g.at DESC, g.id",
    )
    .bind(ctx.store_id)
    .bind(from)
    .bind(q.kind.as_slice())
    .bind(q.seller.as_slice())
    .bind(own_only(ctx, Permission::SalesReceiptsView))
    .bind(number)
    .bind(words)
    .bind(q.pay.as_slice())
    .bind(PORTION)
    .bind(i64::from(q.offset.unwrap_or(0).max(0)))
    .bind(to)
    .fetch_all(&mut *tx)
    .await?;
    let ids: Vec<Uuid> = rows.iter().map(|r| r.id).collect();
    let items: Vec<ItemDb> = sqlx::query_as(
        "SELECT l.check_id, pr.name, v.label AS size
         FROM pos_check_lines l JOIN skus k ON k.id = l.sku_id JOIN products pr ON pr.id = k.product_id
         LEFT JOIN size_values v ON v.id = k.size_value_id
         WHERE l.check_id = ANY($1) ORDER BY l.check_id, l.line_no",
    )
    .bind(&ids)
    .fetch_all(&mut *tx)
    .await?;
    let sellers: Vec<(Uuid, String, Option<String>, String)> = sqlx::query_as(
        "SELECT u.id, u.first_name, u.last_name, r.name FROM users u JOIN roles r ON r.id = u.role_id
         WHERE u.access_closed_at IS NULL ORDER BY u.first_name",
    )
    .fetch_all(&mut *tx)
    .await?;
    tx.commit().await?;
    let (found, found_sales, sales_total, returns_total, discount_total) = rows
        .first()
        .map(|r| (r.found, r.found_sales, r.sales_total, r.returns_total, r.found_discount))
        .unwrap_or_default();
    let int = |n: i64| i32::try_from(n).unwrap_or(i32::MAX);
    Ok(ReceiptList {
        count: int(found),
        sales_count: int(found_sales),
        returns_count: int(found - found_sales),
        discount_total,
        rows: rows
            .into_iter()
            .map(|r| {
                let mine: Vec<String> = items
                    .iter()
                    .filter(|i| i.check_id == r.id)
                    .map(|i| match &i.size {
                        Some(s) => format!("{} · {s}", i.name),
                        None => i.name.clone(),
                    })
                    .collect();
                let more = mine.len().saturating_sub(ITEMS_SHOWN);
                let profit = if r.kind == "return" {
                    r.cost - r.total
                } else {
                    r.total - r.cost
                };
                ReceiptRow {
                    id: r.id,
                    kind: r.kind,
                    number: r.number,
                    at: r.at.to_rfc3339(),
                    items: mine.into_iter().take(ITEMS_SHOWN).collect(),
                    more: i32::try_from(more).unwrap_or(i32::MAX),
                    seller: seller_text(r.shared, r.seller_first, r.seller_last),
                    customer: r.customer_id.map(|_| match r.customer_first {
                        Some(f) => name(Some(f), r.customer_last),
                        None => i18n::tr("customer-erased").to_owned(),
                    }),
                    pay: r.pay,
                    total: r.total,
                    qty: i32::try_from(r.qty).unwrap_or(i32::MAX),
                    discount: r.discount,
                    profit: see_profit.then_some(profit),
                    shift: r.shift,
                    fiscal_number: r.fiscal_number,
                }
            })
            .collect(),
        sales_total,
        returns_total,
        sellers: sellers
            .into_iter()
            .map(|(user_id, first, last, role_name)| StaffPerson {
                user_id,
                name: name(Some(first), last),
                role_name,
            })
            .collect(),
    })
}

/// Чек из «Продажи › Чеки» — по праву «список и карточка чеков»; «свои» — только свой чек.
pub async fn receipt(db: &Db, ctx: &Ctx, id: Uuid) -> AppResult<CheckView> {
    if let Some(me) = own_only(ctx, Permission::SalesReceiptsView) {
        let mut tx = db.tenant_tx(ctx.tenant_id).await?;
        let mine: bool = sqlx::query_scalar(
            "SELECT EXISTS (SELECT 1 FROM pos_checks WHERE id = $1 AND (seller_id = $2 OR cashier_id = $2))
                 OR EXISTS (SELECT 1 FROM pos_check_sellers WHERE check_id = $1 AND user_id = $2)",
        )
        .bind(id)
        .bind(me)
        .fetch_one(&mut *tx)
        .await?;
        tx.commit().await?;
        if !mine {
            return Err(AppError::NotFound);
        }
    }
    super::view(db, ctx, id).await
}

/// «Печать копии» из карточки чека — с тем же правом, что сама карточка.
pub async fn printed(db: &Db, ctx: &Ctx, id: Uuid) -> AppResult<()> {
    receipt(db, ctx, id).await?;
    super::printed(db, ctx, id).await
}

#[derive(FromRow)]
struct ShiftDb {
    id: Uuid,
    number: i32,
    opened_at: DateTime<Utc>,
    closed_at: Option<DateTime<Utc>>,
    status: String,
    z_sum: Option<i64>,
    cash_diff: Option<i64>,
    revenue: i64,
    cash: i64,
    cash_now: i64,
    staff: Vec<String>,
    day: NaiveDate,
    checks: i64,
    returns: i64,
    discounts: i64,
    profit: i64,
}

/// «Деньги › Касса»: смены магазина, новые сверху; прибыль — без товара без закупочной цены, как в «Прибыли» (ADR-0067
/// п. 5, замечание 702); плашки — открытая смена, наличные в кассе, смен за период.
pub async fn shifts(db: &Db, ctx: &Ctx, q: &ShiftQuery) -> AppResult<ShiftList> {
    let see_profit = ctx.granted.has(Permission::MoneyProfitView);
    let (from, to) = period(q.from.as_deref(), q.to.as_deref())?;
    let text =
        q.q.as_deref()
            .map(str::trim)
            .filter(|t| !t.is_empty())
            .map(|t| t.to_lowercase());
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    let all: Vec<ShiftDb> = sqlx::query_as(
        "SELECT s.id, s.number, s.opened_at, s.closed_at, s.status, s.z_sum, s.cash_diff - s.late_cash AS cash_diff,
                coalesce(sum(CASE WHEN c.kind = 'sale' THEN c.total ELSE -c.total END)
                         FILTER (WHERE c.status <> 'held'), 0)::bigint AS revenue,
                count(c.id) FILTER (WHERE c.status <> 'held' AND c.kind = 'sale') AS checks,
                coalesce(sum(c.total) FILTER (WHERE c.status <> 'held' AND c.kind = 'return'), 0)::bigint AS returns,
                coalesce(sum(c.discount_total) FILTER (WHERE c.status <> 'held' AND c.kind = 'sale'), 0)::bigint AS discounts,
                (coalesce(sum(CASE WHEN c.kind = 'sale' THEN c.total - c.cost_total ELSE c.cost_total - c.total END)
                          FILTER (WHERE c.status <> 'held'), 0) - coalesce(max(w.amount), 0))::bigint AS profit,
                coalesce((SELECT sum(CASE WHEN c2.kind = 'sale' THEN p.amount ELSE -p.amount END)
                          FROM pos_checks c2 JOIN pos_check_payments p ON p.check_id = c2.id AND p.method = 'cash'
                          WHERE c2.shift_id = s.id AND c2.status <> 'held'), 0)::bigint AS cash,
                (s.cash_start
                 + coalesce((SELECT sum(CASE WHEN c2.kind = 'sale' THEN p.amount ELSE -p.amount END)
                             FROM pos_checks c2 JOIN pos_check_payments p ON p.check_id = c2.id AND p.method = 'cash'
                             WHERE c2.shift_id = s.id AND c2.status <> 'held'), 0)
                 + coalesce((SELECT sum(CASE WHEN o.kind = 'in' THEN o.amount ELSE -o.amount END)
                             FROM cash_operations o WHERE o.shift_id = s.id), 0))::bigint AS cash_now,
                coalesce((SELECT array_agg(DISTINCT u.first_name ORDER BY u.first_name)
                          FROM shift_staff st JOIN users u ON u.id = st.user_id WHERE st.shift_id = s.id),
                         ARRAY[]::text[]) AS staff,
                (s.opened_at AT TIME ZONE t.timezone)::date AS day
         FROM shifts s JOIN tenants t ON t.id = s.tenant_id LEFT JOIN pos_checks c ON c.shift_id = s.id
              LEFT JOIN (SELECT x.shift_id, sum(round(l.amount::numeric * -m.qty / l.qty)) AS amount
                         FROM batches b JOIN stock_moves m ON m.batch_id = b.id
                              JOIN pos_check_lines l ON l.id = m.source_line_id JOIN pos_checks x ON x.id = l.check_id
                         WHERE NOT b.cost_known AND x.status <> 'held' GROUP BY x.shift_id) w ON w.shift_id = s.id
         WHERE ($1::uuid IS NULL OR s.store_id = $1)
           -- Открытые смены нужны плашке «Сейчас» при любом периоде.
           AND (s.status = 'open'
                OR (($2::date IS NULL OR (s.opened_at AT TIME ZONE t.timezone)::date >= $2)
                    AND ($3::date IS NULL OR (s.opened_at AT TIME ZONE t.timezone)::date <= $3)))
         GROUP BY s.id, t.timezone
         ORDER BY s.opened_at DESC",
    )
    .bind(ctx.store_id)
    .bind(from)
    .bind(to)
    .fetch_all(&mut *tx)
    .await?;
    let numbers = module_core::settings::numbers(&mut tx).await?;
    let mine = match ctx.device_id {
        Some(d) => crate::repo::open_shift(&mut tx, d).await?.map(|s| s.id),
        None => None,
    };
    tx.commit().await?;
    let view = |s: &ShiftDb| ShiftRowView {
        id: s.id,
        number: s.number,
        opened_at: s.opened_at.to_rfc3339(),
        closed_at: s.closed_at.map(|t| t.to_rfc3339()),
        staff: s.staff.clone(),
        revenue: s.revenue,
        cash: s.cash,
        z_sum: s.z_sum,
        cash_diff: s.cash_diff,
        status: s.status.clone(),
        checks: i32::try_from(s.checks).unwrap_or(i32::MAX),
        // Выручка на чек, как в «Аналитике» и «Прибыли» (ТЗ §7.4, замечание 701).
        avg_check: domain::analytics::ratio(s.revenue, 1, s.checks).map(|v| numbers.rounded(v)),
        card: s.revenue - s.cash,
        returns: s.returns,
        discounts: s.discounts,
        profit: see_profit.then_some(s.profit),
    };
    // Сначала смена, в которой работает это устройство: наличные те же, что в «Расходах» (замечание 1008).
    let here = |s: &&ShiftDb| Some(s.id) == mine;
    let current = all
        .iter()
        .find(here)
        .or_else(|| all.iter().find(|s| s.status == "open"));
    let cash_now = current.map(|s| s.cash_now);
    let current = current.map(view);
    let in_period: Vec<&ShiftDb> = all
        .iter()
        .filter(|s| from.is_none_or(|d| s.day >= d) && to.is_none_or(|d| s.day <= d))
        .collect();
    let period_count = i32::try_from(in_period.len()).unwrap_or(i32::MAX);
    let period_diff =
        i32::try_from(in_period.iter().filter(|s| s.cash_diff.is_some_and(|d| d != 0)).count()).unwrap_or(0);
    let rows: Vec<ShiftRowView> = in_period
        .into_iter()
        .filter(|s| {
            text.as_deref().is_none_or(|t| {
                s.staff.iter().any(|n| n.to_lowercase().contains(t))
                    || s.opened_at.format("%d.%m.%Y").to_string().contains(t)
                    || contracts::numbering::parse(t).is_some_and(|n| contracts::numbering::matches(s.number, n))
            })
        })
        .map(view)
        .collect();
    let revenue = rows.iter().map(|r| r.revenue).sum();
    Ok(ShiftList {
        rows,
        revenue,
        current,
        cash_now,
        period_count,
        period_diff,
    })
}
