//! Создание уведомлений по событиям шины и выдача их сотруднику.

use std::sync::Arc;

use chrono::Timelike;
use contracts::events::{
    CASH_MOVED, DEVICE_REGISTERED, EXPENSE_CREATED, ORDER_CANCELLED, PERMISSION_ANSWERED, PERMISSION_ASKED,
    PRICE_CHANGED, RIGHTS_CHANGED, SALARY_PAID, SHIFT_OPENED, STOCK_DOCUMENT_POSTED, STOCK_DOCUMENT_UNPOSTED,
};
use contracts::notify::{
    self as reg, Audience, EventDef, Freq, Level, NotificationList, NotificationQuery, NotificationView,
};
use module_core::outbox::Handler;
use platform::{AppError, AppResult, Ctx, Db};
use serde_json::Value;
use sqlx::{FromRow, PgConnection};
use uuid::Uuid;

use crate::{devices, digest, operations, recipients};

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
/// Событие шины: правка документа пришла поздно и не вошла (ADR-0137).
const DOCUMENT_LATE: &str = "sync.document.late";
const RESTORED_UNSENT: &str = "sync.restored.unsent";

/// Подписчики шины событий (outbox) модуля.
pub fn handlers() -> Vec<Handler> {
    vec![Arc::new(|conn, event, payload| {
        Box::pin(on_event(conn, event, payload))
    })]
}

async fn on_event(conn: &mut PgConnection, event: &str, payload: &Value) -> AppResult<()> {
    match event {
        SHIFT_CLOSED => {
            settle(conn, &["pos.shift_open"], uuid_of(payload, "shift_id")).await?;
            shift_closed(conn, payload).await?;
            operations::shift_total(conn, payload).await
        }
        CHECK_CREATED => {
            check_created(conn, payload).await?;
            order_issued(conn, payload).await?;
            operations::check(conn, payload).await?;
            refresh_low(conn).await
        }
        STOCK_DOCUMENT_POSTED => {
            settle(conn, &["stock.draft_waiting"], uuid_of(payload, "doc_id")).await?;
            operations::document(conn, payload).await?;
            refresh_low(conn).await
        }
        STOCK_DOCUMENT_UNPOSTED => {
            operations::document_undone(conn, payload).await?;
            refresh_low(conn).await
        }
        SHIFT_OPENED => operations::shift_opened(conn, payload).await,
        CASH_MOVED => operations::cash_moved(conn, payload).await,
        ORDER_CANCELLED => {
            settle(conn, ORDER_WAITS, uuid_of(payload, "order_id")).await?;
            operations::order_cancelled(conn, payload).await
        }
        PRICE_CHANGED => operations::price_changed(conn, payload).await,
        EXPENSE_CREATED => operations::expense(conn, payload).await,
        SALARY_PAID => operations::salary(conn, payload).await,
        RIGHTS_CHANGED => operations::rights(conn, payload).await,
        PERMISSION_ASKED => operations::asked(conn, payload).await,
        PERMISSION_ANSWERED => settle(conn, &["auth.ask"], uuid_of(payload, "ask_id")).await,
        DEVICE_REGISTERED => operations::device(conn, payload).await,
        PIN_FAILED => pin_failed(conn, payload).await,
        ORDER_CREATED => order_created(conn, payload).await,
        RETURN_TWICE => return_twice(conn, payload).await,
        SHIFT_MOVED => shift_moved(conn, payload).await,
        SHIFT_LATE => shift_late(conn, payload).await,
        PROMO_CREATED => promo_created(conn, payload).await,
        PRICE_CONFLICT => price_conflict(conn, payload).await,
        WENT_NEGATIVE => went_negative(conn, payload).await,
        SYNC_HELD => sync_held(conn, payload).await,
        DOCUMENT_LATE => document_late(conn, payload).await,
        RESTORED_UNSENT => restored_unsent(conn, payload).await,
        _ => Ok(()),
    }
}

/// Уведомления о заказе, который ещё не выдан.
const ORDER_WAITS: &[&str] = &["orders.new", "orders.short", "orders.waiting"];

/// Дело сделано — смена закрыта, заказ выдан или отменён: непрочитанное о нём больше не ждёт (замечание 568).
async fn settle(conn: &mut PgConnection, events: &[&str], object: Option<Uuid>) -> AppResult<()> {
    let events: Vec<String> = events.iter().map(|e| (*e).to_owned()).collect();
    sqlx::query(
        "UPDATE notifications SET read_at = now() WHERE event = ANY($1) AND object_id = $2 AND read_at IS NULL",
    )
    .bind(events)
    .bind(object)
    .execute(conn)
    .await?;
    Ok(())
}

/// Запись «Уведомлений» в журнал действий: Telegram и экран телефона — о самом сотруднике.
pub(crate) async fn log(conn: &mut PgConnection, ctx: &platform::Ctx, diff: Value) -> AppResult<()> {
    let user = ctx.user()?;
    module_core::audit::record(
        conn,
        module_core::audit::Entry {
            tenant_id: ctx.tenant_id,
            user_id: Some(user),
            device_id: ctx.device_id,
            entity: "notify_settings",
            entity_id: user,
            action: module_core::audit::Action::Update,
            confirmed_by: module_core::audit::Confirmed::None,
            diff: Some(diff),
            comment: None,
        },
    )
    .await
}

/// Заказ выдан чеком.
async fn order_issued(conn: &mut PgConnection, payload: &Value) -> AppResult<()> {
    let order: Option<Option<Uuid>> =
        sqlx::query_scalar("SELECT order_id FROM pos_checks WHERE id = $1 AND kind = 'sale' AND status <> 'held'")
            .bind(uuid_of(payload, "check_id"))
            .fetch_optional(&mut *conn)
            .await?;
    match order.flatten() {
        Some(id) => settle(conn, ORDER_WAITS, Some(id)).await,
        None => Ok(()),
    }
}

/// «24 000 ₸» — валюта страны без тиынов, с тиынами — «12 500,50 ₸».
pub fn money_text(v: i64) -> String {
    let sign = &module_core::country::pack().region().currency_sign;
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
        format!("{grouped}\u{a0}{sign}")
    } else {
        format!("{grouped},{frac:02}\u{a0}{sign}")
    }
}

/// Порог события в магазине: настройка или реестр.
pub(crate) async fn threshold(conn: &mut PgConnection, tenant: Uuid, def: &EventDef) -> AppResult<i64> {
    let saved: Option<Option<i64>> =
        sqlx::query_scalar("SELECT threshold FROM notify_events WHERE tenant_id = $1 AND event = $2")
            .bind(tenant)
            .bind(def.code)
            .fetch_optional(conn)
            .await?;
    Ok(saved.flatten().or(def.threshold).unwrap_or(0))
}

/// Новое уведомление.
pub(crate) struct New<'a> {
    pub tenant: Uuid,
    pub store: Option<Uuid>,
    pub def: &'a EventDef,
    /// Событие-источник: повторная обработка того же события ничего не добавляет.
    pub source: &'a str,
    pub title: &'a str,
    pub sub: &'a str,
    /// Куда ведёт нажатие: вид объекта и его id.
    pub object: (&'a str, Option<Uuid>),
    /// Кто провёл операцию или запросил — получатель событий `Audience::Requester`.
    pub requester: Option<Uuid>,
    /// Кому не сообщать: событие — его собственное действие.
    pub skip: Option<Uuid>,
    /// Напоминание заранее: только тем, у кого выбрано «За 3 дня и в сам день».
    pub ahead: bool,
    /// Событие одного компьютера: кассой, системным уведомлением и в Telegram — только этому сотруднику,
    /// остальным — в программе (замечание 580).
    pub near: Option<Uuid>,
}

#[derive(FromRow)]
struct Recipient {
    user_id: Uuid,
    role_id: Uuid,
    rights: Vec<String>,
    telegram_levels: Option<Vec<String>>,
}

/// Создать уведомление каждому получателю: сразу или в сводку — по настройке события. Что из этого покажет устройство,
/// решает оно само (`list`): в центре уведомлений есть всё.
pub(crate) async fn add(conn: &mut PgConnection, n: &New<'_>) -> AppResult<usize> {
    let setup = recipients::load(&mut *conn).await?.of(n.def);
    if setup.freq == Freq::Off || (n.ahead && setup.freq != Freq::Lead) {
        return Ok(0);
    }
    let due = match setup.freq {
        Freq::Day | Freq::Week => Some(digest::clock(&mut *conn).await?.next(setup.freq == Freq::Week)),
        _ => None,
    };
    let category = if due.is_some() { reg::DIGEST } else { n.def.level.code() };
    let rows: Vec<Recipient> = sqlx::query_as(
        "SELECT u.id AS user_id, u.role_id,
                ARRAY(SELECT p.permission FROM role_permissions p WHERE p.role_id = u.role_id) AS rights, p.telegram_levels
         FROM users u LEFT JOIN notify_user_prefs p ON p.user_id = u.id
         WHERE u.access_closed_at IS NULL",
    )
    .fetch_all(&mut *conn)
    .await?;
    let mut added = 0;
    for r in rows {
        let mine = match n.def.audience {
            Audience::Requester => n.requester == Some(r.user_id),
            Audience::Roles => setup.includes(r.role_id, r.user_id),
        };
        if !mine || !n.def.for_rights(&r.rights) || n.skip == Some(r.user_id) {
            continue;
        }
        let near = n.near.is_none_or(|u| u == r.user_id);
        let telegram = r
            .telegram_levels
            .unwrap_or_else(devices::telegram_default)
            .iter()
            .any(|l| l == category);
        let done = sqlx::query(
            "INSERT INTO notifications (id, tenant_id, store_id, user_id, event, section, level, title, sub, object_kind,
                                        object_id, source, in_app, till, desktop, telegram, due, read_at)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, true, $13, $14, $15, $16,
                     CASE WHEN $7 = 'confirm' THEN now() END)
             ON CONFLICT (source, user_id) DO NOTHING",
        )
        .bind(Uuid::now_v7())
        .bind(n.tenant)
        .bind(n.store)
        .bind(r.user_id)
        .bind(n.def.code)
        .bind(n.def.section.code())
        .bind(n.def.level.code())
        .bind(n.title)
        .bind(n.sub)
        .bind(n.object.0)
        .bind(n.object.1)
        .bind(n.source)
        .bind(setup.till && near)
        .bind(near)
        .bind(telegram && near)
        .bind(due)
        .execute(&mut *conn)
        .await?;
        added += usize::try_from(done.rows_affected()).unwrap_or(0);
    }
    Ok(added)
}

/// Новое уведомление о событии — каждому получателю.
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
    let object = (object_kind, object_id);
    create_for(conn, tenant, store, def, source, (title, sub), object, None).await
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

/// То же с получателем — тем, кто провёл операцию или запросил (`Audience::Requester`).
#[allow(clippy::too_many_arguments)]
pub async fn create_for(
    conn: &mut PgConnection,
    tenant: Uuid,
    store: Option<Uuid>,
    def: &EventDef,
    source: &str,
    (title, sub): (&str, &str),
    object: (&str, Option<Uuid>),
    requester: Option<Uuid>,
) -> AppResult<usize> {
    let new = New {
        tenant,
        store,
        def,
        source,
        title,
        sub,
        object,
        requester,
        skip: None,
        ahead: false,
        near: None,
    };
    add(conn, &new).await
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

/// «Недостача 12 000 ₸, смена № 4» — «Закрыта: Айгерим С. · причина: «…»».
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
    if diff == 0 || diff.abs() < threshold(conn, s.tenant_id, def).await? {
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
    in_app: bool,
    till: bool,
    store: Option<String>,
    wanted: bool,
    pushed: bool,
}

/// Больше уведомлений за 90 дней журнал не показывает.
const MAX_LIST: i32 = 5000;

/// Уведомления вошедшего сотрудника — центр уведомлений и журнал.
pub async fn list(db: &Db, ctx: &Ctx, q: &NotificationQuery) -> AppResult<NotificationList> {
    let user = ctx.user()?;
    let limit = i64::from(q.limit.unwrap_or(50).clamp(1, MAX_LIST));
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
    let text = q.q.as_deref().map(str::trim).filter(|t| !t.is_empty());
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    if q.open {
        crate::push::opened(&mut tx, user, ctx.device_id).await?;
    }
    let device = devices::load(&mut tx, user, ctx.device_id).await?.device;
    let offset = module_core::settings::tenant_offset(&mut tx).await?;
    let local = chrono::Utc::now().with_timezone(&offset);
    let quiet = devices::quiet(
        &device,
        i32::try_from(local.num_seconds_from_midnight() / 60).unwrap_or(0),
    );
    let rows: Vec<Row> = sqlx::query_as(
        "SELECT n.id, n.event, n.section, n.level, n.title, n.sub, n.at, n.read_at, n.object_kind, n.object_id,
                n.desktop, n.in_app, n.till, st.name AS store,
                CASE n.object_kind WHEN 'digest' THEN 'digest' ELSE n.level END = ANY($14) AS wanted,
                EXISTS (SELECT FROM notify_push_sent x WHERE x.notification_id = n.id AND x.device_id = $15) AS pushed
         FROM notifications n LEFT JOIN stores st ON st.id = n.store_id
         WHERE n.user_id = $1 AND n.due IS NULL AND n.at > now() - make_interval(days => $2)
           AND CASE WHEN $11 THEN (n.till OR CASE n.object_kind WHEN 'digest' THEN 'digest' ELSE n.level END = ANY($14))
                                  AND (n.read_at IS NULL OR (n.level = 'confirm' AND n.at > now() - interval '2 minutes'))
                    WHEN $12 THEN n.till ELSE n.in_app END
           AND (NOT $3 OR n.read_at IS NULL)
           AND (cardinality($4::text[]) = 0 OR n.section = ANY($4))
           AND (cardinality($5::text[]) = 0 OR n.level = ANY($5))
           AND ($13::text IS NULL OR n.event = $13)
           AND ($6::text IS NULL OR app_match(concat_ws(' ', n.title, n.sub), '', $6))
           AND ($8::text IS NULL OR ($8 = 'unread') = (n.read_at IS NULL))
           AND ($9::date IS NULL OR (n.at AT TIME ZONE (SELECT timezone FROM tenants WHERE id = app_tenant()))::date >= $9)
           AND ($10::date IS NULL OR (n.at AT TIME ZONE (SELECT timezone FROM tenants WHERE id = app_tenant()))::date <= $10)
         ORDER BY n.at DESC, n.id DESC LIMIT $7",
    )
    .bind(user)
    .bind(days)
    .bind(q.unread)
    .bind(q.section.as_slice())
    .bind(q.level.as_slice())
    .bind(text)
    .bind(limit)
    .bind(q.status.as_deref())
    .bind(from)
    .bind(to)
    .bind(q.news)
    .bind(q.till)
    .bind(q.event.as_deref())
    .bind(&device.levels)
    .bind(ctx.device_id)
    .fetch_all(&mut *tx)
    .await?;
    let (unread, unread_till): (i64, i64) = sqlx::query_as(
        "SELECT count(*) FILTER (WHERE in_app), count(*) FILTER (WHERE till) FROM notifications
         WHERE user_id = $1 AND read_at IS NULL AND due IS NULL",
    )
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
                title: r.title,
                sub: r.sub,
                at: r.at.to_rfc3339(),
                read: r.read_at.is_some(),
                object_kind: r.object_kind,
                object_id: r.object_id,
                desktop: r.desktop && r.wanted && (!quiet || r.level == Level::Error.code()),
                // Новое показывается строкой, только если категория выбрана на этом устройстве и телефон ещё не показал
                // его на заблокированном экране.
                in_app: r.in_app && (!q.news || (r.wanted && !r.pushed)),
                till: r.till && !(q.news && r.pushed),
                store: r.store.unwrap_or_default(),
                level: r.level,
            })
            .collect(),
        unread,
        unread_till,
        many_stores: stores > 1,
        sound: device.sound && !quiet,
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
pub async fn read_all(db: &Db, ctx: &Ctx, section: Option<&str>, till: bool) -> AppResult<()> {
    let user = ctx.user()?;
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    sqlx::query(
        "UPDATE notifications SET read_at = now()
         WHERE user_id = $1 AND read_at IS NULL AND due IS NULL AND ($2::text IS NULL OR section = $2)
           AND CASE WHEN $3 THEN till ELSE in_app END",
    )
    .bind(user)
    .bind(section)
    .bind(till)
    .execute(&mut *tx)
    .await?;
    tx.commit().await?;
    Ok(())
}

/// Фоновая задача: хранение 90 дней (ADR-0046 п. 6) — старые уведомления удаляются; «Смена не закрыта» —
/// проверка открытых смен; заказы, черновики, сроки расходов, дни рождения и сводки. Раз в 5 минут. `pc` — сервер на ПК.
pub fn spawn_cleanup(db: Db, pc: bool) {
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
            if let Err(e) = check_drafts(&db).await {
                tracing::warn!(error = %e, "notify: черновики не проверены");
            }
            if let Err(e) = digest::check_dates(&db).await {
                tracing::warn!(error = %e, "notify: дни рождения и сроки расходов не проверены");
            }
            if let Err(e) = digest::send(&db, if pc { digest::PC_LAG } else { 0 }).await {
                tracing::warn!(error = %e, "notify: сводка не собрана");
            }
            tokio::time::sleep(std::time::Duration::from_secs(300)).await;
        }
    });
}

pub(crate) fn uuid_of(payload: &Value, key: &str) -> Option<Uuid> {
    payload
        .get(key)
        .and_then(Value::as_str)
        .and_then(|s| Uuid::parse_str(s).ok())
}

#[derive(FromRow)]
struct CheckInfo {
    tenant_id: Uuid,
    store_id: Uuid,
    cashier_id: Uuid,
    kind: String,
    number: Option<i32>,
    total: i64,
    /// Только ручная скидка: акции и день рождения — не она (замечание 561).
    manual_discount: i64,
    reason: Option<String>,
}

#[derive(FromRow)]
struct SkuLeft {
    sku_id: Uuid,
    product_id: Uuid,
    name: String,
    size_label: Option<String>,
    unit: String,
    qty: i32,
}

/// Чек проведён: возврат дороже порога, ручная скидка больше порога, остаток в минусе, размер заканчивается.
async fn check_created(conn: &mut PgConnection, payload: &Value) -> AppResult<()> {
    let Some(id) = uuid_of(payload, "check_id") else {
        return Ok(());
    };
    let Some(c): Option<CheckInfo> = sqlx::query_as(
        "SELECT c.tenant_id, c.store_id, c.cashier_id, c.kind, c.number, c.total,
                (SELECT coalesce(sum(l.discount_amount), 0)::bigint FROM pos_check_lines l
                 WHERE l.check_id = c.id AND l.discount_kind = 'manual') AS manual_discount,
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
        if let Some(def) = reg::event("pos.return")
            && c.total >= threshold(conn, c.tenant_id, def).await?
        {
            let title = i18n::t!("notify-return", no = no, sum = money_text(c.total));
            let sub = c
                .reason
                .map(|r| i18n::t!("notify-return-reason", r = r))
                .unwrap_or_default();
            let new = New {
                tenant: c.tenant_id,
                store: Some(c.store_id),
                def,
                source: &format!("{}:{id}", def.code),
                title: &title,
                sub: &sub,
                object: ("check", Some(id)),
                requester: None,
                // Кто оформил возврат сам, получает «Возврат проведён» — второе о том же не нужно (замечание 622).
                skip: Some(c.cashier_id),
                ahead: false,
                near: None,
            };
            add(conn, &new).await?;
        }
    } else if let Some(def) = reg::event("pos.manual_discount")
        && c.manual_discount > 0
        && c.manual_discount >= threshold(conn, c.tenant_id, def).await?
    {
        let title = i18n::t!("notify-manual-discount", sum = money_text(c.manual_discount), no = no);
        let sub = i18n::t!("notify-receipt-sum", sum = money_text(c.total));
        create(
            conn,
            c.tenant_id,
            Some(c.store_id),
            def,
            &format!("{}:{id}", def.code),
            &title,
            &sub,
            "check",
            Some(id),
        )
        .await?;
    }
    // Возврат остаток только прибавляет: о минусе и «заканчивается» — после уменьшения (замечание 438).
    if c.kind == "return" {
        return Ok(());
    }
    // Остатки размеров сразу после этого чека: текущий минус движения после него (событие разбирается позже).
    let left: Vec<SkuLeft> = sqlx::query_as(
        "SELECT DISTINCT k.id AS sku_id, k.product_id, p.name, v.label AS size_label, p.unit_code AS unit, (coalesce(b.qty, 0) - coalesce((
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
        // Без размера — только название, без «, —» (замечание 707).
        let size = k.size_label.as_deref();
        let what = size.map_or_else(|| k.name.clone(), |s| format!("{}, {s}", k.name));
        if k.qty < 0 {
            if let Some(def) = reg::event("stock.negative") {
                let title = i18n::t!("notify-negative", what = what);
                let sub = i18n::t!("notify-after-sale", qty = qty_text(k.qty, &k.unit), no = no);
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
            && i64::from(k.qty) <= threshold(conn, c.tenant_id, def).await?
        {
            let title = match size {
                Some(_) => i18n::t!("notify-low", what = what),
                None => i18n::t!("notify-low-product", what = what),
            };
            let sub = i18n::t!("notify-left", qty = qty_text(k.qty, &k.unit));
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
    Ok(())
}

/// Остаток изменился — непрочитанные «Размер заканчивается» говорят об остатке на сейчас; стало больше порога —
/// уведомление прочитано: сообщать не о чем (замечание 510). Размер — в `source`: `stock.low:<sku>:<день>`.
async fn refresh_low(conn: &mut PgConnection) -> AppResult<()> {
    let Some(def) = reg::event("stock.low") else {
        return Ok(());
    };
    let rows: Vec<(Uuid, Uuid, String, i32, String)> = sqlx::query_as(
        "SELECT n.id, n.tenant_id, n.sub, coalesce(b.qty, 0), coalesce(p.unit_code, 'pcs') FROM notifications n
         LEFT JOIN products p ON p.id = n.object_id
         LEFT JOIN stock_balances b ON b.sku_id::text = split_part(n.source, ':', 2) AND b.store_id = n.store_id
         WHERE n.event = $1 AND n.read_at IS NULL AND n.source LIKE $1 || ':%'",
    )
    .bind(def.code)
    .fetch_all(&mut *conn)
    .await?;
    let Some(&(_, tenant, _, _, _)) = rows.first() else {
        return Ok(());
    };
    let limit = threshold(conn, tenant, def).await?;
    for (id, _, old, qty, unit) in rows {
        if i64::from(qty) > limit {
            sqlx::query("UPDATE notifications SET read_at = now() WHERE id = $1")
                .bind(id)
                .execute(&mut *conn)
                .await?;
            continue;
        }
        let sub = i18n::t!("notify-left", qty = qty_text(qty.max(0), &unit));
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

/// «2 пары», «−1 шт», «3 комплекта» — в единицах товара (замечание 582).
pub(crate) fn qty_text(q: i32, unit: &str) -> String {
    let n = q.unsigned_abs();
    let text = match unit {
        "pair" => i18n::t!("qty-pairs", n = n),
        "set" => i18n::t!("qty-sets", n = n),
        _ => i18n::t!("qty-pcs", n = n),
    };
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
    let threshold = threshold(conn, tenant, def).await?;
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

/// Магазин, склад, товар, его название, размер, остаток и единица.
type Negative = (Uuid, Uuid, Uuid, String, Option<String>, i32, String);

/// Остаток ушёл в минус, когда соединились продажи двух компьютеров (ТЗ §3.3). Узнают все компьютеры сразу, поэтому
/// источник — вариант и день: уведомление остаётся одно.
async fn went_negative(conn: &mut PgConnection, payload: &Value) -> AppResult<()> {
    let (Some(sku), Some(def)) = (uuid_of(payload, "sku_id"), reg::event("stock.negative")) else {
        return Ok(());
    };
    let Some((tenant, store, product, name, size, qty, unit)): Option<Negative> = sqlx::query_as(
        "SELECT b.tenant_id, b.store_id, p.id, p.name, v.label, b.qty, p.unit_code FROM stock_balances b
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
    let what = size.map_or_else(|| name.clone(), |s| format!("{name}, {s}"));
    let title = i18n::t!("notify-negative", what = what);
    let sub = i18n::t!("notify-after-sync", qty = qty_text(qty, &unit));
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

/// «Приёмка № 2-48».
fn document_name(kind: &str, number: Option<i32>) -> String {
    let name = match kind {
        "receipt" => i18n::tr("doc-receipt"),
        "writeoff" => i18n::tr("doc-writeoff"),
        "revalue" => i18n::tr("doc-revaluation"),
        "inventory" => i18n::tr("doc-inventory"),
        _ => i18n::tr("doc-any"),
    };
    number.map_or_else(
        || name.to_owned(),
        |n| format!("{name} № {}", contracts::numbering::text(n)),
    )
}

/// Что не дошло с компьютера.
enum Held<'a> {
    /// Сервер не принял операцию, программа отправит её снова.
    Operation,
    /// Записи остались в файле рядом с копиями базы: сколько и в каком.
    File(i64, &'a str),
    /// Документ уже провели, отменили или удалили на другом устройстве.
    Document(&'a Value),
}

/// Сервер учёта не принял операцию с этого компьютера (ADR-0063) — владельцу, не чаще раза в день.
async fn sync_held(conn: &mut PgConnection, payload: &Value) -> AppResult<()> {
    held(conn, payload, Held::Operation).await
}

/// Правка, сделанная без связи, пришла после того, как документ закончили на другом устройстве (ADR-0137).
async fn document_late(conn: &mut PgConnection, payload: &Value) -> AppResult<()> {
    held(conn, payload, Held::Document(payload)).await
}

/// Магазин восстановили из копии, а компьютер не успел отправить свои изменения: они в файле рядом с копиями базы
/// (замечание 631).
async fn restored_unsent(conn: &mut PgConnection, payload: &Value) -> AppResult<()> {
    let rows = payload.get("rows").and_then(Value::as_i64).unwrap_or(0);
    let file = payload.get("file").and_then(Value::as_str).unwrap_or_default();
    held(conn, payload, Held::File(rows, file)).await
}

async fn held(conn: &mut PgConnection, payload: &Value, what: Held<'_>) -> AppResult<()> {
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
    let mut link = None;
    let (source, title, sub) = match what {
        Held::Operation => (
            format!("{}:{device}:{today}", def.code),
            i18n::tr("notify-sync-held").to_owned(),
            i18n::t!("notify-sync-held-text", name = name),
        ),
        Held::File(rows, file) => (
            format!("{}:{device}:{file}", def.code),
            i18n::t!("notify-restored-unsent", rows = rows),
            i18n::t!("notify-restored-unsent-text", name = name, file = file),
        ),
        Held::Document(about) => {
            let Some(id) = uuid_of(about, "document_id") else {
                return Ok(());
            };
            let found: Option<(String, Option<i32>, String)> =
                sqlx::query_as("SELECT doc_type, number, status FROM documents WHERE id = $1")
                    .bind(id)
                    .fetch_optional(&mut *conn)
                    .await?;
            link = found.as_ref().map(|(kind, ..)| (kind.clone(), id));
            let given = |k: &str| about.get(k).and_then(Value::as_str).unwrap_or_default().to_owned();
            let number = || about.get("number")?.as_i64()?.try_into().ok();
            let (kind, number, status) = found.unwrap_or_else(|| (given("doc_type"), number(), String::new()));
            let document = document_name(&kind, number);
            let text = match status.as_str() {
                "posted" => i18n::t!("notify-document-late-posted", name = name),
                "" => i18n::t!("notify-document-late-deleted", name = name),
                _ => i18n::t!("notify-document-late-changed", name = name),
            };
            (
                format!("{}:{device}:{id}:{today}", def.code),
                i18n::t!("notify-document-late", document = document),
                text,
            )
        }
    };
    let (entity, entity_id) = link.map_or((String::new(), None), |(kind, id)| (kind, Some(id)));
    create(conn, tenant, None, def, &source, &title, &sub, &entity, entity_id).await?;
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
    // Принтер и сервер ПК — у одного компьютера: в тексте видно, у какого (замечание 580).
    let near = def.audience == Audience::Roles;
    let device: Option<String> = if near {
        sqlx::query_scalar("SELECT name FROM devices WHERE id = $1")
            .bind(ctx.device_id)
            .fetch_optional(&mut *tx)
            .await?
    } else {
        None
    };
    let sub = match device {
        Some(name) if sub.is_empty() => i18n::t!("notify-computer", name = name),
        Some(name) => format!("{} · {sub}", i18n::t!("notify-computer", name = name)),
        None => sub,
    };
    let new = New {
        tenant: ctx.tenant_id,
        store: ctx.store_id,
        def,
        source: &source,
        title: &title,
        sub: &sub,
        object: (if event == "system.printer" { "printer" } else { "" }, None),
        requester: Some(user),
        skip: None,
        ahead: false,
        near: near.then_some(user),
    };
    add(&mut tx, &new).await?;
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

/// Смена уже шла в назначенное время этого дня. Открытую позже закрыть к нему было нельзя: о ней — завтра
/// (замечание 550).
fn open_since(opened: chrono::NaiveDateTime, day: chrono::NaiveDate, minute: i64) -> bool {
    opened < day.and_time(chrono::NaiveTime::MIN) + chrono::Duration::minutes(minute)
}

/// «Смена не закрыта» — открытые смены всех магазинов по местному времени магазина (раз в 5 минут).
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
        let at = threshold(&mut tx, s.tenant_id, def).await?;
        // По часовому поясу магазина, не UTC (замечание 360).
        let offset = module_core::settings::tenant_offset(&mut tx).await?;
        if i64::from(s.local_minute) >= at
            && open_since(s.opened_at.with_timezone(&offset).naive_local(), s.local_date, at)
        {
            let title = i18n::t!(
                "notify-shift-open",
                number = contracts::numbering::text(s.number),
                time = format!("{:02}:{:02}", at / 60, at % 60)
            );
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
    let new = New {
        tenant,
        store: Some(store),
        def,
        source: &source,
        title: &title,
        sub: &sub,
        object: ("order", Some(id)),
        requester: None,
        skip: author,
        ahead: false,
        near: None,
    };
    add(conn, &new).await?;
    let Some(own) = reg::event("my.order") else {
        return Ok(());
    };
    let new = New {
        def: own,
        source: &format!("{}:{id}", own.code),
        title: &i18n::t!("notify-my-order", no = contracts::numbering::text(number)),
        requester: author,
        skip: None,
        ..new
    };
    add(conn, &new).await?;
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
    let new = New {
        tenant: p.tenant_id,
        store: None,
        def,
        source: &source,
        title: &title,
        sub: &sub,
        object: ("promo", Some(id)),
        requester: None,
        skip: p.created_by,
        ahead: false,
        near: None,
    };
    add(conn, &new).await?;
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
        if i64::from(o.days) >= threshold(&mut tx, o.tenant_id, late).await? {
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

#[derive(FromRow)]
struct WaitingDraft {
    tenant_id: Uuid,
    store_id: Uuid,
    doc_id: Uuid,
    doc_type: String,
    number: i32,
    author: String,
}

/// Черновики, которые их автор провести не может, — один раз тем, кому роль велит о них знать (замечание 634).
pub async fn check_drafts(db: &Db) -> AppResult<usize> {
    let Some(def) = reg::event("stock.draft_waiting") else {
        return Ok(0);
    };
    let mut tx = db.system_tx().await?;
    let drafts: Vec<WaitingDraft> = sqlx::query_as("SELECT * FROM notify_waiting_drafts()")
        .fetch_all(&mut *tx)
        .await?;
    tx.commit().await?;
    let mut n = 0;
    for d in drafts {
        let no = contracts::numbering::text(d.number);
        let title = match d.doc_type.as_str() {
            "receipt" => i18n::t!("notify-draft-receipt", no = no),
            "writeoff" => i18n::t!("notify-draft-writeoff", no = no),
            _ => i18n::t!("notify-draft-revalue", no = no),
        };
        let mut tx = db.tenant_tx(d.tenant_id).await?;
        n += create(
            &mut tx,
            d.tenant_id,
            Some(d.store_id),
            def,
            &format!("{}:{}", def.code, d.doc_id),
            &title,
            &i18n::t!("notify-draft-text", n = d.author),
            &d.doc_type,
            Some(d.doc_id),
        )
        .await?;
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
    let minutes = threshold(&mut tx, tenant, def).await?;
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

/// «Вышла новая версия программы» (ADR-0105) — во всех магазинах сервера; об одной версии — один раз.
pub async fn update_available(db: &Db, version: &str) -> AppResult<usize> {
    let Some(def) = reg::event("system.update") else {
        return Ok(0);
    };
    let mut tx = db.system_tx().await?;
    let tenants: Vec<Uuid> = sqlx::query_scalar("SELECT notify_all_tenants()")
        .fetch_all(&mut *tx)
        .await?;
    tx.commit().await?;
    let mut n = 0;
    for tenant in tenants {
        let mut tx = db.tenant_tx(tenant).await?;
        n += create(
            &mut tx,
            tenant,
            None,
            def,
            &format!("{}:{version}", def.code),
            &i18n::t!("notify-update", version = version),
            i18n::tr("notify-update-text"),
            "",
            None,
        )
        .await?;
        tx.commit().await?;
    }
    Ok(n)
}
