//! Права сотрудника для проверки каждого запроса (ТЗ 4.3 «Авторизация»).

use contracts::Permission;
use platform::{AppError, AppResult, Db, Granted};
use uuid::Uuid;

use crate::repo;

/// Права роли сотрудника и ручная скидка из его карточки. Закрытый доступ — отказ во входе; временный PIN — прав нет,
/// пока сотрудник не задаст свой PIN (доступны только свои данные и смена PIN); при «Проверке без PIN-кодов» (`pin_free`, ADR-0079) менять его
/// не просят, и права действуют сразу.
pub async fn granted(db: &Db, tenant_id: Uuid, user_id: Uuid, pin_free: bool) -> AppResult<Granted> {
    let mut tx = db.tenant_tx(tenant_id).await?;
    let profile = repo::user_profile(&mut tx, user_id)
        .await?
        .ok_or(AppError::Unauthorized)?;
    if profile.access_closed_at.is_some() {
        return Err(AppError::Unauthorized);
    }
    if profile.pin_temporary && !pin_free {
        tx.commit().await?;
        return Ok(Granted::default());
    }
    let codes = repo::role_permission_codes(&mut tx, user_id).await?;
    let discount = repo::discount_max_bp(&mut tx, user_id).await?;
    tx.commit().await?;
    let mut permissions: Vec<Permission> = codes
        .iter()
        .filter_map(|(c, _)| Permission::from_code(c))
        .filter(|p| !p.by_employee())
        .collect();
    if discount.is_some() {
        permissions.push(Permission::PosDiscountManual);
    }
    permissions.sort();
    let own: Vec<Permission> = codes
        .iter()
        .filter(|(_, scope)| scope == "own")
        .filter_map(|(c, _)| Permission::from_code(c))
        .collect();
    Ok(Granted { permissions, own })
}

/// Нужен ли для действия бейдж или PIN-код; `None` — права нет. Право на ручную скидку — из карточки сотрудника
/// (ADR-0055). Подтверждать ли действие, решает магазин в «PIN и защите» (ADR-0068), остальное — матрица прав.
pub(crate) async fn requires_pin(
    conn: &mut sqlx::PgConnection,
    user_id: Uuid,
    permission: Permission,
) -> AppResult<Option<bool>> {
    let granted = if permission.by_employee() {
        repo::discount_max_bp(conn, user_id).await?.map(|_| true)
    } else {
        repo::permission_requires_pin(conn, user_id, permission.code()).await?
    };
    let Some(by_role) = granted else { return Ok(None) };
    Ok(Some(
        super::security::confirms(conn, permission).await?.unwrap_or(by_role),
    ))
}

/// Сотрудник — владелец магазина (встроенная роль `owner`): то, что ТЗ разрешает только владельцу без отдельного
/// права, например единица товара (ТЗ 6.3).
pub async fn is_owner(conn: &mut sqlx::PgConnection, user_id: Uuid) -> AppResult<bool> {
    Ok(sqlx::query_scalar!(
        r#"SELECT r.code = 'owner' AS "owner!" FROM users u JOIN roles r ON r.id = u.role_id WHERE u.id = $1"#,
        user_id
    )
    .fetch_optional(conn)
    .await?
    .unwrap_or(false))
}

/// Название роли сотрудника — для журнала поддержки, где имён нет (ADR-0032 п. 5, ADR-0037 п. 2).
pub async fn role_name(conn: &mut sqlx::PgConnection, user_id: Uuid) -> AppResult<Option<String>> {
    Ok(sqlx::query_scalar!(
        "SELECT r.name FROM users u JOIN roles r ON r.id = u.role_id WHERE u.id = $1",
        user_id
    )
    .fetch_optional(conn)
    .await?)
}

/// Блоки «Главной» роли сотрудника (ТЗ §5.3).
pub async fn home_blocks(conn: &mut sqlx::PgConnection, user_id: Uuid) -> AppResult<Vec<String>> {
    Ok(sqlx::query_scalar::<_, Vec<String>>(
        "SELECT r.home_blocks FROM users u JOIN roles r ON r.id = u.role_id WHERE u.id = $1",
    )
    .bind(user_id)
    .fetch_optional(conn)
    .await?
    .unwrap_or_default())
}
