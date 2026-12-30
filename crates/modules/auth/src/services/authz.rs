//! Права сотрудника для проверки каждого запроса (ТЗ 4.3 «Авторизация»).

use contracts::{Permission, RoleCode};
use platform::{AppError, AppResult, Db, Granted};
use uuid::Uuid;

use crate::repo;

/// Права сотрудника: роль и его карточка (`user_rights`, ADR-0119). Закрытый доступ — отказ во входе; временный PIN — прав нет,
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
    tx.commit().await?;
    let mut permissions: Vec<Permission> = codes.iter().filter_map(|(c, _)| Permission::from_code(c)).collect();
    permissions.sort();
    let own: Vec<Permission> = codes
        .iter()
        .filter(|(_, scope)| scope == "own")
        .filter_map(|(c, _)| Permission::from_code(c))
        .collect();
    Ok(Granted { permissions, own })
}

/// Нужен ли для действия бейдж или PIN-код; `None` — права нет. Решает «PIN-код» у роли сотрудника (ADR-0119).
pub(crate) async fn requires_pin(
    conn: &mut sqlx::PgConnection,
    user_id: Uuid,
    permission: Permission,
) -> AppResult<Option<bool>> {
    repo::permission_requires_pin(conn, user_id, permission.code()).await
}

/// То же для вошедшего на этом устройстве: на своём личном код спрашивают, только если это включено у роли.
pub(crate) async fn session_needs_pin(
    conn: &mut sqlx::PgConnection,
    ctx: &platform::Ctx,
    permission: Permission,
) -> AppResult<Option<bool>> {
    let user_id = ctx.user()?;
    match requires_pin(&mut *conn, user_id, permission).await? {
        Some(true) if permission.confirmable() && free_here(conn, ctx).await? => Ok(Some(false)),
        needs => Ok(needs),
    }
}

/// Вошедший делает это только с PIN-кодом — своим или, если права нет, другого сотрудника.
pub async fn needs_pin(conn: &mut sqlx::PgConnection, ctx: &platform::Ctx, permission: Permission) -> AppResult<bool> {
    Ok(session_needs_pin(conn, ctx, permission).await? != Some(false))
}

/// Вошёл владелец личного устройства, и его роль на личных устройствах не подтверждает.
pub(crate) async fn free_here(conn: &mut sqlx::PgConnection, ctx: &platform::Ctx) -> AppResult<bool> {
    match ctx.device_id {
        Some(device) => repo::free_device(conn, ctx.user()?, device).await,
        None => Ok(false),
    }
}

/// Какую ручную скидку сотрудник даёт на этом устройстве без PIN-кода, сотые доли процента (ADR-0142); `None` — права нет.
/// Предел из его карточки проверяется отдельно.
pub async fn discount_alone_bp(
    conn: &mut sqlx::PgConnection,
    ctx: &platform::Ctx,
    user_id: Uuid,
) -> AppResult<Option<i32>> {
    const ANY: i32 = 10_000;
    let own_device = match ctx.device_id {
        Some(device) => repo::free_device(&mut *conn, user_id, device).await?,
        None => false,
    };
    match requires_pin(&mut *conn, user_id, Permission::PosDiscountManual).await? {
        None => Ok(None),
        Some(true) if !own_device => Ok(Some(repo::discount_free_bp(conn, user_id).await?)),
        Some(_) => Ok(Some(ANY)),
    }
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

/// Блоки «Главной», которые может показать сотрудник (ТЗ §5.3, ADR-0132): по роли, у владельца — все блоки владельца.
pub async fn home_blocks(conn: &mut sqlx::PgConnection, user_id: Uuid) -> AppResult<Vec<String>> {
    let row = sqlx::query_as::<_, (String, Vec<String>)>(
        "SELECT r.code, r.home_blocks FROM users u JOIN roles r ON r.id = u.role_id WHERE u.id = $1",
    )
    .bind(user_id)
    .fetch_optional(conn)
    .await?;
    let Some((code, blocks)) = row else {
        return Ok(Vec::new());
    };
    let owner = code == RoleCode::Owner.as_str();
    Ok(if owner {
        super::roles::home_blocks(RoleCode::Owner)
    } else {
        blocks
    })
}
