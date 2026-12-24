//! Сервер учёта: приём пакетов с ПК и начальная копия данных магазина (ADR-0044 п. 1).

use std::collections::HashMap;

use contracts::sync::{Presence, PresenceInput, PushInput, PushResult, Snapshot, SnapshotTable};
use module_core::links;
use platform::{AppError, AppResult, Ctx, Db};
use serde_json::Value;
use sqlx::Row;

use crate::data;
use crate::tables::{self, Shape};

/// Не больше строк в одном пакете: пакет применяется одной транзакцией.
pub const MAX_ROWS: usize = 2000;

/// Строка принадлежит магазину устройства: у `tenants` — по `id`, у остальных — по `tenant_id`.
fn same_tenant(t: &str, row: &Value, tenant: &str) -> bool {
    let key = if t == "tenants" { "id" } else { "tenant_id" };
    row.get(key).and_then(Value::as_str) == Some(tenant)
}

/// Пакет с ПК: строки применяются по порядку в одной транзакции; пакет с уже принятым `batch_id` не применяется.
pub async fn push(db: &Db, ctx: &Ctx, input: &PushInput) -> AppResult<PushResult> {
    let d = ctx.device()?;
    if input.rows.len() > MAX_ROWS {
        return Err(AppError::Validation(i18n::t!("sync-rows-max", max = MAX_ROWS)));
    }
    let tenant = d.tenant_id.to_string();
    let mut tx = db.tenant_tx(d.tenant_id).await?;
    let seen: Option<i32> = sqlx::query_scalar("SELECT ops_count FROM sync_batches WHERE id = $1")
        .bind(input.batch_id)
        .fetch_optional(&mut *tx)
        .await?;
    if seen.is_some() {
        tx.commit().await?;
        return Ok(PushResult {
            applied: 0,
            duplicate: true,
        });
    }
    data::lock(&mut tx, d.tenant_id, false).await?;
    data::check_epoch(&mut tx, d.tenant_id, input.epoch).await?;
    let mut shapes: HashMap<String, Shape> = HashMap::new();
    for r in &input.rows {
        if !tables::PUSHED.contains(&r.tbl.as_str()) {
            return Err(AppError::Validation(i18n::t!("sync-table-rejected", table = r.tbl)));
        }
        if !shapes.contains_key(&r.tbl) {
            shapes.insert(r.tbl.clone(), tables::shape(&mut tx, &r.tbl).await?);
        }
        let s = shapes
            .get(&r.tbl)
            .ok_or_else(|| AppError::Internal("нет описания таблицы".into()))?;
        match (r.op.as_str(), &r.row) {
            ("upsert", Some(row)) => {
                if !same_tenant(&r.tbl, row, &tenant) {
                    return Err(AppError::Forbidden);
                }
                tables::upsert(&mut tx, &r.tbl, s, row).await?;
            }
            ("delete", _) => tables::delete(&mut tx, &r.tbl, s, &r.pk).await?,
            _ => return Err(AppError::Validation(i18n::tr("sync-bad-row").into())),
        }
    }
    let n = i32::try_from(input.rows.len()).unwrap_or(i32::MAX);
    sqlx::query("INSERT INTO sync_batches (id, tenant_id, device_id, ops_count, status) VALUES ($1, $2, $3, $4, 'ok')")
        .bind(input.batch_id)
        .bind(d.tenant_id)
        .bind(d.device_id)
        .bind(n)
        .execute(&mut *tx)
        .await?;
    tx.commit().await?;
    Ok(PushResult {
        applied: n,
        duplicate: false,
    })
}

/// Начальная копия для базы ПК: все строки магазина из копируемых таблиц (строки других магазинов скрывает RLS).
pub async fn snapshot(db: &Db, ctx: &Ctx) -> AppResult<Snapshot> {
    let d = ctx.device()?;
    let mut tx = db.tenant_snapshot(d.tenant_id).await?;
    let epoch = data::epoch(&mut tx, d.tenant_id).await?;
    let mut out = Vec::new();
    for t in tables::PUSHED.iter().chain(tables::SNAPSHOT_ONLY) {
        let rows: Vec<Value> = sqlx::query(&data::select_rows(t))
            .bind(d.tenant_id)
            .fetch_all(&mut *tx)
            .await?
            .iter()
            .map(|r| r.get::<Value, _>("r"))
            .collect();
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
            unsent: input.unsent,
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
        })
        .collect())
}
