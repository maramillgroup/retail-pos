//! Сервер учёта: документы меняют с нескольких устройств (ADR-0137). Проводят, отменяют и удаляют один раз; правки,
//! сделанные без связи в документе, который за это время провели, отменили или удалили, не применяются.

use std::collections::HashSet;

use contracts::sync::{ClaimInput, Claimed, SyncRow};
use module_core::links;
use platform::{AppResult, Ctx, Db};
use serde_json::{Value, json};
use sqlx::PgConnection;
use uuid::Uuid;

use crate::central::Sender;

fn text<'a>(row: &'a Value, k: &str) -> Option<&'a str> {
    row.get(k)?.as_str()
}

fn uuid(row: &Value, k: &str) -> Option<Uuid> {
    text(row, k)?.parse().ok()
}

/// Правка документа, которая пришла поздно.
pub(crate) struct Late {
    pub document: Uuid,
    about: Value,
}

/// Что с документом на сервере и что об этом знает компьютер.
struct Known {
    status: Option<String>,
    same_time: bool,
    /// Последним документ менял — или удалил — не этот компьютер.
    foreign: bool,
    /// Статус последним менял не этот компьютер.
    foreign_status: bool,
    /// Есть изменение с другого устройства, которого этот компьютер ещё не получил.
    unseen: bool,
}

async fn known(conn: &mut PgConnection, from: &Sender, id: Uuid, updated_at: Option<&str>) -> AppResult<Known> {
    let doc: Option<(String, bool)> =
        sqlx::query_as("SELECT status, updated_at IS NOT DISTINCT FROM $2::timestamptz FROM documents WHERE id = $1")
            .bind(id)
            .bind(updated_at)
            .fetch_optional(&mut *conn)
            .await?;
    let feed: Option<(bool, bool, bool)> = sqlx::query_as(
        "SELECT device_id IS DISTINCT FROM $3,
                cols ? 'status' AND cols -> 'status' ->> 'dev' IS DISTINCT FROM $3::text,
                device_id IS DISTINCT FROM $3 AND (seq IS NULL OR seq > $4)
         FROM sync_feed WHERE tenant_id = $1 AND tbl = 'documents' AND pk = jsonb_build_object('id', $2)",
    )
    .bind(from.tenant)
    .bind(id)
    .bind(from.device)
    .bind(from.pulled)
    .fetch_optional(conn)
    .await?;
    let (status, same_time) = doc.map_or((None, false), |(s, t)| (Some(s), t));
    Ok(Known {
        status,
        same_time,
        foreign: feed.is_some_and(|f| f.0),
        foreign_status: feed.is_some_and(|f| f.1),
        unseen: feed.is_some_and(|f| f.2),
    })
}

/// Правка опоздала: документ за это время провели, отменили или удалили на другом устройстве. Ответ сервера мог
/// потеряться, и компьютер повторяет уже принятое: статус, который он поставил сам, правку опоздавшей не делает.
fn is_late(k: &Known, r: &SyncRow) -> bool {
    let Some(row) = &r.row else {
        // Удаляют черновик; его уже провели или дополнили на другом устройстве.
        return k.status.as_deref().is_some_and(|s| s != "draft") || k.status.is_some() && k.unseen;
    };
    let Some(now) = k.status.as_deref() else {
        return r.cols.is_some() && k.foreign;
    };
    let given = text(row, "status").unwrap_or_default();
    let moves = r.cols.as_ref().is_none_or(|c| c.iter().any(|c| c == "status"));
    if !moves {
        return now != given && k.foreign_status;
    }
    // Провели на двух устройствах: действует первое. Отменяют проведение, которое здесь же и не вошло.
    k.foreign_status && (now == given && !k.same_time || now == "posted" && k.unseen)
}

/// Документ места, которое считают: счёт или сканирование.
async fn counted(conn: &mut PgConnection, r: &SyncRow) -> AppResult<Option<(Uuid, String)>> {
    let row = r.row.as_ref().unwrap_or(&r.pk);
    let by = match r.tbl.as_str() {
        "inventory_counts" => match uuid(row, "document_id") {
            Some(d) => ("d.id = $1", d),
            None => match uuid(row, "id") {
                Some(c) => ("d.id = (SELECT document_id FROM inventory_counts WHERE id = $1)", c),
                None => return Ok(None),
            },
        },
        _ => match (uuid(row, "count_id"), uuid(row, "id")) {
            (Some(c), _) => ("d.id = (SELECT document_id FROM inventory_counts WHERE id = $1)", c),
            (None, Some(s)) => (
                "d.id = (SELECT c.document_id FROM inventory_scans s JOIN inventory_counts c ON c.id = s.count_id
                         WHERE s.id = $1)",
                s,
            ),
            _ => return Ok(None),
        },
    };
    Ok(
        sqlx::query_as(&format!("SELECT d.id, d.status FROM documents d WHERE {}", by.0))
            .bind(by.1)
            .fetch_optional(conn)
            .await?,
    )
}

/// Опоздала ли операция. `refused` — документы, правки которых в этом пакете уже не вошли; `failed` — новые документы,
/// которые в этом пакете не легли: следующая правка такого документа приносит его целиком.
pub(crate) async fn late(
    conn: &mut PgConnection,
    from: &Sender,
    rows: &[&SyncRow],
    refused: &HashSet<Uuid>,
    failed: &HashSet<Uuid>,
) -> AppResult<Option<Late>> {
    let mut whole = false;
    for r in rows.iter().filter(|r| r.tbl == "documents") {
        whole = true;
        let row = r.row.as_ref();
        let Some(id) = uuid(&r.pk, "id").or_else(|| uuid(row?, "id")) else {
            continue;
        };
        let k = known(conn, from, id, row.and_then(|r| text(r, "updated_at"))).await?;
        if refused.contains(&id) || !failed.contains(&id) && is_late(&k, r) {
            return Ok(Some(Late {
                document: id,
                about: json!({
                    "doc_type": row.and_then(|r| text(r, "doc_type")),
                    "number": row.and_then(|r| r.get("number")),
                    "status": k.status,
                }),
            }));
        }
    }
    if whole {
        return Ok(None);
    }
    for r in rows
        .iter()
        .filter(|r| matches!(r.tbl.as_str(), "inventory_counts" | "inventory_scans"))
    {
        if let Some((id, status)) = counted(conn, r).await?
            && (refused.contains(&id) || status != "counting" && known(conn, from, id, None).await?.foreign_status)
        {
            return Ok(Some(Late {
                document: id,
                about: json!({ "status": status }),
            }));
        }
    }
    Ok(None)
}

/// Новые документы среди строк.
pub(crate) fn new_documents(rows: &[&SyncRow]) -> impl Iterator<Item = Uuid> {
    rows.iter()
        .filter(|r| r.tbl == "documents" && r.cols.is_none())
        .filter_map(|r| uuid(r.row.as_ref()?, "id"))
}

/// Документы, которые меняли эти строки.
pub(crate) fn changed(rows: &[&SyncRow]) -> impl Iterator<Item = Uuid> {
    rows.iter()
        .filter(|r| r.tbl == "documents")
        .filter_map(|r| uuid(&r.pk, "id").or_else(|| uuid(r.row.as_ref()?, "id")))
}

/// Сообщить, что правка не вошла: на компьютере в документе снова то, что на сервере.
pub(crate) async fn tell(conn: &mut PgConnection, from: &Sender, late: &Late) -> AppResult<()> {
    let mut about = late.about.clone();
    about["document_id"] = json!(late.document);
    about["device_id"] = json!(from.device);
    module_core::outbox::publish(conn, from.tenant, "sync.document.late", about).await?;
    Ok(())
}

/// Одно место начали считать на двух устройствах, не зная друг о друге: считает тот, кто начал на сервере раньше, у
/// второго место освобождается, посчитанное остаётся отметкой (вопросы 119 и 124). Ответ — строка с этим изменением.
pub(crate) async fn same_place(conn: &mut PgConnection, r: &SyncRow, row: &Value) -> AppResult<Option<Value>> {
    if r.tbl != "inventory_counts" || r.cols.is_some() || !row["finished_at"].is_null() {
        return Ok(None);
    }
    let (Some(id), Some(place)) = (uuid(row, "id"), uuid(row, "location_id")) else {
        return Ok(None);
    };
    let other: Option<(Uuid, Uuid)> = sqlx::query_as(
        "SELECT id, counted_by FROM inventory_counts WHERE location_id = $1 AND finished_at IS NULL AND id <> $2",
    )
    .bind(place)
    .bind(id)
    .fetch_optional(&mut *conn)
    .await?;
    let Some((other, by)) = other else {
        return Ok(None);
    };
    // Итог места — последняя попытка: действующая должна остаться последней.
    sqlx::query(
        "UPDATE inventory_counts c SET attempt = 1 + greatest($3::smallint, (
             SELECT max(x.attempt) FROM inventory_counts x
             WHERE x.document_id = c.document_id AND x.location_id = c.location_id))
         WHERE c.id = $1 AND c.document_id = $2 AND c.attempt <= $3",
    )
    .bind(other)
    .bind(uuid(row, "document_id"))
    .bind(row["attempt"].as_i64().and_then(|n| i16::try_from(n).ok()).unwrap_or(1))
    .execute(conn)
    .await?;
    let mut row = row.clone();
    let now = json!(chrono::Utc::now().to_rfc3339());
    row["voided"] = json!(true);
    row["finished_at"] = now.clone();
    row["released_at"] = now;
    row["released_by"] = json!(by);
    Ok(Some(row))
}

/// Попытку с этим номером уже завершили на другом устройстве: эта — следующая.
pub(crate) async fn next_attempt(conn: &mut PgConnection, r: &SyncRow, row: &Value) -> AppResult<Option<Value>> {
    if r.tbl != "inventory_counts" || r.cols.is_some() {
        return Ok(None);
    }
    let next: Option<i32> = sqlx::query_scalar(
        "SELECT max(attempt) + 1 FROM inventory_counts WHERE document_id = $1 AND location_id = $2
         HAVING bool_or(attempt = $3 AND id <> $4)",
    )
    .bind(uuid(row, "document_id"))
    .bind(uuid(row, "location_id"))
    .bind(row["attempt"].as_i64().and_then(|n| i16::try_from(n).ok()).unwrap_or(1))
    .bind(uuid(row, "id"))
    .fetch_optional(conn)
    .await?;
    Ok(next.map(|n| {
        let mut row = row.clone();
        row["attempt"] = json!(n);
        row
    }))
}

/// Пакет принят: черновики сложены, документы — за этим компьютером, начатое им проведение закончено.
pub(crate) async fn settle(conn: &mut PgConnection, from: &Sender, documents: &[Uuid]) -> AppResult<()> {
    if documents.is_empty() {
        return Ok(());
    }
    module_stock::services::drafts::settle(conn, documents).await?;
    // Прежний компьютер, который ещё не всё передал, остаётся: о его правках спросят перед проведением.
    sqlx::query(
        "UPDATE documents d SET node = v.number FROM devices v
         WHERE d.id = ANY($1) AND v.id = $2 AND d.node <> v.number
           AND NOT EXISTS (SELECT FROM document_claims c WHERE c.document_id = d.id AND c.device_id <> $2
                             AND c.at > now() - make_interval(secs => $3))
           AND NOT EXISTS (SELECT FROM devices o JOIN device_links l ON l.device_id = o.id
                           WHERE o.store_id = d.store_id AND o.number = d.node AND o.revoked_at IS NULL AND l.pending > 0)",
    )
    .bind(documents)
    .bind(from.device)
    .bind(links::CLAIM_SECS)
    .execute(&mut *conn)
    .await?;
    sqlx::query("DELETE FROM document_claims WHERE document_id = ANY($1) AND device_id = $2")
        .bind(documents)
        .bind(from.device)
        .execute(conn)
        .await?;
    Ok(())
}

/// Компьютер сейчас проведёт, отменит или удалит документ.
pub async fn claim(db: &Db, ctx: &Ctx, input: &ClaimInput) -> AppResult<Claimed> {
    let d = ctx.device()?;
    let mut tx = db.tenant_tx(d.tenant_id).await?;
    let wait = links::claim(&mut tx, d.store_id, d.device_id, input.document_id, input.anyway).await?;
    tx.commit().await?;
    Ok(Claimed { wait })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn edit(cols: Option<&[&str]>, status: &str) -> SyncRow {
        SyncRow {
            seq: 1,
            tbl: "documents".into(),
            op: "upsert".into(),
            pk: json!({}),
            row: Some(json!({ "status": status })),
            tx: Some(1),
            cols: cols.map(|c| c.iter().map(|c| (*c).to_owned()).collect()),
            at: None,
        }
    }

    fn now(status: Option<&str>, foreign_status: bool, unseen: bool) -> Known {
        Known {
            status: status.map(Into::into),
            same_time: false,
            foreign: foreign_status || unseen,
            foreign_status,
            unseen,
        }
    }

    #[test]
    fn a_change_of_a_document_closed_elsewhere_is_late() {
        let comment = edit(Some(&["comment"]), "draft");
        assert!(!is_late(&now(Some("draft"), false, true), &comment));
        assert!(is_late(&now(Some("posted"), true, true), &comment));
        assert!(is_late(&now(None, true, true), &comment));
        // Повтор уже принятого: провёл или удалил этот же компьютер.
        assert!(!is_late(&now(Some("posted"), false, false), &comment));
        assert!(!is_late(&now(None, false, false), &comment));
        // Новый документ, которого на сервере не было.
        assert!(!is_late(&now(None, false, false), &edit(None, "draft")));
    }

    #[test]
    fn the_first_posting_stands() {
        let post = edit(Some(&["status"]), "posted");
        assert!(!is_late(&now(Some("draft"), false, false), &post));
        assert!(is_late(&now(Some("posted"), true, true), &post));
        // Отмена своего проведения, которое не вошло, чужого не отменяет; увиденное — отменяет.
        let undo = edit(Some(&["status"]), "draft");
        assert!(is_late(&now(Some("posted"), true, true), &undo));
        assert!(!is_late(&now(Some("posted"), true, false), &undo));
        assert!(!is_late(&now(Some("posted"), false, false), &undo));
    }

    #[test]
    fn a_draft_changed_elsewhere_is_not_removed() {
        let mut gone = edit(None, "draft");
        gone.op = "delete".into();
        gone.row = None;
        assert!(!is_late(&now(Some("draft"), false, false), &gone));
        assert!(is_late(&now(Some("draft"), false, true), &gone));
        assert!(is_late(&now(Some("posted"), true, false), &gone));
    }
}
