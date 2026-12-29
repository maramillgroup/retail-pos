//! Личные настройки сотрудника (ТЗ 6.2 `user_prefs`, 8.2): виды списков — столбцы, фильтры, сортировка, период.
//! Хранятся на сервере, на компьютере — только копия (замечание 73 к b1.2); умолчаний для роли нет.

use contracts::api::{UserPref, UserPrefInput};
use platform::{AppError, AppResult, Ctx, Db};

const MAX_KEY: usize = 100;
const MAX_VALUE: usize = 16 * 1024;

/// Все настройки вошедшего сотрудника.
pub async fn list(db: &Db, ctx: &Ctx) -> AppResult<Vec<UserPref>> {
    let user = ctx.user()?;
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    let rows = sqlx::query_as!(
        UserPref,
        "SELECT key, value FROM user_prefs WHERE user_id = $1 ORDER BY key",
        user
    )
    .fetch_all(&mut *tx)
    .await?;
    tx.commit().await?;
    Ok(rows)
}

/// Одна настройка сотрудника — для модуля, который по ней собирает свой ответ.
pub async fn value(
    conn: &mut sqlx::PgConnection,
    user_id: uuid::Uuid,
    key: &str,
) -> AppResult<Option<serde_json::Value>> {
    Ok(
        sqlx::query_scalar::<_, serde_json::Value>("SELECT value FROM user_prefs WHERE user_id = $1 AND key = $2")
            .bind(user_id)
            .bind(key)
            .fetch_optional(conn)
            .await?,
    )
}

/// Записать (`value` есть) или удалить (`value` пусто) настройку вошедшего сотрудника.
pub async fn save(db: &Db, ctx: &Ctx, input: &UserPrefInput) -> AppResult<()> {
    let user = ctx.user()?;
    let key = input.key.trim();
    if key.is_empty() || key.chars().count() > MAX_KEY {
        return Err(AppError::Validation(i18n::t!("pref-key-length", max = MAX_KEY)));
    }
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    match &input.value {
        Some(v) => {
            if v.to_string().len() > MAX_VALUE {
                return Err(AppError::Validation(i18n::tr("pref-too-big").into()));
            }
            sqlx::query!(
                r#"INSERT INTO user_prefs (tenant_id, user_id, key, value, created_by, updated_by)
                   VALUES ($1, $2, $3, $4, $2, $2)
                   ON CONFLICT (user_id, key) DO UPDATE
                   SET value = EXCLUDED.value, updated_at = now(), updated_by = EXCLUDED.updated_by,
                       version = user_prefs.version + 1"#,
                ctx.tenant_id,
                user,
                key,
                v
            )
            .execute(&mut *tx)
            .await?;
        }
        None => {
            sqlx::query!("DELETE FROM user_prefs WHERE user_id = $1 AND key = $2", user, key)
                .execute(&mut *tx)
                .await?;
        }
    }
    tx.commit().await?;
    Ok(())
}

/// «Сбросить мои настройки таблиц»: виды, фильтры и сортировка всех списков вошедшего сотрудника.
pub async fn reset_tables(db: &Db, ctx: &Ctx) -> AppResult<()> {
    let user = ctx.user()?;
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    sqlx::query!(
        r#"DELETE FROM user_prefs WHERE user_id = $1 AND (key LIKE 'list.%' OR key LIKE 'state.%')"#,
        user
    )
    .execute(&mut *tx)
    .await?;
    tx.commit().await?;
    Ok(())
}
