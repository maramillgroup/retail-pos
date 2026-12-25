//! Себестоимость чеков, проданных без остатка, после приёмки (ТЗ §7.3, ADR-0091): фоновая задача сервера учёта. На ПК не
//! запускается: два компьютера отнесли бы одну продажу к разным партиям; готовый результат приходит обменом.

use std::time::Duration;

use platform::{AppResult, Db};
use uuid::Uuid;

use crate::repo as r;

/// Пересчитать всё, что ждёт; ответ — сколько строк чеков получили новую себестоимость.
pub async fn settle(db: &Db) -> AppResult<usize> {
    let mut tx = db.system_tx().await?;
    let open: Vec<(Uuid, Uuid, Uuid)> =
        sqlx::query_as("SELECT tenant_id, store_id, sku_id FROM pos_open_sales() ORDER BY 1, 2, 3")
            .fetch_all(&mut *tx)
            .await?;
    tx.commit().await?;
    let mut n = 0;
    for (tenant, store, sku) in open {
        match settle_one(db, tenant, store, sku).await {
            Ok(k) => n += k,
            // Остальные варианты и магазины не ждут: этот повторится в следующий раз.
            Err(e) => tracing::warn!(error = %e, %sku, "pos: продажа без остатка не отнесена к партии"),
        }
    }
    Ok(n)
}

async fn settle_one(db: &Db, tenant: Uuid, store: Uuid, sku: Uuid) -> AppResult<usize> {
    let mut tx = db.tenant_tx(tenant).await?;
    let lines = module_stock::services::oversold::settle(&mut tx, store, sku).await?;
    for l in &lines {
        r::set_line_cost(&mut tx, l.line_id, l.cost).await?;
        r::set_cost_total_of_line(&mut tx, l.line_id).await?;
    }
    tx.commit().await?;
    Ok(lines.len())
}

/// Раз в 20 секунд: приёмку провели — «Аналитика» и «Прибыль» верны почти сразу.
pub fn spawn(db: Db) {
    tokio::spawn(async move {
        loop {
            if let Err(e) = settle(&db).await {
                tracing::warn!(error = %e, "pos: продажи без остатка не пересчитаны");
            }
            tokio::time::sleep(Duration::from_secs(20)).await;
        }
    });
}
