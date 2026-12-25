//! Создание уведомлений по событиям шины и выдача их сотруднику.

use std::sync::Arc;

use contracts::events::{STOCK_DOCUMENT_POSTED, STOCK_DOCUMENT_UNPOSTED};
use contracts::notify::{self as reg, EventDef, NotificationList, NotificationQuery, NotificationView, Recipients};
use module_core::outbox::Handler;
use platform::{AppError, AppResult, Ctx, Db};
use serde_json::Value;
use sqlx::{FromRow, PgConnection};
use uuid::Uuid;

/// Событие шины: смена закрыта (модуль pos).
const SHIFT_CLOSED: &str = "pos.shift.closed";
/// Событие шины: чек продажи или возврата проведён (модуль pos).
const CHECK_CREATED: &str = "pos.check.created";
/// Событие шины: неверный PIN-код (модуль auth), `count` — подряд.
const PIN_FAILED: &str = "auth.pin_failed";
/// Событие шины: новый заказ онлайн (модуль sales).
const ORDER_CREATED: &str = "sales.order.created";
const RETURN_TWICE: &str = "pos.return.twice";
const SHIFT_MOVED: &str = "pos.shift.moved";
const SHIFT_LATE: &str = "pos.shift.late";
const PROMO_CREATED: &str = "sales.promo.created";
const PRICE_CONFLICT: &str = "catalog.price.conflict";
const WENT_NEGATIVE: &str = "stock.balance.negative";
const SYNC_HELD: &str = "sync.operation.held";

/// Подписчики шины событий (outbox) модуля.
pub fn handlers() -> Vec<Handler> {
    vec![Arc::new(|conn, event, payload| {
        Box::pin(on_event(conn, event, payload))
    })]
}

async fn on_event(conn: &mut PgConnection, event: &str, payload: &Value) -> AppResult<()> {
    match event {
        SHIFT_CLOSED => shift_closed(conn, payload).await,
        CHECK_CREATED => {
            check_created(conn, payload).await?;
            refresh_low(conn).await
        }
        STOCK_DOCUMENT_POSTED | STOCK_DOCUMENT_UNPOSTED => refresh_low(conn).await,
        PIN_FAILED => pin_failed(conn, payload).await,
        ORDER_CREATED => order_created(conn, payload).await,
        RETURN_TWICE => return_twice(conn, payload).await,
        SHIFT_MOVED => shift_moved(conn, payload).await,
        SHIFT_LATE => shift_late(conn, payload).await,
        PROMO_CREATED => promo_created(conn, payload).await,
        PRICE_CONFLICT => price_conflict(conn, payload).await,
        WENT_NEGATIVE => went_negative(conn, payload).await,
        SYNC_HELD => sync_held(conn, payload).await,
        _ => Ok(()),
    }
}

/// «24 000 ₸» — тенге без тиынов, с тиынами — «12 500,50 ₸».
pub fn money_text(v: i64) -> String {
    let whole = (v / 100).abs().to_string();
    let mut grouped = String::new();
    for (i, c) in whole.chars().enumerate() {
        if i > 0 && (whole.len() - i).is_multiple_of(3) {
            grouped.push('\u{a0}');
        }
        grouped.push(c);
    }
    let frac = v.abs() % 100;
    if frac == 0 {
        format!("{grouped}\u{a0}₸")
    } else {
        format!("{grouped},{frac:02}\u{a0}₸")
    }
}

/// Порог и уровень события в магазине: настройка или реестр. У закреплённого уровня — всегда реестр.
async fn config(conn: &mut PgConnection, tenant: Uuid, def: &EventDef) -> AppResult<(Option<i64>, &'static str)> {
    let row: Option<(Option<i64>, Option<String>)> =
        sqlx::query_as("SELECT threshold, level FROM notify_events WHERE tenant_id = $1 AND event = $2")
            .bind(tenant)
            .bind(def.code)
            .fetch_optional(&mut *conn)
            .await?;
    let threshold = row.as_ref().and_then(|r| r.0).or(def.threshold);
    let level = match row.and_then(|r| r.1) {
        Some(l) if !def.pinned => match l.as_str() {
            "error" => "error",
            "info" => "info",
            _ => "warning",
        },
        _ => def.level.code(),
    };
    Ok((threshold, level))
}

#[derive(FromRow)]
struct Recipient {
    user_id: Uuid,
    code: String,
    /// Право события (`Recipients::With`) у роли есть.
    able: bool,
    receive: Option<bool>,
    in_app: Option<bool>,
    desktop: Option<bool>,
    telegram: Option<bool>,
    my_desktop: Option<bool>,
}

/// Получатель и его каналы для этого события.
struct Target {
    user: Uuid,
    in_app: bool,
    desktop: bool,
    telegram: bool,
}

/// Получатели события по ролям (настройка роли или реестр) и каналы каждого. Системную ошибку получают все роли;
/// уровень «Ошибка» у получающей роли в программе и в Telegram не отключается (ADR-0046 п. 2). `requester` — для
/// «Выгрузка готова»: только тот, кто запросил.
async fn recipients(
    conn: &mut PgConnection,
    def: &EventDef,
    level: &str,
    requester: Option<Uuid>,
) -> AppResult<Vec<Target>> {
    let right = match def.recipients {
        Recipients::With(p) => p.code(),
        _ => "",
    };
    let rows: Vec<Recipient> = sqlx::query_as(
        "SELECT u.id AS user_id, r.code,
                EXISTS (SELECT 1 FROM role_permissions rp WHERE rp.role_id = r.id AND rp.permission = $2) AS able, e.receive, e.in_app, e.desktop, e.telegram, p.desktop AS my_desktop
         FROM users u JOIN roles r ON r.id = u.role_id
         LEFT JOIN notify_role_events e ON e.role_id = r.id AND e.event = $1
         LEFT JOIN notify_user_prefs p ON p.user_id = u.id
         WHERE u.access_closed_at IS NULL",
    )
    .bind(def.code)
    .bind(right)
    .fetch_all(&mut *conn)
    .await?;
    let error = level == "error";
    Ok(rows
        .into_iter()
        .filter(|r| match def.recipients {
            Recipients::All => error || r.receive.unwrap_or(true),
            Recipients::With(_) => r.receive.unwrap_or(r.able),
            Recipients::Requester => requester == Some(r.user_id),
            Recipients::Roles(roles) => r.receive.unwrap_or_else(|| roles.iter().any(|c| c.as_str() == r.code)),
        })
        .map(|r| Target {
            user: r.user_id,
            in_app: error || r.in_app.unwrap_or(def.channels[0]),
            desktop: r.desktop.unwrap_or(def.channels[1]) && r.my_desktop.unwrap_or(true),
            telegram: error || r.telegram.unwrap_or(def.channels[2]),
        })
        .filter(|t| t.in_app || t.telegram)
        .collect())
}

/// Новое уведомление о событии — каждому получателю. `source` — событие-источник: повторная обработка того же
/// события ничего не добавляет.
#[allow(clippy::too_many_arguments)]
pub async fn create(
    conn: &mut PgConnection,
    tenant: Uuid,
    store: Option<Uuid>,
    def: &EventDef,
    source: &str,
    title: &str,
    sub: &str,
    object_kind: &str,
    object_id: Option<Uuid>,
) -> AppResult<usize> {
    create_for(
        conn,
        tenant,
        store,
        def,
        source,
        (title, sub),
        (object_kind, object_id),
        None,
    )
    .await
}

/// Демо-набор (замечание 342): по одному уведомлению каждого события реестра — все разделы и уровни — получателям
/// по настройкам роли, с пометкой «Демо» в тексте; запись в журнал действий. Только для демо-магазинов сервера
/// разработки; повторный запуск в тот же день ничего не дублирует.
pub async fn demo(conn: &mut PgConnection, tenant: Uuid, day: &str) -> AppResult<usize> {
    let mut n = 0;
    for def in reg::EVENTS {
        n += create(
            conn,
            tenant,
            None,
            def,
            &format!("demo:{}:{day}", def.code),
            &format!("Демо: {}", def.name()),
            "Пример для проверки уведомлений — не настоящее событие",
            "",
            None,
        )
        .await?;
    }
    sqlx::query(
        "INSERT INTO audit_log (id, tenant_id, entity, entity_id, action, confirmed_by, diff, comment)
         VALUES ($1, $2, 'notifications', $2, 'create', 'none', jsonb_build_object('demo', $3::int), $4)",
    )
    .bind(Uuid::now_v7())
    .bind(tenant)
    .bind(i32::try_from(n).unwrap_or(i32::MAX))
    .bind("Демо-уведомления всех разделов и уровней добавлены скриптом демо-набора (замечание 342)")
    .execute(&mut *conn)
    .await?;
    Ok(n)
}

/// То же с получателем-заказчиком: для событий, которые касаются одного сотрудника (`Recipients::Requester`).
#[allow(clippy::too_many_arguments)]
pub async fn create_for(
    conn: &mut PgConnection,
    tenant: Uuid,
    store: Option<Uuid>,
    def: &EventDef,
    source: &str,
    (title, sub): (&str, &str),
    (object_kind, object_id): (&str, Option<Uuid>),
    requester: Option<Uuid>,
) -> AppResult<usize> {
    let (_, level) = config(conn, tenant, def).await?;
    let mut n = 0;
    for t in recipients(conn, def, level, requester).await? {
        let done = sqlx::query(
            "INSERT INTO notifications (id, tenant_id, store_id, user_id, event, section, level, title, sub, object_kind,
                                        object_id, source, in_app, desktop, telegram)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)
             ON CONFLICT (source, user_id) DO NOTHING",
        )
        .bind(Uuid::now_v7())
        .bind(tenant)
        .bind(store)
        .bind(t.user)
        .bind(def.code)
        .bind(def.section.code())
        .bind(level)
        .bind(title)
        .bind(sub)
        .bind(object_kind)
        .bind(object_id)
        .bind(source)
        .bind(t.in_app)
        .bind(t.desktop)
        .bind(t.telegram)
        .execute(&mut *conn)
        .await?;
        n += usize::try_from(done.rows_affected()).unwrap_or(0);
    }
    Ok(n)
}

#[derive(FromRow)]
struct ClosedShift {
    tenant_id: Uuid,
    store_id: Uuid,
    number: i32,
    cash_diff: Option<i64>,
    comment: Option<String>,
    reason: Option<String>,
    first_name: Option<String>,
}

/// «Смена № 4 закрыта с недостачей 12 000 ₸» — «Закрыта: Айгерим С. · причина: «…»».
async fn shift_closed(conn: &mut PgConnection, payload: &Value) -> AppResult<()> {
    let Some(def) = reg::event("pos.shift_diff") else {
        return Ok(());
    };
    let id = payload
        .get("shift_id")
        .and_then(Value::as_str)
        .and_then(|s| Uuid::parse_str(s).ok())
        .ok_or_else(|| AppError::Internal("pos.shift.closed без shift_id".into()))?;
    let Some(s): Option<ClosedShift> = sqlx::query_as(
        "SELECT s.tenant_id, s.store_id, s.number, s.cash_diff - s.late_cash AS cash_diff, s.diff_comment AS comment, r.name AS reason,
                u.first_name || COALESCE(' ' || left(nullif(u.last_name, ''), 1) || '.', '') AS first_name
         FROM shifts s LEFT JOIN reasons r ON r.id = s.diff_reason_id LEFT JOIN users u ON u.id = s.closed_by
         WHERE s.id = $1",
    )
    .bind(id)
    .fetch_optional(&mut *conn)
    .await?
    else {
        return Ok(());
    };
    let diff = s.cash_diff.unwrap_or(0);
    let (threshold, _) = config(conn, s.tenant_id, def).await?;
    if diff == 0 || diff.abs() <= threshold.unwrap_or(0) {
        return Ok(());
    }
    let kind = if diff < 0 {
        i18n::tr("shift-shortage")
    } else {
        i18n::tr("shift-surplus")
    };
    let title = i18n::t!(
        "notify-shift-diff",
        number = contracts::numbering::text(s.number),
        kind = kind,
        sum = money_text(diff)
    );
    // «Закрыта: Дарья С.» — без «Закрыл(а)», имя с инициалом фамилии (замечание 353).
    let mut sub = s
        .first_name
        .map(|n| i18n::t!("notify-closed-by", n = n))
        .unwrap_or_default();
    let why = match (s.reason, s.comment) {
        (_, Some(c)) if !c.trim().is_empty() => Some(c),
        (Some(r), _) => Some(r),
        _ => None,
    };
    if let Some(w) = why {
        if !sub.is_empty() {
            sub.push_str(" · ");
        }
        sub.push_str(&i18n::t!("notify-reason", w = w));
    }
    create(
        conn,
        s.tenant_id,
        Some(s.store_id),
        def,
        &format!("{}:{id}", def.code),
        &title,
        &sub,
        "shift",
        Some(id),
    )
    .await?;
    Ok(())
}

#[derive(FromRow)]
struct Row {
    id: Uuid,
    event: String,
    section: String,
    level: String,
    title: String,
    sub: String,
    at: chrono::DateTime<chrono::Utc>,
    read_at: Option<chrono::DateTime<chrono::Utc>>,
    object_kind: String,
    object_id: Option<Uuid>,
    desktop: bool,
    store: Option<String>,
}

/// Уведомления вошедшего сотрудника — центр уведомлений и журнал.
pub async fn list(db: &Db, ctx: &Ctx, q: &NotificationQuery) -> AppResult<NotificationList> {
    let user = ctx.user()?;
    let limit = i64::from(q.limit.unwrap_or(50).clamp(1, 500));
    let days = i32::max(q.days.unwrap_or(90), 1);
    let date = |v: &Option<String>, what: &str| -> AppResult<Option<chrono::NaiveDate>> {
        v.as_deref()
            .filter(|t| !t.is_empty())
            .map(|t| {
                chrono::NaiveDate::parse_from_str(t, "%Y-%m-%d")
                    .map_err(|_| AppError::Validation(i18n::t!("date-iso-format", what = what)))
            })
            .transpose()
    };
    let (from, to) = (
        date(&q.from, i18n::tr("period-from"))?,
        date(&q.to, i18n::tr("period-to"))?,
    );
    let text =
        q.q.as_deref()
            .map(str::trim)
            .filter(|t| !t.is_empty())
            .map(|t| format!("%{t}%"));
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    let rows: Vec<Row> = sqlx::query_as(
        "SELECT n.id, n.event, n.section, n.level, n.title, n.sub, n.at, n.read_at, n.object_kind, n.object_id,
                n.desktop, st.name AS store
         FROM notifications n LEFT JOIN stores st ON st.id = n.store_id
         WHERE n.user_id = $1 AND n.in_app AND n.at > now() - make_interval(days => $2)
           AND (NOT $3 OR n.read_at IS NULL)
           AND ($4::text IS NULL OR n.section = $4)
           AND ($5::text IS NULL OR n.level = $5)
           AND ($6::text IS NULL OR n.title ILIKE $6 OR n.sub ILIKE $6)
           AND ($8::text IS NULL OR ($8 = 'unread') = (n.read_at IS NULL))
           AND ($9::date IS NULL OR (n.at AT TIME ZONE (SELECT timezone FROM tenants WHERE id = app_tenant()))::date >= $9)
           AND ($10::date IS NULL OR (n.at AT TIME ZONE (SELECT timezone FROM tenants WHERE id = app_tenant()))::date <= $10)
         ORDER BY n.at DESC, n.id DESC LIMIT $7",
    )
    .bind(user)
    .bind(days)
    .bind(q.unread)
    .bind(q.section.as_deref())
    .bind(q.level.as_deref())
    .bind(text.as_deref())
    .bind(limit)
    .bind(q.status.as_deref())
    .bind(from)
    .bind(to)
    .fetch_all(&mut *tx)
    .await?;
    let unread: i64 =
        sqlx::query_scalar("SELECT count(*) FROM notifications WHERE user_id = $1 AND read_at IS NULL AND in_app")
            .bind(user)
            .fetch_one(&mut *tx)
            .await?;
    let stores: i64 = sqlx::query_scalar("SELECT count(*) FROM stores")
        .fetch_one(&mut *tx)
        .await?;
    tx.commit().await?;
    Ok(NotificationList {
        items: rows
            .into_iter()
            .map(|r| NotificationView {
                id: r.id,
                event: r.event,
                section: r.section,
                level: r.level,
                title: r.title,
                sub: r.sub,
                at: r.at.to_rfc3339(),
                read: r.read_at.is_some(),
                object_kind: r.object_kind,
                object_id: r.object_id,
                desktop: r.desktop,
                store: r.store.unwrap_or_default(),
            })
            .collect(),
        unread,
        many_stores: stores > 1,
    })
}

/// Отметить прочитанным — своё уведомление.
pub async fn read(db: &Db, ctx: &Ctx, id: Uuid) -> AppResult<()> {
    let user = ctx.user()?;
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    let n = sqlx::query("UPDATE notifications SET read_at = coalesce(read_at, now()) WHERE id = $1 AND user_id = $2")
        .bind(id)
        .bind(user)
        .execute(&mut *tx)
        .await?
        .rows_affected();
    tx.commit().await?;
    if n == 0 {
        return Err(AppError::NotFound);
    }
    Ok(())
}

/// «Прочитать все» — свои непрочитанные (раздел — если выбран).
pub async fn read_all(db: &Db, ctx: &Ctx, section: Option<&str>) -> AppResult<()> {
    let user = ctx.user()?;
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    sqlx::query(
        "UPDATE notifications SET read_at = now() WHERE user_id = $1 AND read_at IS NULL AND ($2::text IS NULL OR section = $2)",
    )
    .bind(user)
    .bind(section)
    .execute(&mut *tx)
    .await?;
    tx.commit().await?;
    Ok(())
}

/// Фоновая задача: хранение 90 дней (ADR-0046 п. 6) — старые уведомления удаляются; «Смена не закрыта к 23:00» —
/// проверка открытых смен. Раз в 5 минут.
pub fn spawn_cleanup(db: Db) {
    tokio::spawn(async move {
        loop {
            match db.system_tx().await {
                Ok(mut tx) => {
                    let r = sqlx::query("SELECT notify_cleanup(90)").execute(&mut *tx).await;
                    if let Err(e) = r {
                        tracing::warn!(error = %e, "notify: старые уведомления не удалены");
                    }
                    let _ = tx.commit().await;
                }
                Err(e) => tracing::warn!(error = %e, "notify: нет подключения для очистки"),
            }
            if let Err(e) = check_open_shifts(&db).await {
                tracing::warn!(error = %e, "notify: открытые смены не проверены");
            }
            if let Err(e) = check_orders(&db).await {
                tracing::warn!(error = %e, "notify: заказы онлайн не проверены");
            }
            tokio::time::sleep(std::time::Duration::from_secs(300)).await;
        }
    });
}

fn uuid_of(payload: &Value, key: &str) -> Option<Uuid> {
    payload
        .get(key)
        .and_then(Value::as_str)
        .and_then(|s| Uuid::parse_str(s).ok())
}

#[derive(FromRow)]
struct CheckInfo {
    tenant_id: Uuid,
    store_id: Uuid,
    shift_id: Uuid,
    kind: String,
    number: Option<i32>,
    total: i64,
    discount_total: i64,
    reason: Option<String>,
}

#[derive(FromRow)]
struct SkuLeft {
    sku_id: Uuid,
    product_id: Uuid,
    name: String,
    size_label: Option<String>,
    qty: i32,
}

/// Чек проведён: возврат дороже порога, ручная скидка больше порога, остаток в минусе, размер заканчивается.
async fn check_created(conn: &mut PgConnection, payload: &Value) -> AppResult<()> {
    let Some(id) = uuid_of(payload, "check_id") else {
        return Ok(());
    };
    let Some(c): Option<CheckInfo> = sqlx::query_as(
        "SELECT c.tenant_id, c.store_id, c.shift_id, c.kind, c.number, c.total, c.discount_total,
                coalesce(nullif(trim(c.return_reason_text), ''), rs.name) AS reason
         FROM pos_checks c LEFT JOIN reasons rs ON rs.id = c.return_reason_id WHERE c.id = $1 AND c.status <> 'held'",
    )
    .bind(id)
    .fetch_optional(&mut *conn)
    .await?
    else {
        return Ok(());
    };
    let no = c.number.map(contracts::numbering::text).unwrap_or_default();
    if c.kind == "return" {
        if let Some(def) = reg::event("pos.return") {
            let (threshold, _) = config(conn, c.tenant_id, def).await?;
            if c.total > threshold.unwrap_or(0) {
                let title = i18n::t!("notify-return", no = no, sum = money_text(c.total));
                let sub = c
                    .reason
                    .map(|r| i18n::t!("notify-return-reason", r = r))
                    .unwrap_or_default();
                create(
                    conn,
                    c.tenant_id,
                    Some(c.store_id),
                    def,
                    &format!("{}:{id}", def.code),
                    &title,
                    &sub,
                    "shift",
                    Some(c.shift_id),
                )
                .await?;
            }
        }
    } else if let Some(def) = reg::event("pos.manual_discount") {
        let (threshold, _) = config(conn, c.tenant_id, def).await?;
        if c.discount_total > threshold.unwrap_or(0) {
            let title = i18n::t!("notify-manual-discount", sum = money_text(c.discount_total), no = no);
            let sub = i18n::t!("notify-receipt-sum", sum = money_text(c.total));
            create(
                conn,
                c.tenant_id,
                Some(c.store_id),
                def,
                &format!("{}:{id}", def.code),
                &title,
                &sub,
                "shift",
                Some(c.shift_id),
            )
            .await?;
        }
    }
    // Возврат остаток только прибавляет: о минусе и «заканчивается» — после уменьшения (замечание 438).
    if c.kind == "return" {
        return Ok(());
    }
    // Остатки размеров сразу после этого чека: текущий минус движения после него (событие разбирается позже).
    let left: Vec<SkuLeft> = sqlx::query_as(
        "SELECT DISTINCT k.id AS sku_id, k.product_id, p.name, v.label AS size_label, (coalesce(b.qty, 0) - coalesce((
                    SELECT sum(m.qty) FROM stock_moves m
                    WHERE m.sku_id = k.id AND m.store_id = $2
                      AND m.id > (SELECT c.id FROM stock_moves c WHERE c.source_id = $1 AND c.sku_id = k.id ORDER BY c.id DESC LIMIT 1)
                ), 0))::integer AS qty
         FROM pos_check_lines l JOIN skus k ON k.id = l.sku_id JOIN products p ON p.id = k.product_id
         LEFT JOIN size_values v ON v.id = k.size_value_id
         LEFT JOIN stock_balances b ON b.sku_id = k.id AND b.store_id = $2
         WHERE l.check_id = $1",
    )
    .bind(id)
    .bind(c.store_id)
    .fetch_all(&mut *conn)
    .await?;
    let offset = module_core::settings::tenant_offset(&mut *conn).await?;
    let today = chrono::Utc::now().with_timezone(&offset).date_naive();
    for k in left {
        let size = k.size_label.clone().unwrap_or_else(|| "—".into());
        if k.qty < 0 {
            if let Some(def) = reg::event("stock.negative") {
                let title = i18n::t!("notify-negative", name = k.name, size = size);
                let sub = i18n::t!("notify-after-sale", qty = qty_text(k.qty), no = no);
                create(
                    conn,
                    c.tenant_id,
                    Some(c.store_id),
                    def,
                    &format!("{}:{}:{id}", def.code, k.sku_id),
                    &title,
                    &sub,
                    "product",
                    Some(k.product_id),
                )
                .await?;
            }
        } else if k.qty > 0
            && let Some(def) = reg::event("stock.low")
        {
            let (threshold, _) = config(conn, c.tenant_id, def).await?;
            if i64::from(k.qty) <= threshold.unwrap_or(2) {
                let title = i18n::t!("notify-low", name = k.name, size = size);
                let sub = i18n::t!("notify-left", qty = qty_text(k.qty));
                // Не чаще раза в день на размер.
                create(
                    conn,
                    c.tenant_id,
                    Some(c.store_id),
                    def,
                    &format!("{}:{}:{today}", def.code, k.sku_id),
                    &title,
                    &sub,
                    "product",
                    Some(k.product_id),
                )
                .await?;
            }
        }
    }
    Ok(())
}

/// Остаток изменился — непрочитанные «Размер заканчивается» говорят об остатке на сейчас; стало больше порога —
/// уведомление прочитано: сообщать не о чем (замечание 510). Размер — в `source`: `stock.low:<sku>:<день>`.
async fn refresh_low(conn: &mut PgConnection) -> AppResult<()> {
    let Some(def) = reg::event("stock.low") else {
        return Ok(());
    };
    let rows: Vec<(Uuid, Uuid, String, i32)> = sqlx::query_as(
        "SELECT n.id, n.tenant_id, n.sub, coalesce(b.qty, 0) FROM notifications n
         LEFT JOIN stock_balances b ON b.sku_id::text = split_part(n.source, ':', 2) AND b.store_id = n.store_id
         WHERE n.event = $1 AND n.read_at IS NULL AND n.source LIKE $1 || ':%'",
    )
    .bind(def.code)
    .fetch_all(&mut *conn)
    .await?;
    let Some(&(_, tenant, _, _)) = rows.first() else {
        return Ok(());
    };
    let (threshold, _) = config(conn, tenant, def).await?;
    for (id, _, old, qty) in rows {
        if i64::from(qty) > threshold.unwrap_or(2) {
            sqlx::query("UPDATE notifications SET read_at = now() WHERE id = $1")
                .bind(id)
                .execute(&mut *conn)
                .await?;
            continue;
        }
        let sub = i18n::t!("notify-left", qty = qty_text(qty.max(0)));
        if sub != old {
            sqlx::query("UPDATE notifications SET sub = $2 WHERE id = $1")
                .bind(id)
                .bind(&sub)
                .execute(&mut *conn)
                .await?;
        }
    }
    Ok(())
}

/// «2 пары», «−1 пара».
fn qty_text(q: i32) -> String {
    let text = i18n::t!("qty-pairs", n = q.unsigned_abs());
    if q < 0 { format!("−{text}") } else { text }
}

/// «5 неверных PIN-кодов подряд: Айгерим» — когда счётчик дошёл до порога.
async fn pin_failed(conn: &mut PgConnection, payload: &Value) -> AppResult<()> {
    let (Some(user), Some(count)) = (
        uuid_of(payload, "user_id"),
        payload.get("count").and_then(Value::as_i64),
    ) else {
        return Ok(());
    };
    let Some(def) = reg::event("staff.wrong_pin") else {
        return Ok(());
    };
    let Some((tenant, first)): Option<(Uuid, String)> =
        sqlx::query_as("SELECT tenant_id, first_name FROM users WHERE id = $1")
            .bind(user)
            .fetch_optional(&mut *conn)
            .await?
    else {
        return Ok(());
    };
    let (threshold, _) = config(conn, tenant, def).await?;
    let threshold = threshold.unwrap_or(5);
    // Вход приостанавливается раньше порога (после 5 ошибок счётчик сбрасывается) — тогда уведомление при паузе.
    let locked = payload.get("locked").and_then(Value::as_bool).unwrap_or(false);
    if count != threshold && !(locked && count < threshold) {
        return Ok(());
    }
    let title = i18n::t!("notify-wrong-pin", count = count, first = first);
    let sub = if locked { i18n::tr("notify-login-paused") } else { "" };
    let source = format!("{}:{user}:{}", def.code, chrono::Utc::now().format("%Y%m%d%H%M"));
    create(conn, tenant, None, def, &source, &title, sub, "user", Some(user)).await?;
    Ok(())
}

/// По одной строке чека вернули больше, чем продали: возврат сделали на двух компьютерах (вопрос 130).
async fn return_twice(conn: &mut PgConnection, payload: &Value) -> AppResult<()> {
    let (Some(line), Some(def)) = (uuid_of(payload, "line_id"), reg::event("pos.return_twice")) else {
        return Ok(());
    };
    let back = payload.get("returned").and_then(Value::as_i64).unwrap_or(0);
    let Some((tenant, store, check, number, name, sold)): Option<(Uuid, Uuid, Uuid, i32, String, i32)> =
        sqlx::query_as(
            "SELECT l.tenant_id, c.store_id, c.id, coalesce(c.number, 0), p.name, l.qty FROM pos_check_lines l
             JOIN pos_checks c ON c.id = l.check_id JOIN skus k ON k.id = l.sku_id JOIN products p ON p.id = k.product_id
             WHERE l.id = $1",
        )
        .bind(line)
        .fetch_optional(&mut *conn)
        .await?
    else {
        return Ok(());
    };
    let title = i18n::t!("notify-return-twice", name = name);
    let no = contracts::numbering::text(number);
    let sub = i18n::t!("notify-return-twice-text", no = no, sold = sold, back = back);
    let source = format!("{}:{line}", def.code);
    create(
        conn,
        tenant,
        Some(store),
        def,
        &source,
        &title,
        &sub,
        "check",
        Some(check),
    )
    .await?;
    Ok(())
}

/// Смену продолжили на другом компьютере: владельца при этом нет, он узнаёт, кто и с какими деньгами (ADR-0082).
async fn shift_moved(conn: &mut PgConnection, payload: &Value) -> AppResult<()> {
    #[derive(FromRow)]
    struct Moved {
        id: Uuid,
        tenant_id: Uuid,
        store_id: Uuid,
        number: i32,
        from_name: String,
        to_name: String,
        who: String,
        diff: i64,
    }
    let (Some(shift), Some(def)) = (uuid_of(payload, "shift_id"), reg::event("pos.shift_moved")) else {
        return Ok(());
    };
    let Some(m): Option<Moved> = sqlx::query_as(
        "SELECT m.id, m.tenant_id, s.store_id, s.number, f.name AS from_name, t.name AS to_name,
                u.first_name || coalesce(' ' || left(nullif(u.last_name, ''), 1) || '.', '') AS who,
                m.cash_counted - m.cash_expected AS diff
         FROM shift_moves m JOIN shifts s ON s.id = m.shift_id JOIN devices f ON f.id = m.from_device_id
              JOIN devices t ON t.id = m.to_device_id JOIN users u ON u.id = m.user_id
         WHERE m.shift_id = $1 ORDER BY m.at DESC LIMIT 1",
    )
    .bind(shift)
    .fetch_optional(&mut *conn)
    .await?
    else {
        return Ok(());
    };
    let no = contracts::numbering::text(m.number);
    let title = i18n::t!("notify-shift-moved", number = no, name = m.to_name);
    let sub = i18n::t!(
        "notify-shift-moved-text",
        from = m.from_name,
        who = m.who,
        diff = diff_text(m.diff)
    );
    let source = format!("{}:{}", def.code, m.id);
    create(
        conn,
        m.tenant_id,
        Some(m.store_id),
        def,
        &source,
        &title,
        &sub,
        "shift",
        Some(shift),
    )
    .await?;
    Ok(())
}

/// В закрытую смену пришли чеки компьютера, на котором она начиналась (ADR-0082).
async fn shift_late(conn: &mut PgConnection, payload: &Value) -> AppResult<()> {
    let (Some(shift), Some(event), Some(def)) = (
        uuid_of(payload, "shift_id"),
        uuid_of(payload, "event_id"),
        reg::event("pos.shift_late"),
    ) else {
        return Ok(());
    };
    let Some((tenant, store, number, diff, late)): Option<(Uuid, Uuid, i32, i64, i64)> = sqlx::query_as(
        "SELECT tenant_id, store_id, number, coalesce(cash_diff, 0), late_cash FROM shifts WHERE id = $1",
    )
    .bind(shift)
    .fetch_optional(&mut *conn)
    .await?
    else {
        return Ok(());
    };
    let title = i18n::t!("notify-shift-late", number = contracts::numbering::text(number));
    let sub = i18n::t!(
        "notify-shift-late-text",
        old = diff_text(diff),
        new = diff_text(diff - late)
    );
    let source = format!("{}:{event}", def.code);
    create(
        conn,
        tenant,
        Some(store),
        def,
        &source,
        &title,
        &sub,
        "shift",
        Some(shift),
    )
    .await?;
    Ok(())
}

/// «сходится», «недостача 500 ₸», «излишек 500 ₸».
fn diff_text(diff: i64) -> String {
    match diff {
        0 => i18n::tr("shift-move-match").into(),
        d if d < 0 => i18n::t!("shift-move-shortage", sum = money_text(d)),
        d => i18n::t!("shift-move-surplus", sum = money_text(d)),
    }
}

/// Цену товара изменили на двух компьютерах, не зная друг о друге (вопрос 128).
async fn price_conflict(conn: &mut PgConnection, payload: &Value) -> AppResult<()> {
    let price = |k: &str| payload.get(k).and_then(Value::as_i64);
    let (Some(product), Some(now), Some(other), Some(def)) = (
        uuid_of(payload, "product_id"),
        price("now"),
        price("other"),
        reg::event("stock.price_conflict"),
    ) else {
        return Ok(());
    };
    let Some((tenant, name)): Option<(Uuid, String)> =
        sqlx::query_as("SELECT tenant_id, name FROM products WHERE id = $1")
            .bind(product)
            .fetch_optional(&mut *conn)
            .await?
    else {
        return Ok(());
    };
    let title = i18n::t!("notify-price-conflict", name = name);
    let sub = i18n::t!(
        "notify-price-conflict-text",
        now = money_text(now),
        other = money_text(other)
    );
    let source = format!(
        "{}:{product}:{now}:{other}:{}",
        def.code,
        chrono::Utc::now().format("%Y%m%d%H%M")
    );
    create(conn, tenant, None, def, &source, &title, &sub, "product", Some(product)).await?;
    Ok(())
}

/// Остаток ушёл в минус, когда соединились продажи двух компьютеров (ТЗ §3.3). Узнают все компьютеры сразу, поэтому
/// источник — вариант и день: уведомление остаётся одно.
async fn went_negative(conn: &mut PgConnection, payload: &Value) -> AppResult<()> {
    let (Some(sku), Some(def)) = (uuid_of(payload, "sku_id"), reg::event("stock.negative")) else {
        return Ok(());
    };
    let Some((tenant, store, product, name, size, qty)): Option<(Uuid, Uuid, Uuid, String, Option<String>, i32)> =
        sqlx::query_as(
            "SELECT b.tenant_id, b.store_id, p.id, p.name, v.label, b.qty FROM stock_balances b
             JOIN skus k ON k.id = b.sku_id JOIN products p ON p.id = k.product_id
             LEFT JOIN size_values v ON v.id = k.size_value_id WHERE b.sku_id = $1 AND b.qty < 0",
        )
        .bind(sku)
        .fetch_optional(&mut *conn)
        .await?
    else {
        return Ok(());
    };
    let offset = module_core::settings::tenant_offset(&mut *conn).await?;
    let today = chrono::Utc::now().with_timezone(&offset).date_naive();
    let title = i18n::t!("notify-negative", name = name, size = size.unwrap_or_default());
    let sub = i18n::t!("notify-after-sync", qty = qty_text(qty));
    let source = format!("{}:{sku}:sync:{today}", def.code);
    create(
        conn,
        tenant,
        Some(store),
        def,
        &source,
        &title,
        &sub,
        "product",
        Some(product),
    )
    .await?;
    Ok(())
}

/// Сервер учёта не принял операцию с этого компьютера (ADR-0063) — владельцу, не чаще раза в день.
async fn sync_held(conn: &mut PgConnection, payload: &Value) -> AppResult<()> {
    let (Some(device), Some(def)) = (uuid_of(payload, "device_id"), reg::event("system.sync_held")) else {
        return Ok(());
    };
    let Some((tenant, name)): Option<(Uuid, String)> =
        sqlx::query_as("SELECT tenant_id, name FROM devices WHERE id = $1")
            .bind(device)
            .fetch_optional(&mut *conn)
            .await?
    else {
        return Ok(());
    };
    let offset = module_core::settings::tenant_offset(&mut *conn).await?;
    let today = chrono::Utc::now().with_timezone(&offset).date_naive();
    let source = format!("{}:{device}:{today}", def.code);
    let sub = i18n::t!("notify-sync-held-text", name = name);
    create(
        conn,
        tenant,
        None,
        def,
        &source,
        i18n::tr("notify-sync-held"),
        &sub,
        "",
        None,
    )
    .await?;
    Ok(())
}

/// Событие, о котором сообщает программа на компьютере (принтер не отвечает, выгрузка готова, работа без связи не
/// запустилась) — только эти три.
pub async fn client_event(db: &Db, ctx: &Ctx, event: &str, title: &str, sub: &str) -> AppResult<()> {
    let user = ctx.user()?;
    let def = match event {
        "system.printer" | "system.export_ready" | "system.pc_server" => reg::event(event).ok_or(AppError::NotFound)?,
        _ => {
            return Err(AppError::Validation(i18n::tr("notify-not-from-pc").into()));
        }
    };
    let title: String = title.trim().chars().take(200).collect();
    if title.is_empty() {
        return Err(AppError::Validation(i18n::tr("notify-empty").into()));
    }
    let sub: String = sub.trim().chars().take(300).collect();
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    let source = format!("{}:{}", def.code, Uuid::now_v7());
    create_for(
        &mut tx,
        ctx.tenant_id,
        ctx.store_id,
        def,
        &source,
        (&title, &sub),
        ("", None),
        Some(user),
    )
    .await?;
    tx.commit().await?;
    Ok(())
}

#[derive(FromRow)]
struct OpenShift {
    tenant_id: Uuid,
    store_id: Uuid,
    shift_id: Uuid,
    number: i32,
    opened_at: chrono::DateTime<chrono::Utc>,
    local_minute: i32,
    local_date: chrono::NaiveDate,
}

/// «Смена не закрыта к 23:00» — открытые смены всех магазинов по местному времени магазина (раз в 5 минут).
pub async fn check_open_shifts(db: &Db) -> AppResult<usize> {
    let mut tx = db.system_tx().await?;
    let open: Vec<OpenShift> = sqlx::query_as("SELECT * FROM notify_open_shifts()")
        .fetch_all(&mut *tx)
        .await?;
    tx.commit().await?;
    let Some(def) = reg::event("pos.shift_open") else {
        return Ok(0);
    };
    let mut n = 0;
    for s in open {
        let mut tx = db.tenant_tx(s.tenant_id).await?;
        let (threshold, _) = config(&mut tx, s.tenant_id, def).await?;
        let at = threshold.unwrap_or(23 * 60);
        if i64::from(s.local_minute) >= at {
            let title = i18n::t!(
                "notify-shift-open",
                number = contracts::numbering::text(s.number),
                time = format!("{:02}:{:02}", at / 60, at % 60)
            );
            // По часовому поясу магазина, не UTC (замечание 360).
            let offset = module_core::settings::tenant_offset(&mut tx).await?;
            let sub = i18n::t!(
                "notify-shift-opened",
                time = module_core::settings::local_text(s.opened_at, offset)
            );
            n += create(
                &mut tx,
                s.tenant_id,
                Some(s.store_id),
                def,
                &format!("{}:{}:{}", def.code, s.shift_id, s.local_date),
                &title,
                &sub,
                "shift",
                Some(s.shift_id),
            )
            .await?;
        }
        tx.commit().await?;
    }
    Ok(n)
}

/// «Новый заказ № 5» — всем получателям, кроме того, кто его записал.
async fn order_created(conn: &mut PgConnection, payload: &Value) -> AppResult<()> {
    let (Some(def), Some(id)) = (reg::event("orders.new"), uuid_of(payload, "order_id")) else {
        return Ok(());
    };
    let found: Option<(Uuid, Uuid, i32, i64, i64, Option<Uuid>)> = sqlx::query_as(
        "SELECT o.tenant_id, o.store_id, o.number, o.total, coalesce(sum(l.qty), 0)::bigint, o.created_by
         FROM orders o LEFT JOIN order_lines l ON l.order_id = o.id WHERE o.id = $1 GROUP BY o.id",
    )
    .bind(id)
    .fetch_optional(&mut *conn)
    .await?;
    let Some((tenant, store, number, total, qty, author)) = found else {
        return Ok(());
    };
    let source = format!("{}:{id}", def.code);
    let title = i18n::t!("notify-order-new", no = contracts::numbering::text(number));
    let sub = i18n::t!("notify-order-goods", qty = qty, sum = money_text(total));
    create(conn, tenant, Some(store), def, &source, &title, &sub, "order", Some(id)).await?;
    sqlx::query("DELETE FROM notifications WHERE source = $1 AND user_id = $2")
        .bind(&source)
        .bind(author)
        .execute(conn)
        .await?;
    Ok(())
}

#[derive(FromRow)]
struct NewPromo {
    tenant_id: Uuid,
    name: String,
    kind: String,
    percent_bp: Option<i32>,
    money: Option<i64>,
    created_by: Option<Uuid>,
    author: Option<String>,
}

/// «10 %», «12,5 %» — проценты из сотых долей.
fn percent_text(bp: i32) -> String {
    let (whole, frac) = (bp / 100, bp % 100);
    let tail = match frac {
        0 => String::new(),
        f if f % 10 == 0 => format!(",{}", f / 10),
        f => format!(",{f:02}"),
    };
    format!("{whole}{tail}\u{a0}%")
}

/// «Новая акция: Осень» — размер скидки и кто создал (ADR-0081, вопрос 233). Тому, кто создал, не пишем.
async fn promo_created(conn: &mut PgConnection, payload: &Value) -> AppResult<()> {
    let (Some(def), Some(id)) = (reg::event("promos.new"), uuid_of(payload, "promo_id")) else {
        return Ok(());
    };
    let Some(p): Option<NewPromo> = sqlx::query_as(
        "SELECT p.tenant_id, p.name, p.kind, p.percent_bp, p.money, p.created_by,
                u.first_name || COALESCE(' ' || left(nullif(u.last_name, ''), 1) || '.', '') AS author
         FROM promotions p LEFT JOIN users u ON u.id = p.created_by WHERE p.id = $1",
    )
    .bind(id)
    .fetch_optional(&mut *conn)
    .await?
    else {
        return Ok(());
    };
    let size = match (p.percent_bp, p.money) {
        (Some(bp), _) => percent_text(bp),
        (_, Some(m)) => money_text(m),
        _ => String::new(),
    };
    let mut sub = if p.kind == "fixed_price" {
        i18n::t!("notify-promo-price", size = size)
    } else {
        i18n::t!("notify-promo-discount", size = size)
    };
    if let Some(n) = p.author {
        sub.push_str(" · ");
        sub.push_str(&i18n::t!("notify-promo-by", n = n));
    }
    let source = format!("{}:{id}", def.code);
    let title = i18n::t!("notify-promo-new", name = p.name);
    create(conn, p.tenant_id, None, def, &source, &title, &sub, "promo", Some(id)).await?;
    sqlx::query("DELETE FROM notifications WHERE source = $1 AND user_id = $2")
        .bind(&source)
        .bind(p.created_by)
        .execute(conn)
        .await?;
    Ok(())
}

#[derive(FromRow)]
struct WaitingOrder {
    tenant_id: Uuid,
    store_id: Uuid,
    order_id: Uuid,
    number: i32,
    days: i32,
    short: bool,
    local_date: chrono::NaiveDate,
}

/// Заказы, которым не хватает товара (раз в день), и заказы, которые не забирают дольше порога (один раз).
pub async fn check_orders(db: &Db) -> AppResult<usize> {
    let mut tx = db.system_tx().await?;
    let waiting: Vec<WaitingOrder> = sqlx::query_as("SELECT * FROM notify_waiting_orders()")
        .fetch_all(&mut *tx)
        .await?;
    tx.commit().await?;
    let (Some(short), Some(late)) = (reg::event("orders.short"), reg::event("orders.waiting")) else {
        return Ok(0);
    };
    let mut n = 0;
    for o in waiting {
        let mut tx = db.tenant_tx(o.tenant_id).await?;
        let mut send: Vec<(&EventDef, String, String, &str)> = Vec::new();
        if o.short {
            send.push((
                short,
                format!("{}:{}:{}", short.code, o.order_id, o.local_date),
                i18n::t!("notify-order-short", no = contracts::numbering::text(o.number)),
                i18n::tr("notify-order-short-text"),
            ));
        }
        let (threshold, _) = config(&mut tx, o.tenant_id, late).await?;
        if i64::from(o.days) >= threshold.unwrap_or(3) {
            send.push((
                late,
                format!("{}:{}", late.code, o.order_id),
                i18n::t!(
                    "notify-order-waiting",
                    no = contracts::numbering::text(o.number),
                    days = o.days
                ),
                i18n::tr("notify-order-waiting-text"),
            ));
        }
        for (def, source, title, sub) in send {
            n += create(
                &mut tx,
                o.tenant_id,
                Some(o.store_id),
                def,
                &source,
                &title,
                sub,
                "order",
                Some(o.order_id),
            )
            .await?;
        }
        tx.commit().await?;
    }
    Ok(n)
}

/// «Нет связи дольше 1 ч» — сервер ПК без связи с сервером учёта с `since` (раз на один перерыв связи).
pub async fn offline(db: &Db, tenant: Uuid, since: chrono::DateTime<chrono::Utc>) -> AppResult<usize> {
    let Some(def) = reg::event("system.offline") else {
        return Ok(0);
    };
    let mut tx = db.tenant_tx(tenant).await?;
    let (threshold, _) = config(&mut tx, tenant, def).await?;
    let minutes = threshold.unwrap_or(60);
    if (chrono::Utc::now() - since).num_minutes() < minutes {
        return Ok(0);
    }
    let title = if minutes % 60 == 0 {
        i18n::t!("notify-offline-hours", hours = minutes / 60)
    } else {
        i18n::t!("notify-offline-minutes", minutes = minutes)
    };
    let sub = i18n::tr("notify-offline-text");
    let n = create(
        &mut tx,
        tenant,
        None,
        def,
        &format!("{}:{}", def.code, since.timestamp()),
        &title,
        sub,
        "",
        None,
    )
    .await?;
    tx.commit().await?;
    Ok(n)
}

/// «Резервная копия не создана» — ежедневную копию не смог сделать компьютер или сервер учёта (раз в сутки).
pub async fn backup_failed(db: &Db, tenant: Uuid, on_pc: bool) -> AppResult<usize> {
    let Some(def) = reg::event("system.backup_failed") else {
        return Ok(0);
    };
    let mut tx = db.tenant_tx(tenant).await?;
    let offset = module_core::settings::tenant_offset(&mut tx).await?;
    let today = chrono::Utc::now().with_timezone(&offset).date_naive();
    let n = create(
        &mut tx,
        tenant,
        None,
        def,
        &format!("{}:{today}", def.code),
        if on_pc {
            i18n::tr("notify-backup-failed")
        } else {
            i18n::tr("notify-backup-server-failed")
        },
        if on_pc {
            i18n::tr("notify-backup-text")
        } else {
            i18n::tr("notify-backup-server-text")
        },
        "",
        None,
    )
    .await?;
    tx.commit().await?;
    Ok(n)
}
