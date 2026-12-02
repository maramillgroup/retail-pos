//! Встроенные роли и права по умолчанию (ТЗ 5.1–5.3).

use contracts::{MATRIX, RoleCode};
use platform::AppResult;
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
