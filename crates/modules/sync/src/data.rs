//! Данные магазина целиком (ADR-0068): заменить строки магазина строками копии. Нужно восстановлению на сервере учёта
//! и компьютеру, который после восстановления загружает данные заново.

use std::collections::{HashMap, HashSet};

use platform::{AppError, AppResult};
use serde_json::Value;
use sqlx::PgConnection;
use uuid::Uuid;

use crate::tables::{self, Shape, quote};

/// Строк в одной вставке.
const CHUNK: usize = 500;

/// Строки остаются на месте и обновляются по ключу: на них ссылается то, что в копию не входит (устройства, журнал
/// действий, привязка Telegram). Покупатели — тоже: зарегистрированные после копии не теряются, а удалённые по просьбе
/// не возвращаются — стёртую строку база не меняет (ADR-0066).
const KEPT: &[&str] = &[
    "tenants",
    "stores",
    "devices",
    "tenant_modules",
    "subscriptions",
    "invoices",
    "files",
    "barcode_used",
    "roles",
    "users",
    "customers",
];
/// Не стираются: журнал действий и согласия покупателей — в них только добавляются недостающие строки.
const ADDED: &[&str] = &["audit_log", "customer_consents"];
/// Счётчики номеров назад не идут — остаётся больший: номер чека, который уже отдали покупателю, второй раз не
/// выдаётся.
const COUNTERS: &[(&str, &str)] = &[
    ("doc_counters", "last_number"),
    ("pos_counters", "last"),
    ("order_counters", "last"),
];

fn counter(t: &str) -> Option<&'static str> {
    COUNTERS.iter().find(|(name, _)| *name == t).map(|(_, c)| *c)
}

/// Пакеты с компьютеров ждут, пока магазин восстанавливают, а восстановление — пока примут начатые пакеты.
pub async fn lock(conn: &mut PgConnection, tenant: Uuid) -> AppResult<()> {
    sqlx::query("SELECT pg_advisory_xact_lock(hashtextextended('sync:' || $1::text, 0))")
        .bind(tenant)
        .execute(conn)
        .await?;
    Ok(())
}

/// Номер данных магазина; `None` — из копии не восстанавливали.
pub async fn epoch(conn: &mut PgConnection, tenant: Uuid) -> AppResult<Option<Uuid>> {
    Ok(sqlx::query_scalar("SELECT epoch FROM sync_epochs WHERE tenant_id = $1")
        .bind(tenant)
        .fetch_optional(conn)
        .await?)
}

pub async fn new_epoch(conn: &mut PgConnection, tenant: Uuid) -> AppResult<()> {
    sqlx::query(
        "INSERT INTO sync_epochs (tenant_id, epoch) VALUES ($1, $2)
         ON CONFLICT (tenant_id) DO UPDATE SET epoch = EXCLUDED.epoch, restored_at = now()",
    )
    .bind(tenant)
    .bind(Uuid::now_v7())
    .execute(conn)
    .await?;
    Ok(())
}

/// Компьютер работает с данными, которые с тех пор заменили.
pub async fn check_epoch(conn: &mut PgConnection, tenant: Uuid, known: Option<Uuid>) -> AppResult<()> {
    if epoch(conn, tenant).await? == known {
        Ok(())
    } else {
        Err(AppError::DataRestored)
    }
}

/// Порядок таблиц для загрузки: сначала те, на которые ссылаются.
pub(crate) async fn load_order(conn: &mut PgConnection, names: &[String]) -> AppResult<Vec<String>> {
    let edges: Vec<(String, String)> = sqlx::query_as(
        "SELECT conrelid::regclass::text, confrelid::regclass::text
         FROM pg_constraint WHERE contype = 'f' AND conrelid <> confrelid",
    )
    .fetch_all(&mut *conn)
    .await?;
    let mut out: Vec<String> = Vec::new();
    while out.len() < names.len() {
        let before = out.len();
        for n in names {
            let ready = edges
                .iter()
                .filter(|(child, _)| child == n)
                .all(|(_, parent)| !names.contains(parent) || out.contains(parent));
            if ready && !out.contains(n) {
                out.push(n.clone());
            }
        }
        if out.len() == before {
            return Err(AppError::Internal("кольцо внешних ключей между таблицами".into()));
        }
    }
    Ok(out)
}

/// Колонки, которыми таблица ссылается сама на себя (исходный чек, исходная строка, родительский документ), и колонки,
/// на которые они ссылаются.
pub(crate) async fn self_refs(conn: &mut PgConnection, name: &str) -> AppResult<Vec<(String, String)>> {
    Ok(sqlx::query_as(
        "SELECT a.attname::text, p.attname::text FROM pg_constraint c
         JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = c.conkey[1]
         JOIN pg_attribute p ON p.attrelid = c.confrelid AND p.attnum = c.confkey[1]
         WHERE c.contype = 'f' AND c.conrelid = c.confrelid AND c.conrelid = $1::regclass",
    )
    .bind(name)
    .fetch_all(conn)
    .await?)
}

/// Замена данных магазина: [`Replace::begin`] убирает прежние строки, [`Replace::load`] принимает таблицы в порядке
/// `order`, [`Replace::finish`] убирает сотрудников и роли, которых в копии нет, и стёртые личные данные заказов. Всё — в транзакции вызывающего.
pub struct Replace {
    tenant: Uuid,
    /// Таблицы копии в порядке загрузки.
    pub order: Vec<String>,
    /// Заказы, из которых личные данные уже стёрты.
    erased_orders: Vec<Uuid>,
    ids: HashMap<&'static str, Vec<Uuid>>,
}

impl Replace {
    pub async fn begin(conn: &mut PgConnection, tenant: Uuid, names: &[String]) -> AppResult<Replace> {
        // Журналы обмена эту замену не записывают: компьютеры загружают данные целиком.
        sqlx::query("SELECT set_config('retail.sync_quiet', 'on', true)")
            .execute(&mut *conn)
            .await?;
        // Этикетки с этими штрихкодами уже наклеены: выданный код второй раз не выдаётся.
        module_catalog::keep_used_barcodes(conn, tenant).await?;
        let erased_orders = module_sales::orders::erased(conn, tenant).await?;
        // Убираются все таблицы магазина, а не только те, что есть в копии: в прежней версии их могло не быть.
        let all: Vec<String> = tables::PUSHED
            .iter()
            .chain(tables::COUNTED)
            .map(|t| (*t).to_owned())
            .collect();
        for t in load_order(conn, &all).await?.iter().rev() {
            if !KEPT.contains(&t.as_str()) && !ADDED.contains(&t.as_str()) && counter(t).is_none() {
                sqlx::query(&format!("DELETE FROM {} WHERE tenant_id = $1", quote(t)))
                    .bind(tenant)
                    .execute(&mut *conn)
                    .await?;
            }
        }
        // Необработанные события относятся к данным, которых больше нет.
        // Журнал выдачи другим компьютерам — тоже; его номера продолжаются.
        for t in ["outbox", "sync_feed"] {
            sqlx::query(&format!("DELETE FROM {t} WHERE tenant_id = $1"))
                .bind(tenant)
                .execute(&mut *conn)
                .await?;
        }
        // Имена и телефоны могли поменяться между строками: пока загрузка идёт, они не мешают друг другу.
        sqlx::query("UPDATE roles SET name = id::text WHERE tenant_id = $1")
            .bind(tenant)
            .execute(&mut *conn)
            .await?;
        sqlx::query("UPDATE users SET phone = NULL WHERE tenant_id = $1")
            .bind(tenant)
            .execute(&mut *conn)
            .await?;
        let names: Vec<String> = names.iter().filter(|n| tables::known(n)).cloned().collect();
        Ok(Replace {
            tenant,
            order: load_order(conn, &names).await?,
            erased_orders,
            ids: HashMap::new(),
        })
    }

    /// Загрузить строки одной таблицы; `next` отдаёт их частями, пусто — конец.
    pub async fn load(
        &mut self,
        conn: &mut PgConnection,
        name: &str,
        mut next: impl FnMut() -> AppResult<Vec<Value>>,
    ) -> AppResult<()> {
        let s = tables::shape(conn, name).await?;
        let refs = self_refs(conn, name).await?;
        let owner = if name == "tenants" { "id" } else { "tenant_id" };
        let tenant = self.tenant.to_string();
        let kept = KEPT.iter().find(|t| **t == name).copied();
        let mut loaded: HashSet<(usize, String)> = HashSet::new();
        // Строка раньше своей исходной (возврат раньше продажи) ждёт конца таблицы.
        let mut waiting: Vec<Value> = Vec::new();
        loop {
            let rows = next()?;
            if rows.is_empty() {
                break;
            }
            if rows
                .iter()
                .any(|r| r.get(owner).and_then(Value::as_str) != Some(tenant.as_str()))
            {
                return Err(AppError::Forbidden);
            }
            if let Some(t) = kept {
                for r in &rows {
                    if let Some(id) = r.get("id").and_then(Value::as_str).and_then(|x| x.parse().ok()) {
                        self.ids.entry(t).or_default().push(id);
                    }
                    tables::upsert(conn, name, &s, r).await?;
                }
                continue;
            }
            let mut ready = Vec::with_capacity(rows.len());
            for r in rows {
                let key = |c: &str| r.get(c).and_then(Value::as_str).map(str::to_owned);
                if refs
                    .iter()
                    .enumerate()
                    .any(|(i, (child, _))| key(child).is_some_and(|v| !loaded.contains(&(i, v))))
                {
                    waiting.push(r);
                } else {
                    ready.push(r);
                }
            }
            for (i, (_, parent)) in refs.iter().enumerate() {
                loaded.extend(
                    ready
                        .iter()
                        .filter_map(|r| Some((i, r.get(parent)?.as_str()?.to_owned()))),
                );
            }
            for part in ready.chunks(CHUNK) {
                insert(conn, name, &s, part).await?;
            }
        }
        // Одной вставкой: внешние ключи проверяются в её конце, порядок строк внутри не важен.
        insert(conn, name, &s, &waiting).await
    }

    pub async fn finish(self, conn: &mut PgConnection) -> AppResult<()> {
        for t in ["users", "roles"] {
            sqlx::query(&format!("DELETE FROM {t} WHERE tenant_id = $1 AND NOT id = ANY($2)"))
                .bind(self.tenant)
                .bind(self.ids.get(t).map(Vec::as_slice).unwrap_or_default())
                .execute(&mut *conn)
                .await?;
        }
        // Имя, телефон и адрес из копии не возвращаются в заказы, где их стёрли (ADR-0066, ADR-0072).
        module_sales::orders::erase_again(conn, self.tenant, &self.erased_orders).await
    }
}

async fn insert(conn: &mut PgConnection, name: &str, s: &Shape, rows: &[Value]) -> AppResult<()> {
    let Some(first) = rows.first() else { return Ok(()) };
    // Колонки, которой в копии прежней версии нет, вставка не называет — будет значение по умолчанию.
    let cols = s
        .columns
        .iter()
        .filter(|c| first.get(c.as_str()).is_some())
        .map(|c| quote(c))
        .collect::<Vec<_>>()
        .join(", ");
    let tq = quote(name);
    let overriding = if s.identity.is_empty() {
        ""
    } else {
        "OVERRIDING SYSTEM VALUE "
    };
    let conflict = if ADDED.contains(&name) {
        " ON CONFLICT DO NOTHING".to_owned()
    } else if let Some(c) = counter(name) {
        let pk = s.pk.iter().map(|c| quote(c)).collect::<Vec<_>>().join(", ");
        format!(" ON CONFLICT ({pk}) DO UPDATE SET {c} = greatest({tq}.{c}, EXCLUDED.{c})")
    } else {
        String::new()
    };
    sqlx::query(&format!(
        "INSERT INTO {tq} ({cols}) {overriding}SELECT {cols} FROM jsonb_populate_recordset(NULL::{tq}, $1){conflict}"
    ))
    .bind(sqlx::types::Json(rows))
    .execute(conn)
    .await?;
    Ok(())
}

/// Запрос всех строк таблицы магазина (`$1`), по строке JSON.
pub fn select_rows(t: &str) -> String {
    let key = if t == "tenants" { "id" } else { "tenant_id" };
    format!("SELECT to_jsonb(x) AS r FROM {} x WHERE x.{key} = $1", quote(t))
}
