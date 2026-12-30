//! Настройки магазина (ТЗ 6.2 `settings`): ключ → JSON. Другие модули читают и пишут свои ключи только через
//! эти функции; таблица принадлежит `core` (ТЗ 3.7).

use platform::AppResult;
use sqlx::PgConnection;
use uuid::Uuid;

/// «Числа и округление» магазина (ADR-0033); не задано — по умолчанию: тиыны, 2 знака процента, шаг 1 ₸.
pub async fn numbers(conn: &mut PgConnection) -> AppResult<contracts::api::NumberSettings> {
    // Записано до 0 / 1 / 2 знаков (только «тиыны да / нет») — знаков 2 или 0.
    Ok(get(conn, NUMBERS)
        .await?
        .map(|mut v| {
            if v.get("price_decimals").is_none() {
                let two = v.get("tiyn").and_then(serde_json::Value::as_bool).unwrap_or(true);
                v["price_decimals"] = serde_json::json!(if two { 2 } else { 0 });
            }
            v
        })
        .and_then(|v| serde_json::from_value(v).ok())
        .unwrap_or_default())
}

/// Записать «Числа и округление»: проценты — 0–2 знака, шаг — 1, 10 или 100 ₸.
pub async fn save_numbers(
    conn: &mut PgConnection,
    tenant_id: Uuid,
    n: &contracts::api::NumberSettings,
    by: Uuid,
) -> AppResult<()> {
    if n.percent_decimals > 2 {
        return Err(platform::AppError::Validation(i18n::tr("percent-decimals").into()));
    }
    if n.price_decimals > 2 {
        return Err(platform::AppError::Validation(i18n::tr("price-decimals").into()));
    }
    // «Без тиынов» — всегда 0 знаков (прежний вид настройки присылает только `tiyn`).
    let decimals = if n.tiyn { n.price_decimals } else { 0 };
    let n = &contracts::api::NumberSettings {
        tiyn: decimals > 0,
        price_decimals: decimals,
        ..*n
    };
    if ![100, 1000, 10000].contains(&n.revalue_step) {
        return Err(platform::AppError::Validation(i18n::tr("price-rounding").into()));
    }
    let v = serde_json::to_value(n).map_err(|e| platform::AppError::Internal(e.to_string()))?;
    put(conn, tenant_id, NUMBERS, &v, by).await
}

/// «Настройки › Печать › Чек» магазина (замечание 376); не задано — «Спасибо за покупку!», обычный размер.
pub async fn receipt(conn: &mut PgConnection) -> AppResult<contracts::api::ReceiptSettings> {
    Ok(get(conn, RECEIPT)
        .await?
        .and_then(|v| serde_json::from_value(v).ok())
        .unwrap_or_default())
}

/// Записать настройки чека: текст внизу — до 200 знаков, размер — `s`, `m` или `l`.
pub async fn save_receipt(
    conn: &mut PgConnection,
    tenant_id: Uuid,
    r: &contracts::api::ReceiptSettings,
    by: Uuid,
) -> AppResult<contracts::api::ReceiptSettings> {
    let footer = r.footer.trim().to_owned();
    if footer.chars().count() > 200 {
        return Err(platform::AppError::Validation(i18n::tr("receipt-footer-length").into()));
    }
    if !["s", "m", "l"].contains(&r.text_size.as_str()) {
        return Err(platform::AppError::Validation(i18n::tr("receipt-text-size").into()));
    }
    let r = contracts::api::ReceiptSettings { footer, ..r.clone() };
    let v = serde_json::to_value(&r).map_err(|e| platform::AppError::Internal(e.to_string()))?;
    put(conn, tenant_id, RECEIPT, &v, by).await?;
    Ok(r)
}

/// «Настройки › Компания › Продажи» (ADR-0080); не задано — продажи личные.
pub async fn sales(conn: &mut PgConnection) -> AppResult<contracts::api::SalesSettings> {
    Ok(get(conn, SALES)
        .await?
        .and_then(|v| serde_json::from_value(v).ok())
        .unwrap_or_default())
}

/// Записать настройки продаж. Действуют на новые чеки: пробитые остаются личными или общими, как были.
pub async fn save_sales(
    conn: &mut PgConnection,
    tenant_id: Uuid,
    s: &contracts::api::SalesSettings,
    by: Uuid,
) -> AppResult<()> {
    if s.share_by.as_deref().is_some_and(|k| !["day", "month"].contains(&k)) {
        return Err(platform::AppError::Validation(i18n::tr("share-by-unknown").into()));
    }
    let v = serde_json::to_value(s).map_err(|e| platform::AppError::Internal(e.to_string()))?;
    put(conn, tenant_id, SALES, &v, by).await
}

/// «Настройки › Общие › Инвентаризация» (ADR-0147); не задано — при полной инвентаризации касса продаёт.
pub async fn inventory(conn: &mut PgConnection) -> AppResult<contracts::api::InventorySettings> {
    Ok(get(conn, INVENTORY)
        .await?
        .and_then(|v| serde_json::from_value(v).ok())
        .unwrap_or_default())
}

pub async fn save_inventory(
    conn: &mut PgConnection,
    tenant_id: Uuid,
    s: &contracts::api::InventorySettings,
    by: Uuid,
) -> AppResult<()> {
    let v = serde_json::to_value(s).map_err(|e| platform::AppError::Internal(e.to_string()))?;
    put(conn, tenant_id, INVENTORY, &v, by).await
}

/// «Этикетки и метки», «Документы на А4» магазина (ADR-0049); не задано — значения по умолчанию.
pub async fn print(conn: &mut PgConnection) -> AppResult<contracts::api::PrintSettings> {
    Ok(get(conn, PRINT)
        .await?
        .and_then(|v| serde_json::from_value(v).ok())
        .unwrap_or_default())
}

/// Записать настройки печати: каждое значение — из своего перечня.
pub async fn save_print(
    conn: &mut PgConnection,
    tenant_id: Uuid,
    p: &contracts::api::PrintSettings,
    by: Uuid,
) -> AppResult<()> {
    let known = LABEL_KINDS.contains(&p.label_kind.as_str())
        && ["ask", "print", "skip"].contains(&p.after_receipt.as_str())
        && ["sale", "normal"].contains(&p.label_price.as_str())
        && ["58x40", "100x70"].contains(&p.place_kind.as_str())
        && ["normal", "narrow", "binding"].contains(&p.margins.as_str())
        && p.a4_forms.iter().all(|(doc, form)| {
            A4_FORMS
                .iter()
                .any(|(d, forms)| d == doc && forms.contains(&form.as_str()))
        });
    if !known {
        return Err(platform::AppError::Validation(
            i18n::tr("print-settings-unknown").into(),
        ));
    }
    let v = serde_json::to_value(p).map_err(|e| platform::AppError::Internal(e.to_string()))?;
    put(conn, tenant_id, PRINT, &v, by).await
}

/// Виды этикеток (ADR-0025).
pub const LABEL_KINDS: [&str; 8] = [
    "classic", "bigPrice", "box", "promo", "showcase", "shop", "compact", "mini",
];
/// Документы, у которых форм несколько (ТЗ 10.2), и коды их форм.
const A4_FORMS: [(&str, &[&str]); 3] = [
    ("receipt", &["form", "order"]),
    ("inventory", &["report", "sheet", "act", "inv18"]),
    ("shift", &["z", "cash"]),
];
const PRINT: &str = "print";
const RECEIPT: &str = "receipt";
const SALES: &str = "sales";
const INVENTORY: &str = "inventory";
const NUMBERS: &str = "numbers";

/// Значение ключа или `None`.
pub async fn get(conn: &mut PgConnection, key: &str) -> AppResult<Option<serde_json::Value>> {
    Ok(sqlx::query_scalar!("SELECT value FROM settings WHERE key = $1", key)
        .fetch_optional(conn)
        .await?)
}

/// Держит ключ до конца транзакции: вторая правка ждёт первую и ложится поверх неё (замечание 563).
pub async fn lock(conn: &mut PgConnection, tenant_id: Uuid, key: &str) -> AppResult<()> {
    sqlx::query("SELECT pg_advisory_xact_lock(hashtextextended($1::text || ':' || $2, 0))")
        .bind(tenant_id)
        .bind(key)
        .execute(conn)
        .await?;
    Ok(())
}

/// Значение с правкой: поля правки заменяют свои, остальные — как в `now`; вложенные объекты соединяются так же.
pub fn patched<T: serde::Serialize + serde::de::DeserializeOwned>(now: &T, patch: serde_json::Value) -> AppResult<T> {
    fn merge(to: &mut serde_json::Value, from: serde_json::Value) {
        match (to, from) {
            (serde_json::Value::Object(to), serde_json::Value::Object(from)) => {
                for (k, v) in from {
                    merge(to.entry(k).or_insert(serde_json::Value::Null), v);
                }
            }
            (to, from) => *to = from,
        }
    }
    let mut v = serde_json::to_value(now).map_err(|e| platform::AppError::Internal(e.to_string()))?;
    merge(&mut v, patch);
    serde_json::from_value(v).map_err(|e| platform::AppError::Validation(e.to_string()))
}

/// Записывает значение ключа (создаёт или заменяет) в магазине `tenant_id`.
pub async fn put(
    conn: &mut PgConnection,
    tenant_id: Uuid,
    key: &str,
    value: &serde_json::Value,
    by: Uuid,
) -> AppResult<()> {
    sqlx::query!(
        r#"INSERT INTO settings (tenant_id, key, value, created_by, updated_by)
           VALUES ($1, $2, $3, $4, $4)
           ON CONFLICT (tenant_id, key) DO UPDATE
           SET value = EXCLUDED.value, updated_at = now(), updated_by = EXCLUDED.updated_by, version = settings.version + 1"#,
        tenant_id,
        key,
        value,
        by
    )
    .execute(conn)
    .await?;
    Ok(())
}

/// Смещение часового пояса магазина от UTC сейчас (в Казахстане без перехода на летнее время): даты и время в
/// текстах сервера — по магазину, а не по UTC (замечание 360). Вне транзакции магазина — UTC.
pub async fn tenant_offset(conn: &mut PgConnection) -> AppResult<chrono::FixedOffset> {
    let secs: Option<i32> = sqlx::query_scalar(
        "SELECT EXTRACT(EPOCH FROM (now() AT TIME ZONE timezone) - (now() AT TIME ZONE 'UTC'))::int
         FROM tenants WHERE id = app_tenant()",
    )
    .fetch_optional(conn)
    .await?;
    let utc = chrono::FixedOffset::east_opt(0).ok_or_else(|| platform::AppError::Internal("смещение UTC".into()))?;
    Ok(secs.and_then(chrono::FixedOffset::east_opt).unwrap_or(utc))
}

/// «20.12 в 22:13» — по часовому поясу магазина.
pub fn local_text(at: chrono::DateTime<chrono::Utc>, offset: chrono::FixedOffset) -> String {
    at.with_timezone(&offset)
        .format(i18n::tr("date-time-format"))
        .to_string()
}
