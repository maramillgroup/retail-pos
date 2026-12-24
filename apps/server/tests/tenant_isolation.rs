//! Изоляция магазинов (ТЗ 4.3, 12.3): данные одного тенанта не видны и не изменяемы из другого.

#![allow(clippy::unwrap_used, clippy::expect_used)]

mod common;

use common::TestDb;
use contracts::RoleCode;
use retail_server::seed;
use uuid::Uuid;

#[tokio::test]
async fn every_table_with_tenant_id_has_row_level_security() {
    let t = TestDb::new().await;
    let unprotected: Vec<String> = sqlx::query_scalar(
        r#"SELECT c.relname::text FROM pg_class c
           JOIN pg_namespace n ON n.oid = c.relnamespace AND n.nspname = 'public'
           JOIN pg_attribute a ON a.attrelid = c.oid AND a.attname = 'tenant_id' AND NOT a.attisdropped
           WHERE c.relkind = 'r' AND NOT c.relrowsecurity ORDER BY 1"#,
    )
    .fetch_all(&t.owner)
    .await
    .unwrap();
    assert!(unprotected.is_empty(), "таблицы без RLS: {unprotected:?}");
    let policies: i64 = sqlx::query_scalar("SELECT count(*) FROM pg_policies WHERE schemaname = 'public'")
        .fetch_one(&t.owner)
        .await
        .unwrap();
    assert!(policies >= 15, "политик: {policies}");
    t.drop().await;
}

#[tokio::test]
async fn tenant_sees_only_its_own_rows_and_cannot_write_foreign_ones() {
    let t = TestDb::new().await;
    let a = seed::demo(&t.db, "Магазин А", "a@example.test", "password-a-123")
        .await
        .unwrap();
    let b = seed::demo(&t.db, "Магазин Б", "b@example.test", "password-b-123")
        .await
        .unwrap();
    let b_user = b.users[0].user_id;

    let mut tx = t.db.tenant_tx(a.tenant_id).await.unwrap();
    let users: i64 = sqlx::query_scalar("SELECT count(*) FROM users")
        .fetch_one(&mut *tx)
        .await
        .unwrap();
    assert_eq!(users, 3);
    let tenants: Vec<Uuid> = sqlx::query_scalar("SELECT id FROM tenants")
        .fetch_all(&mut *tx)
        .await
        .unwrap();
    assert_eq!(tenants, vec![a.tenant_id]);
    let foreign: Option<Uuid> = sqlx::query_scalar("SELECT id FROM users WHERE id = $1")
        .bind(b_user)
        .fetch_optional(&mut *tx)
        .await
        .unwrap();
    assert_eq!(foreign, None, "пользователь другого магазина виден");
    let updated = sqlx::query("UPDATE users SET first_name = 'Взлом' WHERE id = $1")
        .bind(b_user)
        .execute(&mut *tx)
        .await
        .unwrap();
    assert_eq!(updated.rows_affected(), 0);
    tx.rollback().await.unwrap();

    let mut tx = t.db.tenant_tx(a.tenant_id).await.unwrap();
    let insert = sqlx::query("INSERT INTO settings (tenant_id, key, value) VALUES ($1, 'x', '1')")
        .bind(b.tenant_id)
        .execute(&mut *tx)
        .await;
    assert!(insert.is_err(), "запись в чужой магазин должна быть отклонена");
    tx.rollback().await.unwrap();

    let mut tx = t.db.system_tx().await.unwrap();
    let visible: i64 = sqlx::query_scalar("SELECT count(*) FROM users")
        .fetch_one(&mut *tx)
        .await
        .unwrap();
    assert_eq!(visible, 0, "без магазина строки магазинов не видны");
    tx.rollback().await.unwrap();

    assert_eq!(a.users.iter().filter(|u| u.role == RoleCode::Owner).count(), 1);
    t.drop().await;
}

#[tokio::test]
async fn audit_log_is_append_only_for_the_app_role() {
    let t = TestDb::new().await;
    let a = seed::demo(&t.db, "Магазин А", "a@example.test", "password-a-123")
        .await
        .unwrap();
    let mut tx = t.db.tenant_tx(a.tenant_id).await.unwrap();
    let res = sqlx::query("DELETE FROM audit_log").execute(&mut *tx).await;
    assert!(res.is_err(), "удаление из журнала аудита должно быть запрещено");
    tx.rollback().await.unwrap();
    t.drop().await;
}

#[tokio::test]
async fn migrations_are_reversible() {
    let t = TestDb::new().await;
    platform::migrate::undo_all(&t.owner, &retail_server::migrations())
        .await
        .unwrap();
    let tables: i64 = sqlx::query_scalar(
        "SELECT count(*) FROM pg_tables WHERE schemaname = 'public' AND tablename <> '_sqlx_migrations'",
    )
    .fetch_one(&t.owner)
    .await
    .unwrap();
    assert_eq!(tables, 0);
    platform::migrate::run_all(&t.owner, &retail_server::migrations())
        .await
        .unwrap();
    t.drop().await;
}

/// Номера миграций общие для всех модулей: одинаковые у двух веток встретились бы только после слияния.
#[test]
fn migration_numbers_are_unique() {
    let mut seen = std::collections::HashMap::new();
    for m in retail_server::migrations() {
        for x in m.migrator.iter().filter(|x| x.migration_type.is_up_migration()) {
            let name = format!("{}: {} {}", m.module, x.version, x.description);
            if let Some(other) = seen.insert(x.version, name.clone()) {
                panic!("один номер у двух миграций: «{other}» и «{name}»");
            }
        }
    }
}
