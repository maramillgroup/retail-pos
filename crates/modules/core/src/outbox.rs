//! Шина событий через outbox (ТЗ §3.6, §12.2; замечание 226 к b1.8): событие пишется в той же транзакции, что и
//! изменение учёта, — откатилась транзакция, нет и события. Исполнитель на сервере разбирает очередь и отдаёт
//! события подписчикам модулей; неудача — повтор, не больше 10 попыток.

use std::sync::Arc;
use std::time::Duration;

use platform::{AppResult, Db};
use serde_json::Value;
use sqlx::PgConnection;
use uuid::Uuid;

/// Записать событие в outbox в текущей транзакции. Имя — `модуль.сущность.событие` (ТЗ §3.6).
pub async fn publish(conn: &mut PgConnection, tenant_id: Uuid, event: &str, payload: Value) -> AppResult<Uuid> {
    let id = Uuid::now_v7();
    sqlx::query!(
        "INSERT INTO outbox (id, tenant_id, event, payload) VALUES ($1, $2, $3, $4)",
        id,
        tenant_id,
        event,
        payload
    )
    .execute(conn)
    .await?;
    Ok(id)
}

/// Подписчик: получает событие в транзакции магазина; ошибка — событие останется в очереди.
pub type Handler = Arc<
    dyn for<'c> Fn(
            &'c mut PgConnection,
            &'c str,
            &'c Value,
        ) -> std::pin::Pin<Box<dyn std::future::Future<Output = AppResult<()>> + Send + 'c>>
        + Send
        + Sync,
>;

/// Разобрать до `limit` ожидающих событий; возвращает, сколько обработано.
pub async fn run_once(db: &Db, handlers: &[Handler], limit: i32) -> AppResult<usize> {
    let mut tx = db.system_tx().await?;
    let pending = sqlx::query!(
        r#"SELECT id AS "id!", tenant_id AS "tenant_id!" FROM core_outbox_pending($1)"#,
        limit
    )
    .fetch_all(&mut *tx)
    .await?;
    tx.commit().await?;
    let mut done = 0;
    for p in pending {
        let mut tx = db.tenant_tx(p.tenant_id).await?;
        let row = sqlx::query!(
            "SELECT event, payload FROM outbox WHERE id = $1 AND processed_at IS NULL FOR UPDATE SKIP LOCKED",
            p.id
        )
        .fetch_optional(&mut *tx)
        .await?;
        let Some(row) = row else { continue };
        let mut failed = None;
        for h in handlers {
            if let Err(e) = h(&mut tx, &row.event, &row.payload).await {
                failed = Some(e);
                break;
            }
        }
        match failed {
            None => {
                sqlx::query!(
                    "UPDATE outbox SET processed_at = now(), attempts = attempts + 1 WHERE id = $1",
                    p.id
                )
                .execute(&mut *tx)
                .await?;
                tx.commit().await?;
                done += 1;
            }
            Some(e) => {
                tx.rollback().await?;
                tracing::warn!(event = %row.event, error = %e, "outbox: подписчик не обработал событие");
                let mut tx = db.tenant_tx(p.tenant_id).await?;
                sqlx::query!("UPDATE outbox SET attempts = attempts + 1 WHERE id = $1", p.id)
                    .execute(&mut *tx)
                    .await?;
                tx.commit().await?;
            }
        }
    }
    Ok(done)
}

/// Исполнитель на tokio: раз в 2 секунды разбирает очередь (ТЗ §3.4 «outbox в PostgreSQL + исполнитель на tokio»).
pub fn spawn_worker(db: Db, handlers: Vec<Handler>) {
    tokio::spawn(async move {
        loop {
            if let Err(e) = run_once(&db, &handlers, 200).await {
                tracing::warn!(error = %e, "outbox: очередь не разобрана");
            }
            tokio::time::sleep(Duration::from_secs(2)).await;
        }
    });
}
