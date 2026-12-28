//! Обновление программы на компьютере (ADR-0105): какую сборку предлагает сервер учёта. Адреса файлов — в самой записи,
//! в программе их нет; подлинность файла программа проверяет по подписи.

use platform::{AppError, AppResult};
use serde_json::Value;
use sqlx::PgConnection;

/// Опубликованная сборка; `None` — предлагать нечего.
pub async fn get(conn: &mut PgConnection) -> AppResult<Option<Value>> {
    Ok(sqlx::query_scalar("SELECT manifest FROM desktop_release")
        .fetch_optional(conn)
        .await?)
}

/// Опубликовать сборку; негодная запись не сохраняется. Возвращает версию.
pub async fn set(conn: &mut PgConnection, manifest: &Value) -> AppResult<String> {
    let version = check(manifest)?;
    sqlx::query(
        "INSERT INTO desktop_release (manifest) VALUES ($1)
         ON CONFLICT (id) DO UPDATE SET manifest = EXCLUDED.manifest, published_at = now()",
    )
    .bind(manifest)
    .execute(conn)
    .await?;
    Ok(version)
}

/// Больше не предлагать обновление.
pub async fn clear(conn: &mut PgConnection) -> AppResult<()> {
    sqlx::query("DELETE FROM desktop_release").execute(conn).await?;
    Ok(())
}

fn check(m: &Value) -> AppResult<String> {
    let bad = |what: &str| AppError::Config(format!("описание сборки: {what}"));
    let version = m["version"]
        .as_str()
        .filter(|v| !v.is_empty())
        .ok_or_else(|| bad("нет version"))?;
    let platforms = m["platforms"].as_object().filter(|p| !p.is_empty());
    for (name, p) in platforms.ok_or_else(|| bad("нет platforms"))? {
        if !p["url"].as_str().is_some_and(|u| u.starts_with("https://")) {
            return Err(bad(&format!("{name}: url должен начинаться с https://")));
        }
        if !p["signature"].as_str().is_some_and(|s| !s.is_empty()) {
            return Err(bad(&format!("{name}: нет signature")));
        }
    }
    Ok(version.to_owned())
}
