//! Доступ к PostgreSQL. Изоляция магазинов — row-level security по `app.tenant_id` (ТЗ 4.3, 6.1).
//! Сервер работает под ролью `retail_app`; на неё действуют политики RLS.

use sqlx::postgres::{PgConnectOptions, PgPool, PgPoolOptions};
use sqlx::{Postgres, Transaction};
use uuid::Uuid;

use crate::error::AppResult;

tokio::task_local! {
    /// Устройство, от которого пришёл запрос: у телефона своей базы нет, и номера его чеков и документов даёт база
    /// сервера учёта (ADR-0094).
    static DEVICE: Uuid;
}

/// Выполнить запрос устройства: его транзакции знают, от кого они.
pub(crate) async fn on_behalf<F: Future>(device: Option<Uuid>, f: F) -> F::Output {
    match device {
        Some(d) => DEVICE.scope(d, f).await,
        None => f.await,
    }
}

#[derive(Clone)]
pub struct Db {
    pool: PgPool,
}

impl Db {
    pub async fn connect(url: &str) -> AppResult<Self> {
        Self::connect_with(url, 10).await
    }

    pub async fn connect_with(url: &str, max_connections: u32) -> AppResult<Self> {
        // Запросы программы короткие: компиляция запроса (JIT) дольше его самого, при устаревшей
        // статистике таблиц — на секунды (ADR-0051 п. 7).
        let options: PgConnectOptions = url.parse()?;
        let pool = PgPoolOptions::new()
            .max_connections(max_connections)
            .connect_with(options.options([("jit", "off")]))
            .await?;
        Ok(Db { pool })
    }

    pub fn from_pool(pool: PgPool) -> Self {
        Db { pool }
    }

    pub fn pool(&self) -> &PgPool {
        &self.pool
    }

    /// Транзакция в рамках одного магазина: все запросы видят и пишут только его строки.
    pub async fn tenant_tx(&self, tenant_id: Uuid) -> AppResult<Transaction<'static, Postgres>> {
        let mut tx = self.pool.begin().await?;
        let device = DEVICE.try_with(Uuid::to_string).unwrap_or_default();
        sqlx::query("SELECT set_config('app.tenant_id', $1, true), set_config('retail.device', $2, true)")
            .bind(tenant_id.to_string())
            .bind(device)
            .execute(&mut *tx)
            .await?;
        Ok(tx)
    }

    /// Перейти в другой магазин в той же транзакции: у одного владельца их несколько, и изменение либо действует во
    /// всех, либо ни в одном (ADR-0110).
    pub async fn switch_tenant(conn: &mut sqlx::PgConnection, tenant_id: Uuid) -> AppResult<()> {
        sqlx::query("SELECT set_config('app.tenant_id', $1, true)")
            .bind(tenant_id.to_string())
            .execute(conn)
            .await?;
        Ok(())
    }

    /// То же, но все запросы видят базу на один момент и ничего не меняют: копия данных магазина.
    pub async fn tenant_snapshot(&self, tenant_id: Uuid) -> AppResult<Transaction<'static, Postgres>> {
        let mut tx = self.pool.begin().await?;
        sqlx::query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY")
            .execute(&mut *tx)
            .await?;
        sqlx::query("SELECT set_config('app.tenant_id', $1, true)")
            .bind(tenant_id.to_string())
            .execute(&mut *tx)
            .await?;
        Ok(tx)
    }

    /// Транзакция без магазина: строки магазинов в ней не видны.
    /// Только для служебных функций входа (SECURITY DEFINER) и глобальных справочников.
    pub async fn system_tx(&self) -> AppResult<Transaction<'static, Postgres>> {
        Ok(self.pool.begin().await?)
    }
}
