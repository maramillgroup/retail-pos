//! Сервер учёта: приём пакетов с ПК и начальная копия данных магазина (ADR-0044 п. 1).

use std::collections::{HashMap, HashSet};

use chrono::{DateTime, TimeDelta, Utc};
use contracts::Permission;
use contracts::pos::TakeShiftInput;
use contracts::sync::{
    HandOver, Presence, PresenceInput, PushFailed, PushInput, PushResult, Snapshot, SnapshotTable, SyncRow,
};
use module_core::audit::{self, Confirmed};
use module_core::{devices, links};
use module_pos::services::handover::{self, Incoming};
use platform::{AppError, AppResult, Ctx, Db};
use serde_json::Value;
use sqlx::{Connection, PgConnection, Row};
use uuid::Uuid;

use crate::tables::{self, Shape};
use crate::{data, documents, feed};

/// Не больше строк в одном пакете: пакет применяется одной транзакцией.
pub const MAX_ROWS: usize = 2000;

/// Строка принадлежит магазину устройства: у `tenants` — по `id`, у остальных — по `tenant_id`.
fn same_tenant(t: &str, row: &Value, tenant: &str) -> bool {
    let key = if t == "tenants" { "id" } else { "tenant_id" };
    row.get(key).and_then(Value::as_str) == Some(tenant)
}

/// Операции пакета в порядке завершения: на ПК следующая операция меняет строку только после завершения предыдущей,
/// поэтому порядок — по последней строке.
fn operations(rows: &[SyncRow]) -> Vec<(i64, Vec<&SyncRow>)> {
    let mut by_tx: HashMap<i64, Vec<&SyncRow>> = HashMap::new();
    for r in rows {
        by_tx.entry(r.tx.unwrap_or(0)).or_default().push(r);
    }
    let mut out: Vec<(i64, Vec<&SyncRow>)> = by_tx.into_iter().collect();
    out.sort_by_key(|(_, rows)| rows.iter().map(|r| r.seq).max());
    out
}

fn lost_parent(e: &AppError) -> bool {
    matches!(e, AppError::Db(sqlx::Error::Database(d)) if d.is_foreign_key_violation())
}

/// Откуда пришёл пакет: для соединения правок (вопрос 128).
pub(crate) struct Sender {
    pub(crate) tenant: Uuid,
    pub(crate) device: Uuid,
    /// На сколько часы сервера впереди часов ПК.
    ahead: TimeDelta,
    pub(crate) pulled: i64,
}

/// На сколько часы ПК отстают. Передача пакета тоже занимает время (до минуты, дольше не ждёт сам ПК): такая разница —
/// ещё не отставание, иначе у долгого пакета правки стали бы «позже», чем были.
fn clock_gap(seen: TimeDelta) -> TimeDelta {
    if seen.abs() < TimeDelta::seconds(90) {
        TimeDelta::zero()
    } else {
        seen
    }
}

/// Поля, которые меняются при любой правке: сами по себе они не правка.
const MARKS: [&str; 3] = ["updated_at", "updated_by", "version"];

/// Соединить правку с тем, что уже на сервере: по каждому полю действует последняя по времени. `false` — строки нет.
async fn merge(
    conn: &mut PgConnection,
    from: &Sender,
    s: &Shape,
    r: &SyncRow,
    row: &Value,
    cols: &[String],
) -> AppResult<bool> {
    let Some(now) = tables::read(conn, &r.tbl, s, &r.pk).await? else {
        return Ok(false);
    };
    let at = r.at.map_or_else(Utc::now, |t| t + from.ahead).min(Utc::now());
    sqlx::query("SELECT set_config('retail.sync_at', $1, true)")
        .bind(at.to_rfc3339())
        .execute(&mut *conn)
        .await?;
    let feed: Option<(Value, bool)> = sqlx::query_as(
        "SELECT cols, seq IS NULL OR seq > $4 FROM sync_feed WHERE tenant_id = $1 AND tbl = $2 AND pk = $3",
    )
    .bind(from.tenant)
    .bind(&r.tbl)
    .bind(&r.pk)
    .bind(from.pulled)
    .fetch_optional(&mut *conn)
    .await?;
    let (last, unseen) = feed.unwrap_or((Value::Null, false));
    let me = from.device.to_string();
    let mut keep: Vec<String> = Vec::new();
    let mut lost = false;
    for c in cols.iter().filter(|c| !MARKS.contains(&c.as_str())) {
        let other = last
            .get(c)
            .filter(|l| l.get("dev").and_then(Value::as_str) != Some(&me));
        let later = other
            .and_then(|l| l.get("at")?.as_str()?.parse::<DateTime<Utc>>().ok())
            .is_some_and(|t| t > at);
        let (mine, theirs) = (row.get(c), now.get(c));
        if other.is_some() && unseen && r.tbl == "products" && c == "sale_price" && mine != theirs {
            let (won, second) = if later { (theirs, mine) } else { (mine, theirs) };
            let about = serde_json::json!({ "product_id": row.get("id"), "now": won, "other": second });
            module_core::outbox::publish(conn, from.tenant, "catalog.price.conflict", about).await?;
        }
        if later {
            lost = true;
        } else {
            keep.push(c.clone());
        }
    }
    let mut row = row.clone();
    // Ничего не уступило — отметки правки (версия, время) принимаются и сами по себе.
    if !keep.is_empty() || !lost {
        keep.extend(cols.iter().filter(|c| MARKS.contains(&c.as_str())).cloned());
        // Версия после соединения новая: открытая где-то карточка с прежней версией не сохранится поверх чужой правки.
        let version = |v: &Value| v.get("version").and_then(Value::as_i64);
        if let (Some(theirs), Some(mine)) = (version(&now), version(&row))
            && theirs >= mine
        {
            row["version"] = (theirs + 1).into();
            lost = true;
        }
        tables::update(conn, &r.tbl, s, &row, &keep).await?;
    }
    if lost {
        echo(conn, from, &r.tbl, &r.pk).await?;
    }
    Ok(true)
}

/// Итог отличается от строки на этом ПК — она нужна и ему.
async fn echo(conn: &mut PgConnection, from: &Sender, tbl: &str, pk: &Value) -> AppResult<()> {
    sqlx::query(
        "UPDATE sync_feed SET device_id = NULL, seq = NULL, n = nextval('sync_feed_n_seq')
         WHERE tenant_id = $1 AND tbl = $2 AND pk = $3",
    )
    .bind(from.tenant)
    .bind(tbl)
    .bind(pk)
    .execute(conn)
    .await?;
    Ok(())
}

/// Строка с ПК не принята: ему и остальным уйдёт строка сервера, нет её на сервере — удаление. Отметки о выдаче у
/// строки может ещё не быть.
async fn give_back(conn: &mut PgConnection, from: &Sender, s: &Shape, r: &SyncRow) -> AppResult<()> {
    // Ключ с неверными значениями остановится здесь, а не у компьютеров при выдаче.
    let of = |v: &Value| -> Option<Value> {
        let key = |c: &String| Some((c.clone(), v.get(c).filter(|v| !v.is_null())?.clone()));
        s.pk.iter()
            .map(key)
            .collect::<Option<serde_json::Map<_, _>>>()
            .map(Value::Object)
    };
    let pk = of(&r.pk)
        .or_else(|| of(r.row.as_ref()?))
        .ok_or_else(|| AppError::Validation(i18n::tr("sync-bad-row").into()))?;
    tables::read(conn, &r.tbl, s, &pk).await?;
    let key = if r.tbl == "tenants" { "id" } else { "tenant_id" };
    sqlx::query("SELECT sync_feed_add($1, $2, $3)")
        .bind(&r.tbl)
        .bind(&pk)
        .bind(serde_json::json!({ key: from.tenant }))
        .execute(&mut *conn)
        .await?;
    echo(conn, from, &r.tbl, &pk).await
}

/// Учётные записи, роли и «PIN и защита» меняются на сервере учёта, с проверкой прав сотрудника (`accounts`): из
/// пакета они не применяются, остальное в той же операции — да.
fn server_only(r: &SyncRow) -> bool {
    let security = |v: &Value| v.get("key").and_then(Value::as_str) == Some("security");
    tables::SERVER_ONLY.contains(&r.tbl.as_str())
        || r.tbl == "settings" && (security(&r.pk) || r.row.as_ref().is_some_and(security))
}

/// Изменился только счётчик неверных PIN-кодов: у каждого компьютера он свой.
fn own_counter(r: &SyncRow) -> bool {
    r.tbl == "users"
        && r.cols.as_ref().is_some_and(|cols| {
            cols.iter()
                .all(|c| MARKS.contains(&c.as_str()) || tables::PIN_COUNTER.contains(&c.as_str()))
        })
}

/// Есть ли у строки изменение, которого этот компьютер ещё не получил.
async fn unseen(conn: &mut PgConnection, from: &Sender, r: &SyncRow) -> AppResult<bool> {
    Ok(sqlx::query_scalar(
        "SELECT EXISTS (SELECT FROM sync_feed
                        WHERE tenant_id = $1 AND tbl = $2 AND pk = $3 AND (seq IS NULL OR seq > $4))",
    )
    .bind(from.tenant)
    .bind(&r.tbl)
    .bind(&r.pk)
    .bind(from.pulled)
    .fetch_one(conn)
    .await?)
}

/// Запись журнала действий от имени другого устройства: в журнал идёт то, с которого пришла.
fn foreign_audit(r: &SyncRow, row: &Value, device: Uuid) -> Option<Value> {
    let named = row.get("device_id").and_then(Value::as_str)?;
    if r.tbl != "audit_log" || named == device.to_string() {
        return None;
    }
    let mut row = row.clone();
    row["device_id"] = device.to_string().into();
    Some(row)
}

/// Запись журнала пришла не сразу — действие сделали без связи: в неё пишется, когда она попала на сервер (ADR-0135).
/// Вернётся она и своему компьютеру. Повторно присланная запись остаётся с первой отметкой.
async fn late_audit(conn: &mut PgConnection, r: &SyncRow, row: &Value, from: &Sender) -> AppResult<Option<Value>> {
    if r.tbl != "audit_log" {
        return Ok(None);
    }
    let made = row
        .get("at")
        .and_then(Value::as_str)
        .and_then(|t| DateTime::parse_from_rfc3339(t).ok());
    let now = Utc::now();
    if made.is_none_or(|t| now - (t.with_timezone(&Utc) + from.ahead) < TimeDelta::seconds(LATE_SECS)) {
        return Ok(None);
    }
    let known: Option<Option<Value>> = sqlx::query_scalar("SELECT diff FROM audit_log WHERE id = ($1->>'id')::uuid")
        .bind(&r.pk)
        .fetch_optional(conn)
        .await?;
    let at = match known {
        Some(diff) => match diff.and_then(|mut d| d.get_mut("received_at").map(Value::take)) {
            Some(first) => first,
            None => return Ok(None),
        },
        None => now.to_rfc3339().into(),
    };
    let mut row = row.clone();
    if row["diff"].is_null() {
        row["diff"] = serde_json::json!({});
    }
    let Some(diff) = row["diff"].as_object_mut() else {
        return Ok(None);
    };
    diff.insert("received_at".into(), at);
    Ok(Some(row))
}

/// Обмен идёт раз в несколько секунд: позже — значит, связи не было.
const LATE_SECS: i64 = 120;

/// Эти записи два компьютера без связи заводят под одним ключом: вид, размер товара, место, штрихкод.
const SAME: [&str; 5] = ["product_types", "skus", "location_zones", "locations", "barcodes"];

/// Запись под этим ключом уже завёл другой компьютер — остаётся она. Один штрихкод у двух разных товаров — ошибка.
async fn made_before(conn: &mut PgConnection, s: &Shape, r: &SyncRow, row: &Value) -> AppResult<bool> {
    if !SAME.contains(&r.tbl.as_str()) {
        return Ok(false);
    }
    let Some(now) = tables::read(conn, &r.tbl, s, &r.pk).await? else {
        return Ok(false);
    };
    if r.tbl == "barcodes" && now.get("sku_id") != row.get("sku_id") {
        return Err(AppError::Validation(i18n::t!(
            "barcode-taken",
            code = r.pk.get("code").and_then(Value::as_str).unwrap_or_default()
        )));
    }
    Ok(now.get("created_at") != row.get("created_at"))
}

/// Отложенный чек удалили или продолжили на этом компьютере, а его уже оплатили на другом устройстве (ADR-0141):
/// проданное остаётся.
async fn sold_elsewhere(conn: &mut PgConnection, from: &Sender, r: &SyncRow) -> AppResult<bool> {
    let sql = match r.tbl.as_str() {
        "pos_checks" => {
            "SELECT EXISTS (SELECT FROM pos_checks c
                            WHERE c.id = ($1->>'id')::uuid AND c.status <> 'held' AND c.device_id <> $2)"
        }
        "pos_check_lines" => {
            "SELECT EXISTS (SELECT FROM pos_check_lines l JOIN pos_checks c ON c.id = l.check_id
                            WHERE l.id = ($1->>'id')::uuid AND c.status <> 'held' AND c.device_id <> $2)"
        }
        _ => return Ok(false),
    };
    Ok(sqlx::query_scalar(sql)
        .bind(&r.pk)
        .bind(from.device)
        .fetch_one(conn)
        .await?)
}

/// Применить строки одной операции. `lost_refs` — строки, где часть ссылок может вести к уже удалённому.
async fn apply(
    conn: &mut PgConnection,
    shapes: &mut HashMap<String, Shape>,
    from: &Sender,
    rows: &[&SyncRow],
    lost_refs: bool,
) -> AppResult<()> {
    let tenant = from.tenant.to_string();
    for r in rows {
        // ПК прежней версии присылает готовый остаток: он считается по движениям.
        if tables::COUNTED.contains(&r.tbl.as_str()) {
            continue;
        }
        if !tables::PUSHED.contains(&r.tbl.as_str()) {
            return Err(AppError::Validation(i18n::t!("sync-table-rejected", table = r.tbl)));
        }
        if !shapes.contains_key(&r.tbl) {
            shapes.insert(r.tbl.clone(), tables::shape(conn, &r.tbl).await?);
        }
        let s = shapes
            .get(&r.tbl)
            .ok_or_else(|| AppError::Internal("нет описания таблицы".into()))?;
        if server_only(r) {
            if !own_counter(r) || unseen(conn, from, r).await? {
                give_back(conn, from, s, r).await?;
            }
            continue;
        }
        match (r.op.as_str(), &r.row) {
            ("upsert", Some(row)) => {
                if !same_tenant(&r.tbl, row, &tenant) {
                    return Err(AppError::Forbidden);
                }
                let fixed;
                let mut back = false;
                let row = if lost_refs {
                    fixed = tables::without_lost_refs(conn, &r.tbl, row).await?;
                    &fixed
                } else {
                    row
                };
                let late = late_audit(conn, r, row, from).await?;
                if late.is_some() {
                    back = true;
                }
                let row = late.as_ref().unwrap_or(row);
                let relabelled = foreign_audit(r, row, from.device);
                if relabelled.is_some() {
                    back = true;
                }
                let row = relabelled.as_ref().unwrap_or(row);
                let changed;
                let row =
                    match handover::incoming(conn, from.device, from.pulled, &r.tbl, row, r.cols.as_deref()).await? {
                        Incoming::Apply => row,
                        Incoming::Skip => {
                            echo(conn, from, &r.tbl, &r.pk).await?;
                            continue;
                        }
                        Incoming::Changed(to) => {
                            changed = to;
                            back = true;
                            &changed
                        }
                    };
                let place = match documents::same_place(conn, r, row).await? {
                    Some(p) => Some(p),
                    None => documents::next_attempt(conn, r, row).await?,
                };
                if place.is_some() {
                    back = true;
                }
                let row = place.as_ref().unwrap_or(row);
                let merged = match &r.cols {
                    Some(cols) => merge(conn, from, s, r, row, cols).await?,
                    None => false,
                };
                if merged {
                    continue;
                }
                if made_before(conn, s, r, row).await? {
                    echo(conn, from, &r.tbl, &r.pk).await?;
                    continue;
                }
                // Основной штрихкод у размера один: первый пришедший.
                if r.tbl == "barcodes" && tables::other_primary(conn, row).await? {
                    let mut second = row.clone();
                    second["is_primary"] = false.into();
                    tables::upsert(conn, &r.tbl, s, &second).await?;
                    echo(conn, from, &r.tbl, &r.pk).await?;
                    continue;
                }
                tables::upsert(conn, &r.tbl, s, row).await?;
                if back {
                    echo(conn, from, &r.tbl, &r.pk).await?;
                }
            }
            // Журнал действий только пополняется.
            ("delete", _) if r.tbl == "audit_log" => {
                return Err(AppError::Validation(i18n::tr("sync-bad-row").into()));
            }
            ("delete", _) if sold_elsewhere(conn, from, r).await? => give_back(conn, from, s, r).await?,
            ("delete", _) => tables::delete(conn, &r.tbl, s, &r.pk).await?,
            _ => return Err(AppError::Validation(i18n::tr("sync-bad-row").into())),
        }
    }
    Ok(())
}

/// Операция опоздала (ADR-0137): документ за это время провели, отменили или удалили на другом устройстве. Компьютер
/// получит обратно то, что на сервере. В истории его действия остаются с пометкой; выданные номера документов не
/// повторяются.
async fn refuse(
    conn: &mut PgConnection,
    shapes: &mut HashMap<String, Shape>,
    from: &Sender,
    rows: &[&SyncRow],
) -> AppResult<()> {
    for r in rows {
        let t = r.tbl.as_str();
        if t == "audit_log" || t == "doc_counters" {
            let mut kept = (*r).clone();
            if let Some(row) = kept.row.as_mut().filter(|_| t == "audit_log") {
                let was = row.get("comment").and_then(Value::as_str).filter(|c| !c.is_empty());
                let mark = i18n::tr("audit-late");
                row["comment"] = was.map_or_else(|| mark.to_owned(), |c| format!("{c}. {mark}")).into();
            }
            apply(conn, shapes, from, &[&kept], true).await?;
            echo(conn, from, t, &r.pk).await?;
            continue;
        }
        if tables::COUNTED.contains(&t) || !tables::PUSHED.contains(&t) {
            continue;
        }
        if !shapes.contains_key(t) {
            shapes.insert(t.to_owned(), tables::shape(conn, t).await?);
        }
        if let Some(s) = shapes.get(t) {
            give_back(conn, from, s, r).await?;
        }
    }
    Ok(())
}

/// Строки проданного, по которым есть возвраты среди принятых строк.
fn returned_lines(rows: &[&SyncRow]) -> impl Iterator<Item = Uuid> {
    rows.iter()
        .filter(|r| r.tbl == "pos_check_lines")
        .filter_map(|r| r.row.as_ref()?.get("original_line_id")?.as_str()?.parse().ok())
}

/// Смены среди строк и сколько в каждую пришло новых чеков и кассовых операций (отложенные не в счёт).
fn arrived_in_shifts(rows: &[&SyncRow]) -> Vec<(Uuid, i64)> {
    let id = |r: &SyncRow, k: &str| r.row.as_ref()?.get(k)?.as_str()?.parse::<Uuid>().ok();
    rows.iter()
        .filter_map(|r| match r.tbl.as_str() {
            "shifts" => Some((id(r, "id")?, 0)),
            "pos_checks" | "cash_operations" => {
                let held = r.row.as_ref()?.get("status").and_then(Value::as_str) == Some("held");
                Some((id(r, "shift_id")?, i64::from(r.cols.is_none() && !held)))
            }
            _ => None,
        })
        .collect()
}

/// Чьи изменения записываются в журнал выдачи: `None` — самого сервера, их получат все компьютеры.
async fn sent_by(conn: &mut PgConnection, device: Option<Uuid>) -> AppResult<()> {
    sqlx::query("SELECT set_config('retail.sync_device', $1, true), set_config('retail.sync_at', '', true)")
        .bind(device.map(|d| d.to_string()).unwrap_or_default())
        .execute(conn)
        .await?;
    Ok(())
}

/// Варианты товара, чьи движения или партии есть среди строк.
fn moved_skus(rows: &[&SyncRow]) -> impl Iterator<Item = Uuid> {
    rows.iter()
        .filter(|r| matches!(r.tbl.as_str(), "stock_moves" | "batches"))
        .filter_map(|r| r.row.as_ref()?.get("sku_id")?.as_str()?.parse().ok())
}

/// Партии, у которых среди строк изменилась доставка (ADR-0067). Партия — в ключе: у удалённой строки есть только он.
pub(crate) fn delivered_batch(tbl: &str, pk: &Value) -> Option<Uuid> {
    (tbl == "batch_deliveries")
        .then(|| pk.get("batch_id")?.as_str()?.parse().ok())
        .flatten()
}

/// Пакет с ПК: каждая операция применяется целиком или не применяется совсем; непринятые возвращаются в `failed` и
/// остальным не мешают. Пакет с уже принятым `batch_id` не применяется. Остатки пересчитываются по движениям.
pub async fn push(db: &Db, ctx: &Ctx, input: &PushInput) -> AppResult<PushResult> {
    let d = ctx.device()?;
    if input.rows.len() > MAX_ROWS {
        return Err(AppError::Validation(i18n::t!("sync-rows-max", max = MAX_ROWS)));
    }
    let mut tx = db.tenant_tx(d.tenant_id).await?;
    // Компьютеры одного магазина — по очереди: иначе два пакета с одним товаром ждали бы друг друга.
    data::lock(&mut tx, d.tenant_id).await?;
    data::check_epoch(&mut tx, d.tenant_id, input.epoch).await?;
    let seen: Option<Option<Value>> = sqlx::query_scalar("SELECT errors FROM sync_batches WHERE id = $1")
        .bind(input.batch_id)
        .fetch_optional(&mut *tx)
        .await?;
    if let Some(errors) = seen {
        tx.commit().await?;
        return Ok(PushResult {
            applied: 0,
            duplicate: true,
            failed: errors.and_then(|e| serde_json::from_value(e).ok()).unwrap_or_default(),
        });
    }
    // ПК прежней версии не знает об отложенных операциях и удалил бы их у себя: для него — всё или ничего.
    let old_pc = input.rows.iter().any(|r| r.tx.is_none());
    let from = Sender {
        tenant: d.tenant_id,
        device: d.device_id,
        ahead: input.sent_at.map_or(TimeDelta::zero(), |t| clock_gap(Utc::now() - t)),
        pulled: input.pulled.unwrap_or(0),
    };
    sqlx::query("SELECT set_config('retail.sync_from', $1, true)")
        .bind(d.device_id.to_string())
        .execute(&mut *tx)
        .await?;
    let mut returned: HashSet<Uuid> = HashSet::new();
    let mut shapes: HashMap<String, Shape> = HashMap::new();
    let mut failed: Vec<PushFailed> = Vec::new();
    let mut skus: HashSet<Uuid> = HashSet::new();
    let mut delivered: HashSet<Uuid> = HashSet::new();
    let mut arrived: HashMap<Uuid, i64> = HashMap::new();
    let mut refused: HashSet<Uuid> = HashSet::new();
    let mut not_made: HashSet<Uuid> = HashSet::new();
    let mut changed: HashSet<Uuid> = HashSet::new();
    let mut applied = 0;
    for (id, rows) in operations(&input.rows) {
        let mut part = tx.begin().await?;
        if let Some(late) = documents::late(&mut part, &from, &rows, &refused, &not_made).await? {
            sent_by(&mut part, None).await?;
            refuse(&mut part, &mut shapes, &from, &rows).await?;
            if refused.insert(late.document) {
                documents::tell(&mut part, &from, &late).await?;
            }
            part.commit().await?;
            applied += rows.len();
            continue;
        }
        // Строки применяются как есть — этому компьютеру они в выдаче не нужны.
        sent_by(&mut part, Some(d.device_id)).await?;
        let mut done = apply(&mut part, &mut shapes, &from, &rows, false).await;
        if done.as_ref().is_err_and(lost_parent) {
            part.rollback().await?;
            part = tx.begin().await?;
            sent_by(&mut part, None).await?;
            done = apply(&mut part, &mut shapes, &from, &rows, true).await;
        }
        match done {
            Ok(()) => {
                part.commit().await?;
                applied += rows.len();
                changed.extend(documents::changed(&rows));
                skus.extend(moved_skus(&rows));
                delivered.extend(rows.iter().filter_map(|r| delivered_batch(&r.tbl, &r.pk)));
                returned.extend(returned_lines(&rows));
                for (shift, n) in arrived_in_shifts(&rows) {
                    *arrived.entry(shift).or_default() += n;
                }
            }
            Err(e) if !old_pc && tables::is_data_error(&e) => {
                part.rollback().await?;
                not_made.extend(documents::new_documents(&rows));
                let error = tables::error_text(&e);
                tracing::warn!(device = %d.device_id, tx = id, %error, "sync: операция не принята");
                failed.push(PushFailed { tx: id, error });
            }
            Err(e) => return Err(e),
        }
    }
    sent_by(&mut tx, None).await?;
    documents::settle(&mut tx, &from, &changed.into_iter().collect::<Vec<_>>()).await?;
    let delivered: Vec<Uuid> = delivered.into_iter().collect();
    module_stock::services::recount::recount_with(&mut tx, skus.into_iter().collect(), &delivered).await?;
    let returned: Vec<Uuid> = returned.into_iter().collect();
    for (line, back) in module_pos::recount_returned(&mut tx, &returned).await? {
        let about = serde_json::json!({ "line_id": line, "returned": back });
        module_core::outbox::publish(&mut tx, d.tenant_id, "pos.return.twice", about).await?;
    }
    let arrived: Vec<(Uuid, i64)> = arrived.into_iter().collect();
    handover::settle(&mut tx, d.tenant_id, d.device_id, &arrived).await?;
    let n = i32::try_from(applied).unwrap_or(i32::MAX);
    let status = match (failed.is_empty(), applied) {
        (true, _) => "ok",
        (false, 0) => "error",
        (false, _) => "partial",
    };
    let errors = if failed.is_empty() {
        None
    } else {
        Some(serde_json::to_value(&failed).map_err(|e| AppError::Internal(e.to_string()))?)
    };
    sqlx::query(
        "INSERT INTO sync_batches (id, tenant_id, device_id, ops_count, status, errors) VALUES ($1, $2, $3, $4, $5, $6)",
    )
    .bind(input.batch_id)
    .bind(d.tenant_id)
    .bind(d.device_id)
    .bind(n)
    .bind(status)
    .bind(errors)
    .execute(&mut *tx)
    .await?;
    tx.commit().await?;
    Ok(PushResult {
        applied: n,
        duplicate: false,
        failed,
    })
}

/// Начальная копия для базы ПК: все строки магазина из копируемых таблиц (строки других магазинов скрывает RLS).
pub async fn snapshot(db: &Db, ctx: &Ctx) -> AppResult<Snapshot> {
    let d = ctx.device()?;
    // Место берётся до чтения: изменённое во время чтения придёт ещё раз, а не потеряется.
    let cursor = feed::number(db, d.tenant_id).await?;
    let mut tx = db.tenant_snapshot(d.tenant_id).await?;
    let epoch = data::epoch(&mut tx, d.tenant_id).await?;
    let mut out = Vec::new();
    for t in tables::PUSHED
        .iter()
        .chain(tables::COUNTED)
        .chain(tables::SNAPSHOT_ONLY)
    {
        let mut rows: Vec<Value> = sqlx::query(&data::select_rows(t))
            .bind(d.tenant_id)
            .fetch_all(&mut *tx)
            .await?
            .iter()
            .map(|r| r.get::<Value, _>("r"))
            .collect();
        for r in &mut rows {
            tables::hide_password(t, r);
        }
        out.push(SnapshotTable {
            name: (*t).to_owned(),
            rows,
        });
    }
    tx.commit().await?;
    Ok(Snapshot {
        tenant_id: d.tenant_id,
        device_id: d.device_id,
        tables: out,
        epoch,
        cursor: Some(cursor),
    })
}

/// Компьютер на связи (ADR-0062): запомнить его состояние, в ответ — остальные действующие компьютеры магазина.
pub async fn presence(db: &Db, ctx: &Ctx, input: &PresenceInput) -> AppResult<Vec<Presence>> {
    let d = ctx.device()?;
    let mut tx = db.tenant_tx(d.tenant_id).await?;
    data::check_epoch(&mut tx, d.tenant_id, input.epoch).await?;
    let name: String = sqlx::query_scalar("SELECT name FROM devices WHERE id = $1")
        .bind(d.device_id)
        .fetch_one(&mut *tx)
        .await?;
    links::save(
        &mut tx,
        &links::Link {
            device_id: d.device_id,
            tenant_id: d.tenant_id,
            store_id: d.store_id,
            name: &name,
            own: false,
            silent_secs: 0.0,
            shift_open: input.shift_open,
            full_number: input.full_number,
            pending: input.pending,
        },
    )
    .await?;
    let others = links::others(&mut tx, d.store_id, d.device_id).await?;
    tx.commit().await?;
    Ok(others
        .into_iter()
        .map(|o| Presence {
            device_id: o.device_id,
            name: o.name,
            silent_secs: o.silent_secs,
            shift_open: o.shift_open,
            full_number: o.full_number,
            pending: o.pending,
        })
        .collect())
}

/// «Продолжить здесь» у программ до ADR-0137 (вопрос 129): документ переходит к этому компьютеру. Прежний должен быть на связи и передать всё:
/// иначе его правки того же документа пришли бы позже. Отвязанный компьютер уже ничего не пришлёт.
pub async fn take(db: &Db, ctx: &Ctx, document: Uuid, user: Option<Uuid>) -> AppResult<()> {
    let d = ctx.device()?;
    let mut tx = db.tenant_tx(d.tenant_id).await?;
    let node: i32 = sqlx::query_scalar("SELECT node FROM documents WHERE id = $1 AND store_id = $2 FOR UPDATE")
        .bind(document)
        .bind(d.store_id)
        .fetch_optional(&mut *tx)
        .await?
        .ok_or(AppError::NotFound)?;
    let silent: Option<String> = sqlx::query_scalar(
        "SELECT v.name FROM devices v LEFT JOIN device_links l ON l.device_id = v.id
         WHERE v.store_id = $1 AND v.number = $2 AND v.id <> $3 AND v.revoked_at IS NULL
           AND v.platform NOT IN ('android', 'ios')
           AND (l.device_id IS NULL OR l.pending > 0 OR l.seen_at < now() - make_interval(secs => $4))",
    )
    .bind(d.store_id)
    .bind(node)
    .bind(d.device_id)
    .bind(links::SILENT_SECS)
    .fetch_optional(&mut *tx)
    .await?;
    if let Some(name) = silent {
        return Err(AppError::Conflict(i18n::t!("take-owner-silent", name = name)));
    }
    let name = "SELECT name FROM devices WHERE store_id = $1 AND number = $2";
    let from: Option<String> = sqlx::query_scalar(name)
        .bind(d.store_id)
        .bind(node)
        .fetch_optional(&mut *tx)
        .await?;
    sqlx::query("UPDATE documents SET node = (SELECT number FROM devices WHERE id = $2) WHERE id = $1")
        .bind(document)
        .bind(d.device_id)
        .execute(&mut *tx)
        .await?;
    // Кто забрал: телефон работает под сотрудником, компьютер называет его сам; прежние версии не называют.
    let by: Option<Uuid> = sqlx::query_scalar("SELECT id FROM users WHERE id = $1")
        .bind(user)
        .fetch_optional(&mut *tx)
        .await?;
    let to: Option<String> = sqlx::query_scalar("SELECT name FROM devices WHERE id = $1")
        .bind(d.device_id)
        .fetch_optional(&mut *tx)
        .await?;
    let change = audit::Change::new("device", from, to);
    audit::record(
        &mut tx,
        audit::Entry {
            tenant_id: d.tenant_id,
            user_id: by,
            device_id: Some(d.device_id),
            entity: "documents",
            entity_id: document,
            action: audit::Action::Update,
            confirmed_by: Confirmed::None,
            diff: Some(serde_json::json!({ "event": "taken", "changes": change.as_slice() })),
            comment: Some(i18n::tr("audit-document-taken")),
        },
    )
    .await?;
    tx.commit().await?;
    Ok(())
}

/// «Продолжить смену» на этом компьютере (ADR-0082).
pub async fn take_shift(db: &Db, ctx: &Ctx, input: &HandOver) -> AppResult<()> {
    let d = ctx.device()?;
    let mut tx = db.tenant_tx(d.tenant_id).await?;
    // Пакет прежнего компьютера применяется целиком до перевода смены или целиком после него.
    data::lock(&mut tx, d.tenant_id).await?;
    handover::hand_over(
        &mut tx,
        &handover::Takes {
            tenant: d.tenant_id,
            store: d.store_id,
            shift: input.shift_id,
            from: input.from_device,
            to: d.device_id,
            user: input.user_id,
            confirmed: match input.confirmed_by.as_str() {
                "badge" => Confirmed::Badge,
                "pin" => Confirmed::Pin,
                _ => Confirmed::None,
            },
            cash_counted: input.cash_counted,
        },
    )
    .await?;
    tx.commit().await?;
    Ok(())
}

/// Обмен — только для компьютеров: у телефона своей базы нет (ADR-0094).
pub(crate) async fn only_computer(db: &Db, ctx: &Ctx) -> AppResult<()> {
    let d = ctx.device()?;
    let mut tx = db.tenant_tx(d.tenant_id).await?;
    let phone = devices::is_phone(&mut tx, d.device_id).await?;
    tx.commit().await?;
    if phone { Err(AppError::NotFound) } else { Ok(()) }
}

/// Телефон работает прямо на сервере учёта (ADR-0094); компьютер забирает через свой сервер — `local`.
async fn only_phone(db: &Db, ctx: &Ctx) -> AppResult<()> {
    let d = ctx.device()?;
    let mut tx = db.tenant_tx(d.tenant_id).await?;
    let phone = devices::is_phone(&mut tx, d.device_id).await?;
    tx.commit().await?;
    if phone { Ok(()) } else { Err(AppError::NotFound) }
}

/// «Продолжить смену» на телефоне: PIN-код проверяет сам сервер учёта.
pub async fn take_shift_on_phone(db: &Db, ctx: &Ctx, input: &TakeShiftInput) -> AppResult<()> {
    only_phone(db, ctx).await?;
    let user_id = ctx.user()?;
    let given = input.confirmation.as_ref();
    let who = module_auth::confirm_by_any(db, ctx, Permission::PosShiftOpenClose, given, Utc::now()).await?;
    let ask = HandOver {
        shift_id: input.shift_id,
        from_device: input.device_id,
        user_id,
        confirmed_by: who.by.as_str().to_owned(),
        cash_counted: input.cash_counted,
    };
    take_shift(db, ctx, &ask).await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn slow_upload_is_not_a_wrong_clock() {
        assert_eq!(clock_gap(TimeDelta::seconds(40)), TimeDelta::zero());
        assert_eq!(clock_gap(TimeDelta::hours(-6)), TimeDelta::hours(-6));
    }
}
