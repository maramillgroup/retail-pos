//! Встроенные роли и права по умолчанию (ТЗ 5.1–5.3).

use contracts::{MATRIX, RoleCode};
use module_core::audit::{self, Action, Confirmed};
use platform::{AppError, AppResult, Ctx, Db};
use sqlx::PgConnection;
use uuid::Uuid;

use crate::repo;

/// Блоки Главной по ролям (ТЗ 5.3).
fn home_blocks(role: RoleCode) -> Vec<String> {
    let blocks: &[&str] = match role {
        RoleCode::Owner => &[
            "store_kpi",
            "profit",
            "attention",
            "revenue_chart",
            "now_in_store",
            "top_products",
            "recent_events",
        ],
        RoleCode::Manager => &[
            "store_kpi",
            "attention",
            "revenue_chart",
            "now_in_store",
            "top_products",
            "recent_events",
        ],
        RoleCode::Seller => &["my_sales", "attention", "now_in_store"],
        RoleCode::Custom => &[],
    };
    blocks.iter().map(|b| (*b).to_owned()).collect()
}

pub struct BuiltinRoles {
    pub owner: Uuid,
    pub manager: Uuid,
    pub seller: Uuid,
}

/// Создаёт роли Владелец, Управляющий, Продавец с правами по матрице 5.2.
pub async fn create_builtin_roles(conn: &mut PgConnection, tenant_id: Uuid) -> AppResult<BuiltinRoles> {
    let owner = create(conn, tenant_id, RoleCode::Owner, "Владелец").await?;
    let manager = create(conn, tenant_id, RoleCode::Manager, "Управляющий").await?;
    let seller = create(conn, tenant_id, RoleCode::Seller, "Продавец").await?;
    Ok(BuiltinRoles { owner, manager, seller })
}

async fn create(conn: &mut PgConnection, tenant_id: Uuid, code: RoleCode, name: &str) -> AppResult<Uuid> {
    let role_id = Uuid::now_v7();
    repo::insert_role(conn, role_id, tenant_id, code.as_str(), name, &home_blocks(code)).await?;
    for def in MATRIX {
        let grant = def.default_for(code);
        if grant.is_granted() {
            repo::insert_role_permission(
                conn,
                tenant_id,
                role_id,
                def.permission.code(),
                grant.scope(),
                grant.require_pin(),
            )
            .await?;
        }
    }
    Ok(role_id)
}

/// Роль с правами по разделам матрицы 5.2 (в порядке матрицы) и блоками Главной.
pub async fn detail(db: &Db, ctx: &Ctx, role_id: Uuid) -> AppResult<contracts::api::RoleDetail> {
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    let head = repo::role_head(&mut tx, role_id).await?.ok_or(AppError::NotFound)?;
    let grants = repo::role_grants(&mut tx, role_id).await?;
    tx.commit().await?;
    Ok(contracts::api::RoleDetail {
        role_id: head.id,
        code: head.code,
        name: head.name,
        home_blocks: head.home_blocks,
        permissions: MATRIX
            .iter()
            .map(|d| {
                let g = grants.iter().find(|(c, _)| c == d.permission.code());
                contracts::api::RolePermissionView {
                    code: d.permission.code().to_owned(),
                    section: d.section.to_owned(),
                    title: d.title.to_owned(),
                    granted: g.is_some(),
                    require_pin: g.is_some_and(|(_, p)| *p),
                }
            })
            .collect(),
    })
}

/// Название роли при начальной настройке магазина (демо-данные), без аудита.
pub async fn set_initial_name(conn: &mut PgConnection, role_id: Uuid, name: &str) -> AppResult<()> {
    if !repo::rename_role(conn, role_id, name, None).await? {
        return Err(AppError::NotFound);
    }
    Ok(())
}

/// Новое название роли, в том числе встроенной (Настройки › Роли и права); права не меняются.
pub async fn rename(db: &Db, ctx: &Ctx, role_id: Uuid, name: &str) -> AppResult<()> {
    let by = ctx.user()?;
    let name = name.trim();
    if name.is_empty() || name.chars().count() > 40 {
        return Err(AppError::Validation("Название роли — от 1 до 40 символов".into()));
    }
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    let old = repo::role_name(&mut tx, role_id).await?.ok_or(AppError::NotFound)?;
    if old == name {
        return Ok(());
    }
    match repo::rename_role(&mut tx, role_id, name, Some(by)).await {
        Ok(true) => {}
        Ok(false) => return Err(AppError::NotFound),
        Err(sqlx::Error::Database(d)) if d.code().as_deref() == Some("23505") => {
            return Err(AppError::Validation(format!("Роль «{name}» уже есть")));
        }
        Err(e) => return Err(e.into()),
    }
    audit::record(
        &mut tx,
        audit::Entry {
            tenant_id: ctx.tenant_id,
            user_id: Some(by),
            device_id: ctx.device_id,
            entity: "roles",
            entity_id: role_id,
            action: Action::Update,
            confirmed_by: Confirmed::None,
            diff: Some(serde_json::json!({ "name": [old, name] })),
            comment: None,
        },
    )
    .await?;
    tx.commit().await?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn home_blocks_follow_5_3() {
        assert!(home_blocks(RoleCode::Owner).contains(&"profit".to_owned()));
        assert!(!home_blocks(RoleCode::Owner).contains(&"my_sales".to_owned()));
        assert!(!home_blocks(RoleCode::Manager).contains(&"profit".to_owned()));
        assert_eq!(
            home_blocks(RoleCode::Seller),
            vec!["my_sales", "attention", "now_in_store"]
        );
        assert!(home_blocks(RoleCode::Custom).is_empty());
    }
}
